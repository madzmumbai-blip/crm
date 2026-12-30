import crypto from 'crypto';
import type { PoolClient } from 'pg';
import type { LeadSource, UserRecord } from '../src/types/crm.js';
import {
  constantTimeEqualHexOrUtf8,
  decryptSecret,
  encryptSecret,
  generateApiKey,
  generateWebhookSigningSecret,
  hashApiKey,
  isEncryptionKeyConfigured,
  verifyWebhookSignature,
} from './crypto.js';
import { checkDatabaseHealth, isDatabaseConfigured, query, withTransaction } from './db.js';
import { runSchemaMigration } from './migrate.js';

const ALLOWED_MODULES = new Set(['Leads', 'Contacts', 'Enquiries', 'Deals', 'Tasks']);
const ALLOWED_TRANSFORMS = new Set([
  'none',
  'trim',
  'lowercase',
  'uppercase',
  'phone',
  'date',
  'number',
]);
const ALLOWED_SCOPES = new Set([
  'leads:read',
  'leads:write',
  'contacts:read',
  'contacts:write',
  'companies:read',
  'enquiries:write',
  'webhooks:manage',
]);

// Explicit per-module allowlist — never allow mapping into protected columns (id, owner_id, etc.)
export const TARGET_FIELD_ALLOWLIST: Record<string, Set<string>> = {
  Leads: new Set([
    'externalId',
    'name',
    'email',
    'phone',
    'company',
    'role',
    'location',
    'source',
    'status',
    'value',
    'notes',
  ]),
  Contacts: new Set([
    'externalId',
    'name',
    'email',
    'phone',
    'companyName',
    'role',
    'location',
    'source',
    'status',
    'notes',
    'value',
  ]),
  Enquiries: new Set([
    'externalId',
    'subject',
    'name',
    'email',
    'phone',
    'company',
    'message',
    'source',
    'priority',
  ]),
  Deals: new Set(['title', 'companyName', 'value', 'stage', 'closeDate']),
  Tasks: new Set(['title', 'dueAt', 'status', 'relatedLabel']),
};

const BLOCKED_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function normalizePhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  if (digits.length >= 7) return digits;
  return '';
}

function mapLeadSource(raw: string): LeadSource {
  const v = raw.trim().toLowerCase();
  if (['outbound sdr', 'outbound', 'sdr', 'cold', 'cold call'].includes(v)) return 'Outbound SDR';
  if (['partner referral', 'partner', 'referral'].includes(v)) return 'Partner Referral';
  if (['events & webinars', 'events', 'event', 'webinar'].includes(v)) return 'Events & Webinars';
  return 'Inbound Web';
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || ''
  );
}

/** Safely resolves a dot-separated JSON path while blocking prototype pollution keys. */
export function resolveNestedPath(obj: unknown, pathStr: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  const parts = pathStr
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return undefined;

  let current: unknown = obj;
  for (const part of parts) {
    if (BLOCKED_PATH_SEGMENTS.has(part)) return undefined;
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(current, part)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function applyTransform(raw: unknown, transform: string, fallback: string): string {
  const hasValue =
    raw !== null &&
    raw !== undefined &&
    (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') &&
    String(raw).trim() !== '';

  const base = hasValue ? String(raw) : fallback;
  if (base === '') return '';

  switch (transform) {
    case 'trim':
      return base.trim();
    case 'lowercase':
      return base.trim().toLowerCase();
    case 'uppercase':
      return base.trim().toUpperCase();
    case 'phone': {
      const cleaned = base.replace(/[^\d+]/g, '').trim();
      return cleaned || base.trim();
    }
    case 'date': {
      const dt = new Date(base);
      return Number.isNaN(dt.getTime()) ? '' : dt.toISOString();
    }
    case 'number': {
      const num = Number(base.replace(/[₹$,\s]/g, ''));
      return Number.isFinite(num) && num >= 0 ? String(num) : '';
    }
    default:
      return base;
  }
}

async function readBoundedText(
  req: Request
): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const lenHeader = req.headers.get('content-length');
  if (lenHeader && Number(lenHeader) > MAX_PAYLOAD_BYTES) {
    return { ok: false, status: 413, error: 'Payload exceeds 2 MB limit.' };
  }
  const text = await req.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_PAYLOAD_BYTES) {
    return { ok: false, status: 413, error: 'Payload exceeds 2 MB limit.' };
  }
  return { ok: true, text };
}

export async function authenticateApiKeyWithScope(
  req: Request,
  requiredScope: string,
  legacyKeyValue?: string
): Promise<
  | { ok: true; apiKeyId: string | null; actor: string }
  | { ok: false; status: number; error: string }
> {
  const provided = (req.headers.get('x-api-key') || '').trim();
  if (!provided) {
    return { ok: false, status: 401, error: 'Missing x-api-key header.' };
  }

  // 1. Check PostgreSQL hashed api_keys when database is connected
  if (isDatabaseConfigured()) {
    try {
      const providedHash = hashApiKey(provided);
      const res = await query<{
        id: string;
        name: string;
        scopes: string[];
        status: string;
      }>(
        `SELECT id, name, scopes, status
         FROM api_keys
         WHERE key_hash = $1
         LIMIT 1`,
        [providedHash]
      );
      const row = res.rows[0];
      if (row) {
        if (row.status !== 'active') {
          return { ok: false, status: 401, error: 'API key has been revoked.' };
        }
        const scopes = Array.isArray(row.scopes) ? row.scopes : [];
        if (!scopes.includes(requiredScope) && !scopes.includes('admin')) {
          return {
            ok: false,
            status: 403,
            error: `API key is missing required scope: ${requiredScope}.`,
          };
        }
        await query(`UPDATE api_keys SET last_used_at = NOW() WHERE id = $1`, [row.id]).catch(
          () => {}
        );
        return { ok: true, apiKeyId: row.id, actor: `api_key:${row.name}` };
      }
    } catch {
      // Fall through to legacy env check if DB table isn't ready yet
    }
  }

  // 2. Legacy LEADS_API_KEY transition fallback
  const fallback = (legacyKeyValue || process.env.LEADS_API_KEY || '').trim();
  if (fallback && constantTimeEqualHexOrUtf8(provided, fallback)) {
    return { ok: true, apiKeyId: null, actor: 'legacy:LEADS_API_KEY' };
  }

  return { ok: false, status: 401, error: 'Invalid x-api-key header.' };
}

async function ensureDbReadyResponse(includeDetails = true): Promise<Response | null> {
  const health = await checkDatabaseHealth();
  if (!health.configured) {
    return json(
      {
        code: 'DATABASE_NOT_CONFIGURED',
        error: includeDetails
          ? 'Render PostgreSQL is not configured. Set DATABASE_URL on the server to enable this feature.'
          : 'This integration endpoint is temporarily unavailable.',
      },
      503
    );
  }
  if (!health.connected) {
    return json(
      {
        code: 'DATABASE_UNREACHABLE',
        error: includeDetails
          ? 'Unable to reach PostgreSQL. Verify DATABASE_URL and network/SSL settings.'
          : 'This integration endpoint is temporarily unavailable.',
      },
      503
    );
  }
  if (!health.schemaReady) {
    return json(
      {
        code: 'SCHEMA_NOT_INITIALIZED',
        error: includeDetails
          ? `Database schema is incomplete. Apply db/schema.sql (missing: ${health.missingTables.join(', ')}).`
          : 'This integration endpoint is temporarily unavailable.',
      },
      503
    );
  }
  return null;
}

async function upsertRecordFromMappedFields(
  client: PoolClient,
  targetModule: string,
  mapped: Record<string, string>,
  fallbackNotes?: string
): Promise<{ action: 'created' | 'updated'; id: string }> {
  const nowIso = new Date().toISOString();

  if (targetModule === 'Leads') {
    const extId = mapped.externalId || null;
    const email = mapped.email ? mapped.email.toLowerCase() : '';
    const phone = mapped.phone || '';
    const phoneNorm = normalizePhoneDigits(phone);

    let existingId: string | null = null;
    if (extId) {
      const r = await client.query<{ id: string }>(
        `SELECT id FROM leads WHERE LOWER(external_id) = LOWER($1) LIMIT 1`,
        [extId]
      );
      existingId = r.rows[0]?.id || null;
    }
    if (!existingId && email) {
      const r = await client.query<{ id: string }>(
        `SELECT id FROM leads WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [email]
      );
      existingId = r.rows[0]?.id || null;
    }
    if (!existingId && phoneNorm) {
      const r = await client.query<{ id: string }>(
        `SELECT id FROM leads WHERE phone_normalized = $1 LIMIT 1`,
        [phoneNorm]
      );
      existingId = r.rows[0]?.id || null;
    }

    const valueNum = mapped.value !== undefined && mapped.value !== '' ? Number(mapped.value) : null;
    const safeVal = valueNum !== null && Number.isFinite(valueNum) && valueNum >= 0 ? valueNum : null;

    if (existingId) {
      await client.query(
        `UPDATE leads SET
          name = CASE WHEN $2 <> '' THEN $2 ELSE name END,
          company = CASE WHEN $3 <> '' THEN $3 ELSE company END,
          phone = CASE WHEN $4 <> '' THEN $4 ELSE phone END,
          phone_normalized = CASE WHEN $5 <> '' THEN $5 ELSE phone_normalized END,
          email = CASE WHEN $6 <> '' THEN $6 ELSE email END,
          external_id = COALESCE(NULLIF($7, ''), external_id),
          source = COALESCE(NULLIF($8, ''), source),
          location = CASE WHEN $9 <> '' THEN $9 ELSE location END,
          role = CASE WHEN $10 <> '' THEN $10 ELSE role END,
          value = COALESCE($11, value),
          notes = CASE WHEN $12 <> '' THEN CONCAT_WS(E'\\n', NULLIF(notes, ''), $12) ELSE notes END,
          updated_at = NOW()
         WHERE id = $1`,
        [
          existingId,
          mapped.name || '',
          mapped.company || '',
          phone,
          phoneNorm,
          email,
          extId || '',
          mapped.source ? mapLeadSource(mapped.source) : '',
          mapped.location || '',
          mapped.role || '',
          safeVal,
          mapped.notes || fallbackNotes || '',
        ]
      );
      return { action: 'updated', id: existingId };
    }

    const id = makeId('lead');
    await client.query(
      `INSERT INTO leads (
        id, owner_id, external_id, name, company, phone, phone_normalized,
        email, source, status, value, notes, location, role, created_at, updated_at
      ) VALUES ($1,'usr_admin',$2,$3,$4,$5,$6,$7,$8,'New',$9,$10,$11,$12,$13,$13)`,
      [
        id,
        extId,
        mapped.name || 'Unnamed Lead',
        mapped.company || '',
        phone,
        phoneNorm,
        email,
        mapLeadSource(mapped.source || ''),
        safeVal,
        mapped.notes || fallbackNotes || '',
        mapped.location || '',
        mapped.role || '',
        nowIso,
      ]
    );
    return { action: 'created', id };
  }

  if (targetModule === 'Contacts') {
    const extId = mapped.externalId || null;
    const email = mapped.email ? mapped.email.toLowerCase() : '';
    const phone = mapped.phone || '';
    const phoneNorm = normalizePhoneDigits(phone);

    let existingId: string | null = null;
    if (extId) {
      const r = await client.query<{ id: string }>(
        `SELECT id FROM contacts WHERE LOWER(external_id) = LOWER($1) LIMIT 1`,
        [extId]
      );
      existingId = r.rows[0]?.id || null;
    }
    if (!existingId && email) {
      const r = await client.query<{ id: string }>(
        `SELECT id FROM contacts WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [email]
      );
      existingId = r.rows[0]?.id || null;
    }
    if (!existingId && phoneNorm) {
      const r = await client.query<{ id: string }>(
        `SELECT id FROM contacts WHERE phone_normalized = $1 LIMIT 1`,
        [phoneNorm]
      );
      existingId = r.rows[0]?.id || null;
    }

    if (existingId) {
      await client.query(
        `UPDATE contacts SET
          name = CASE WHEN $2 <> '' THEN $2 ELSE name END,
          company_name = CASE WHEN $3 <> '' THEN $3 ELSE company_name END,
          phone = CASE WHEN $4 <> '' THEN $4 ELSE phone END,
          phone_normalized = CASE WHEN $5 <> '' THEN $5 ELSE phone_normalized END,
          email = CASE WHEN $6 <> '' THEN $6 ELSE email END,
          external_id = COALESCE(NULLIF($7, ''), external_id),
          role = CASE WHEN $8 <> '' THEN $8 ELSE role END,
          location = CASE WHEN $9 <> '' THEN $9 ELSE location END,
          updated_at = NOW()
         WHERE id = $1`,
        [
          existingId,
          mapped.name || '',
          mapped.companyName || '',
          phone,
          phoneNorm,
          email,
          extId || '',
          mapped.role || '',
          mapped.location || '',
        ]
      );
      return { action: 'updated', id: existingId };
    }

    const id = makeId('cnt');
    await client.query(
      `INSERT INTO contacts (
        id, owner_id, external_id, name, email, phone, phone_normalized,
        role, location, company_name, source, status, created_at, updated_at
      ) VALUES ($1,'usr_admin',$2,$3,$4,$5,$6,$7,$8,$9,$10,'New',$11,$11)`,
      [
        id,
        extId,
        mapped.name || 'Unnamed Contact',
        email,
        phone,
        phoneNorm,
        mapped.role || '',
        mapped.location || '',
        mapped.companyName || '',
        mapLeadSource(mapped.source || ''),
        nowIso,
      ]
    );
    return { action: 'created', id };
  }

  if (targetModule === 'Enquiries') {
    const extId = mapped.externalId || null;
    const email = mapped.email ? mapped.email.toLowerCase() : '';
    const phone = mapped.phone || '';
    const phoneNorm = normalizePhoneDigits(phone);
    const priority = ['Low', 'Normal', 'High'].includes(mapped.priority || '')
      ? mapped.priority
      : 'Normal';

    if (extId) {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM enquiries WHERE LOWER(external_id) = LOWER($1) LIMIT 1`,
        [extId]
      );
      if (existing.rows[0]?.id) {
        const eid = existing.rows[0].id;
        await client.query(
          `UPDATE enquiries SET
            subject = CASE WHEN $2 <> '' THEN $2 ELSE subject END,
            name = CASE WHEN $3 <> '' THEN $3 ELSE name END,
            email = CASE WHEN $4 <> '' THEN $4 ELSE email END,
            phone = CASE WHEN $5 <> '' THEN $5 ELSE phone END,
            phone_normalized = CASE WHEN $6 <> '' THEN $6 ELSE phone_normalized END,
            company = CASE WHEN $7 <> '' THEN $7 ELSE company END,
            message = CASE WHEN $8 <> '' THEN $8 ELSE message END,
            updated_at = NOW()
           WHERE id = $1`,
          [eid, mapped.subject || '', mapped.name || '', email, phone, phoneNorm, mapped.company || '', mapped.message || '']
        );
        return { action: 'updated', id: eid };
      }
    }

    const id = makeId('enq');
    await client.query(
      `INSERT INTO enquiries (
        id, owner_id, external_id, subject, name, email, phone, phone_normalized,
        company, message, source, priority, status, created_at, updated_at
      ) VALUES ($1,'usr_admin',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'New',$12,$12)`,
      [
        id,
        extId,
        mapped.subject || 'General Enquiry',
        mapped.name || '',
        email,
        phone,
        phoneNorm,
        mapped.company || '',
        mapped.message || '',
        mapped.source || 'Inbound Web',
        priority,
        nowIso,
      ]
    );
    return { action: 'created', id };
  }

  if (targetModule === 'Deals') {
    const id = makeId('deal');
    const val = Number(mapped.value || 0);
    const stage = ['New', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost'].includes(
      mapped.stage || ''
    )
      ? mapped.stage
      : 'New';
    const closeDate =
      mapped.closeDate && /^\d{4}-\d{2}-\d{2}/.test(mapped.closeDate)
        ? mapped.closeDate.slice(0, 10)
        : null;
    await client.query(
      `INSERT INTO deals (id, owner_id, title, company_name, value, stage, close_date, created_at, updated_at)
       VALUES ($1,'usr_admin',$2,$3,$4,$5,$6,$7,$7)`,
      [
        id,
        mapped.title || 'Webhook Deal',
        mapped.companyName || '',
        Number.isFinite(val) && val >= 0 ? val : 0,
        stage,
        closeDate,
        nowIso,
      ]
    );
    return { action: 'created', id };
  }

  // Tasks
  const id = makeId('task');
  const dueAt =
    mapped.dueAt && !Number.isNaN(Date.parse(mapped.dueAt))
      ? new Date(mapped.dueAt).toISOString()
      : new Date(Date.now() + 86_400_000).toISOString();
  await client.query(
    `INSERT INTO tasks (id, owner_id, title, due_at, status, related_label, created_at, updated_at)
     VALUES ($1,'usr_admin',$2,$3,'open',$4,$5,$5)`,
    [id, mapped.title || 'Webhook Follow-up', dueAt, mapped.relatedLabel || null, nowIso]
  );
  return { action: 'created', id };
}

function sanitizePayloadSummary(obj: unknown): Record<string, unknown> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>).slice(0, 20)) {
    if (/secret|token|password|signature|authorization|api.?key/i.test(k)) {
      out[k] = '[redacted]';
    } else if (typeof v === 'string') {
      out[k] = v.length > 120 ? `${v.slice(0, 120)}…` : v;
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[k] = v;
    } else {
      out[k] = typeof v;
    }
  }
  return out;
}

export interface IntegrationRouteContext {
  runtime: 'vercel' | 'netlify' | 'netlify-preview';
  sessionUser: UserRecord | null;
  legacyApiKeyConfigured: boolean;
  legacyApiKeyValue?: string;
}

/**
 * Shared handler for all integration, health, API key, enquiry, and webhook endpoints.
 * Returns `null` if the route is not owned by this module.
 */
export async function handleIntegrationRoute(
  req: Request,
  ctx: IntegrationRouteContext
): Promise<Response | null> {
  const url = new URL(req.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();
  const params = url.searchParams;

  // ---- 1. PUBLIC-OR-AUTH HEALTH CHECK: GET /api/integrations/health ----
  if (pathname === '/api/integrations/health' && method === 'GET') {
    const isAdmin = ctx.sessionUser?.role === 'Admin';
    const db = await checkDatabaseHealth();
    const encryptionConfigured = isEncryptionKeyConfigured();
    const adminPasscodeConfigured = Boolean((process.env.ADMIN_PASSCODE || '').trim());

    // Non-admins receive only a minimal non-technical status summary
    if (!isAdmin) {
      return json({
        operational: db.connected && db.schemaReady && encryptionConfigured,
        databaseConnected: db.connected,
      });
    }

    return json({
      runtime: ctx.runtime,
      backendConnected: true,
      database: {
        configured: db.configured,
        connected: db.connected,
        schemaReady: db.schemaReady,
        missingTables: db.missingTables,
        ...(db.error ? { error: 'PostgreSQL connection failed. Check DATABASE_URL and TLS settings.' } : {}),
      },
      encryption: {
        configured: encryptionConfigured,
      },
      auth: {
        adminPasscodeConfigured,
        legacyApiKeyConfigured: ctx.legacyApiKeyConfigured,
      },
      features: {
        apiKeysOperational: db.connected && db.schemaReady,
        webhooksOperational: db.connected && db.schemaReady && encryptionConfigured,
        enquiriesOperational: db.connected && db.schemaReady,
      },
      checkedAt: new Date().toISOString(),
    });
  }

  // ---- 2. POST /api/v1/enquiries (Scoped API Key or Legacy LEADS_API_KEY) ----
  if (pathname === '/api/v1/enquiries' && method === 'POST') {
    const startMs = Date.now();
    const requestId = makeId('req');
    const authCheck = await authenticateApiKeyWithScope(
      req,
      'enquiries:write',
      ctx.legacyApiKeyValue
    );
    if (!authCheck.ok) {
      return json({ error: authCheck.error, requestId }, authCheck.status);
    }

    const dbErr = await ensureDbReadyResponse();
    if (dbErr) return dbErr;

    const bodyRead = await readBoundedText(req);
    if (!bodyRead.ok) return json({ error: bodyRead.error, requestId }, bodyRead.status);

    let payload: unknown;
    try {
      payload = JSON.parse(bodyRead.text);
    } catch {
      return json({ error: 'Request body must be valid JSON.', requestId }, 400);
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return json({ error: 'Request body must be a JSON object.', requestId }, 400);
    }

    const p = payload as Record<string, unknown>;
    const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string).trim() : '');
    const email = str('email').toLowerCase();
    if (email && !EMAIL_RE.test(email)) {
      return json({ error: 'Invalid email address.', requestId }, 400);
    }

    const mapped = {
      externalId: str('externalId') || str('external_id'),
      subject: str('subject') || 'General Enquiry',
      name: str('name') || str('full_name'),
      email,
      phone: str('phone') || str('mobile'),
      company: str('company') || str('organization'),
      message: str('message') || str('notes'),
      source: str('source') || 'Inbound Web',
      priority: str('priority') || 'Normal',
    };

    if (!mapped.name && !mapped.email && !mapped.phone && !mapped.message) {
      return json(
        { error: 'Provide at least one of name, email, phone, or message.', requestId },
        400
      );
    }

    const result = await withTransaction(async (client) => {
      const up = await upsertRecordFromMappedFields(client, 'Enquiries', mapped);
      await client.query(
        `INSERT INTO api_request_logs (
          id, request_id, method, endpoint, status, latency_ms, actor, channel, api_key_id,
          total_count, created_count, updated_count, rejected_count, created_ids, updated_ids
        ) VALUES ($1,$2,'POST','/api/v1/enquiries',201,$3,$4,'v1-api',$5,1,$6,$7,0,$8::jsonb,$9::jsonb)`,
        [
          makeId('log'),
          requestId,
          Date.now() - startMs,
          authCheck.actor,
          authCheck.apiKeyId,
          up.action === 'created' ? 1 : 0,
          up.action === 'updated' ? 1 : 0,
          JSON.stringify(up.action === 'created' ? [up.id] : []),
          JSON.stringify(up.action === 'updated' ? [up.id] : []),
        ]
      );
      return up;
    });

    return json(
      {
        ok: true,
        requestId,
        action: result.action,
        enquiryId: result.id,
      },
      result.action === 'created' ? 201 : 200
    );
  }

  // ---- 3. POST /api/webhooks/:slug (Real HMAC-SHA256 Incoming Webhook Receiver) ----
  const webhookReceiveMatch = pathname.match(/^\/api\/webhooks\/([^/]+)$/);
  if (webhookReceiveMatch && method === 'POST') {
    const startMs = Date.now();
    const requestId = makeId('whreq');
    const slug = decodeURIComponent(webhookReceiveMatch[1]);

    const dbErr = await ensureDbReadyResponse(false);
    if (dbErr) return dbErr;

    if (!isEncryptionKeyConfigured()) {
      return json(
        {
          code: 'ENCRYPTION_NOT_CONFIGURED',
          error: 'Webhook processing is temporarily unavailable.',
          requestId,
        },
        503
      );
    }

    const bodyRead = await readBoundedText(req);
    if (!bodyRead.ok) return json({ error: bodyRead.error, requestId }, bodyRead.status);

    const whRes = await query<{
      id: string;
      name: string;
      slug: string;
      target_module: string;
      event_type: string;
      source_system: string;
      active: boolean;
      signing_secret_encrypted: string;
      signing_secret_iv: string;
      signing_secret_tag: string;
    }>(
      `SELECT id, name, slug, target_module, event_type, source_system, active,
              signing_secret_encrypted, signing_secret_iv, signing_secret_tag
       FROM webhook_configs
       WHERE slug = $1 OR id = $1
       LIMIT 1`,
      [slug]
    );

    const wh = whRes.rows[0];
    if (!wh) {
      return json({ error: 'Webhook endpoint not found.', requestId }, 404);
    }

    const logDelivery = async (paramsLog: {
      httpStatus: number;
      status: 'Success' | 'Failed' | 'Pending';
      createdIds?: string[];
      updatedIds?: string[];
      rejectedCount?: number;
      error?: string;
      summary?: Record<string, unknown>;
    }) => {
      await query(
        `INSERT INTO webhook_delivery_logs (
          id, request_id, webhook_id, endpoint_path, http_method, source_system, event_type,
          target_module, processed_at, http_status, processing_status, created_ids, updated_ids,
          rejected_count, duration_ms, sanitized_error, payload_summary
        ) VALUES ($1,$2,$3,$4,'POST',$5,$6,$7,NOW(),$8,$9,$10::jsonb,$11::jsonb,$12,$13,$14,$15::jsonb)`,
        [
          makeId('whlog'),
          requestId,
          wh.id,
          `/api/webhooks/${wh.slug}`,
          wh.source_system,
          req.headers.get('x-webhook-event') || wh.event_type,
          wh.target_module,
          paramsLog.httpStatus,
          paramsLog.status,
          JSON.stringify(paramsLog.createdIds || []),
          JSON.stringify(paramsLog.updatedIds || []),
          paramsLog.rejectedCount || 0,
          Date.now() - startMs,
          paramsLog.error || null,
          JSON.stringify(paramsLog.summary || {}),
        ]
      ).catch(() => {});
    };

    if (!wh.active) {
      await logDelivery({
        httpStatus: 403,
        status: 'Failed',
        error: 'Webhook endpoint is inactive.',
      });
      return json({ error: 'Webhook endpoint is currently disabled.', requestId }, 403);
    }

    let signingSecret: string;
    try {
      signingSecret = decryptSecret({
        encrypted: wh.signing_secret_encrypted,
        iv: wh.signing_secret_iv,
        tag: wh.signing_secret_tag,
      });
    } catch {
      await logDelivery({
        httpStatus: 500,
        status: 'Failed',
        error: 'Unable to decrypt signing secret. Check APP_ENCRYPTION_KEY.',
      });
      return json({ error: 'Webhook verification configuration error.', requestId }, 500);
    }

    const sigCheck = verifyWebhookSignature({
      secret: signingSecret,
      rawBody: bodyRead.text,
      signatureHeader: req.headers.get('x-webhook-signature') || '',
      timestampHeader: req.headers.get('x-webhook-timestamp') || '',
    });

    if (!sigCheck.ok) {
      await logDelivery({
        httpStatus: 401,
        status: 'Failed',
        error: sigCheck.error,
      });
      return json({ error: sigCheck.error, requestId }, 401);
    }

    let parsedPayload: unknown;
    try {
      parsedPayload = JSON.parse(bodyRead.text);
    } catch {
      await logDelivery({
        httpStatus: 400,
        status: 'Failed',
        error: 'Request body must be valid JSON.',
      });
      return json({ error: 'Request body must be valid JSON.', requestId }, 400);
    }

    // Idempotency protection
    const idempotencyKey = (
      req.headers.get('x-idempotency-key') ||
      req.headers.get('idempotency-key') ||
      crypto.createHash('sha256').update(`${wh.id}:${bodyRead.text}`).digest('hex')
    ).trim();
    const scope = `webhook:${wh.id}`;
    const existingIdem = await query<{ response_status: number; response_body: unknown }>(
      `SELECT response_status, response_body
       FROM idempotency_records
       WHERE scope = $1 AND idempotency_key = $2 AND expires_at > NOW()
       LIMIT 1`,
      [scope, idempotencyKey]
    );
    if (existingIdem.rows[0]) {
      return json(
        {
          ...(existingIdem.rows[0].response_body as Record<string, unknown>),
          duplicate: true,
        },
        existingIdem.rows[0].response_status
      );
    }

    const mappingsRes = await query<{
      source_field: string;
      target_field: string;
      transform: string;
      required: boolean;
      fallback_value: string;
    }>(
      `SELECT source_field, target_field, transform, required, fallback_value
       FROM webhook_field_mappings
       WHERE webhook_id = $1
       ORDER BY sort_order ASC`,
      [wh.id]
    );

    const allowlist = TARGET_FIELD_ALLOWLIST[wh.target_module] || new Set<string>();
    const mapped: Record<string, string> = {};
    const missingRequired: string[] = [];

    for (const m of mappingsRes.rows) {
      if (!allowlist.has(m.target_field)) continue;
      const rawVal = resolveNestedPath(parsedPayload, m.source_field);
      const transformed = applyTransform(rawVal, m.transform, m.fallback_value);
      if (m.required && !transformed) {
        missingRequired.push(m.target_field);
      }
      if (transformed) {
        mapped[m.target_field] = transformed;
      }
    }

    if (missingRequired.length > 0) {
      const errMsg = `Missing required field(s): ${missingRequired.join(', ')}.`;
      await logDelivery({
        httpStatus: 422,
        status: 'Failed',
        rejectedCount: 1,
        error: errMsg,
        summary: sanitizePayloadSummary(parsedPayload),
      });
      return json({ error: errMsg, requestId }, 422);
    }

    if (Object.keys(mapped).length === 0) {
      const errMsg = 'Payload did not match any configured field mappings.';
      await logDelivery({
        httpStatus: 422,
        status: 'Failed',
        rejectedCount: 1,
        error: errMsg,
        summary: sanitizePayloadSummary(parsedPayload),
      });
      return json({ error: errMsg, requestId }, 422);
    }

    const responseBody = await withTransaction(async (client) => {
      const up = await upsertRecordFromMappedFields(client, wh.target_module, mapped);
      const bodyOut = {
        ok: true,
        received: true,
        requestId,
        targetModule: wh.target_module,
        action: up.action,
        recordId: up.id,
      };
      await client.query(
        `INSERT INTO idempotency_records (scope, idempotency_key, request_hash, response_status, response_body, expires_at)
         VALUES ($1,$2,$3,200,$4::jsonb,NOW() + INTERVAL '24 hours')
         ON CONFLICT (scope, idempotency_key) DO NOTHING`,
        [
          scope,
          idempotencyKey,
          crypto.createHash('sha256').update(bodyRead.text).digest('hex'),
          JSON.stringify(bodyOut),
        ]
      );
      return bodyOut;
    });

    await logDelivery({
      httpStatus: 200,
      status: 'Success',
      createdIds: responseBody.action === 'created' ? [responseBody.recordId] : [],
      updatedIds: responseBody.action === 'updated' ? [responseBody.recordId] : [],
      summary: sanitizePayloadSummary(parsedPayload),
    });

    return json(responseBody, 200);
  }

  // ---- All routes below require a signed-in session ----
  if (
    !pathname.startsWith('/api/integrations/')
  ) {
    return null;
  }

  if (!ctx.sessionUser) {
    return json({ error: 'Authentication required. Please sign in.' }, 401);
  }

  const isAdmin = ctx.sessionUser.role === 'Admin';

  // ---- 3b. Admin-only idempotent schema migration (POST /api/integrations/db/migrate) ----
  if (pathname === '/api/integrations/db/migrate' && method === 'POST') {
    if (!isAdmin) return json({ error: 'Admin access required.' }, 403);
    if (!isDatabaseConfigured()) {
      return json(
        {
          code: 'DATABASE_NOT_CONFIGURED',
          error: 'Render PostgreSQL is not configured. Set DATABASE_URL on the server first.',
        },
        503
      );
    }
    try {
      const result = await runSchemaMigration();
      return json(result, result.ok ? 200 : 500);
    } catch (err) {
      return json(
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Database migration failed.',
        },
        500
      );
    }
  }

  const dbErr = await ensureDbReadyResponse();
  if (dbErr) return dbErr;

  // ---- 4. API KEYS MANAGEMENT (Admin only) ----
  if (pathname === '/api/integrations/api-keys') {
    if (!isAdmin) return json({ error: 'Admin access required.' }, 403);

    if (method === 'GET') {
      const res = await query<{
        id: string;
        name: string;
        key_prefix: string;
        last4: string;
        scopes: string[];
        status: string;
        last_used_at: string | null;
        revoked_at: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT id, name, key_prefix, last4, scopes, status, last_used_at, revoked_at, created_at, updated_at
         FROM api_keys
         ORDER BY created_at DESC`
      );
      return json({
        items: res.rows.map((r) => ({
          id: r.id,
          name: r.name,
          maskedKey: `${r.key_prefix}••••••••${r.last4}`,
          scopes: r.scopes || [],
          status: r.status,
          lastUsedAt: r.last_used_at,
          revokedAt: r.revoked_at,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        })),
      });
    }

    if (method === 'POST') {
      const bodyRead = await readBoundedText(req);
      if (!bodyRead.ok) return json({ error: bodyRead.error }, bodyRead.status);
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(bodyRead.text) as Record<string, unknown>;
      } catch {
        return json({ error: 'Invalid JSON body.' }, 400);
      }

      const name = String(body.name || '').trim();
      if (!name || name.length > 100) {
        return json({ error: 'Enter a valid API key name (1–100 characters).' }, 400);
      }

      const rawScopes = Array.isArray(body.scopes) ? body.scopes : [];
      const scopes = [...new Set(rawScopes.map(String).filter((s) => ALLOWED_SCOPES.has(s)))];
      if (scopes.length === 0) {
        return json({ error: 'Select at least one valid permission scope.' }, 400);
      }

      const generated = generateApiKey();
      const id = makeId('key');
      const res = await query<{ created_at: string; updated_at: string }>(
        `INSERT INTO api_keys (id, name, key_prefix, last4, key_hash, scopes, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6::text[],'active',$7)
         RETURNING created_at, updated_at`,
        [id, name, generated.prefix, generated.last4, generated.hash, scopes, ctx.sessionUser.id]
      );

      return json(
        {
          item: {
            id,
            name,
            maskedKey: `${generated.prefix}••••••••${generated.last4}`,
            scopes,
            status: 'active',
            lastUsedAt: null,
            revokedAt: null,
            createdAt: res.rows[0].created_at,
            updatedAt: res.rows[0].updated_at,
          },
          // Shown ONLY ONCE immediately after creation
          plaintextKey: generated.plaintext,
        },
        201
      );
    }
  }

  const keyActionMatch = pathname.match(/^\/api\/integrations\/api-keys\/([^/]+)\/(revoke|regenerate)$/);
  if (keyActionMatch && method === 'POST') {
    if (!isAdmin) return json({ error: 'Admin access required.' }, 403);
    const keyId = decodeURIComponent(keyActionMatch[1]);
    const action = keyActionMatch[2];

    if (action === 'revoke') {
      const res = await query(
        `UPDATE api_keys SET status = 'revoked', revoked_at = NOW(), updated_at = NOW()
         WHERE id = $1`,
        [keyId]
      );
      if (res.rowCount === 0) return json({ error: 'API key not found.' }, 404);
      return json({ ok: true });
    }

    const generated = generateApiKey();
    const res = await query<{ name: string; scopes: string[]; updated_at: string }>(
      `UPDATE api_keys
       SET key_prefix = $2, last4 = $3, key_hash = $4, status = 'active', revoked_at = NULL, updated_at = NOW()
       WHERE id = $1
       RETURNING name, scopes, updated_at`,
      [keyId, generated.prefix, generated.last4, generated.hash]
    );
    if (res.rowCount === 0) return json({ error: 'API key not found.' }, 404);
    return json({
      ok: true,
      maskedKey: `${generated.prefix}••••••••${generated.last4}`,
      plaintextKey: generated.plaintext,
      updatedAt: res.rows[0].updated_at,
    });
  }

  // ---- 5. WEBHOOK CONFIGS & FIELD MAPPINGS ----
  if (pathname === '/api/integrations/webhooks') {
    if (method === 'GET') {
      const whRes = await query<{
        id: string;
        name: string;
        description: string;
        slug: string;
        target_module: string;
        event_type: string;
        source_system: string;
        active: boolean;
        signing_secret_hint: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT id, name, description, slug, target_module, event_type, source_system, active,
                signing_secret_hint, created_at, updated_at
         FROM webhook_configs
         ORDER BY created_at DESC`
      );
      const mapRes = await query<{
        id: string;
        webhook_id: string;
        source_field: string;
        target_field: string;
        transform: string;
        required: boolean;
        fallback_value: string;
        sort_order: number;
      }>(
        `SELECT id, webhook_id, source_field, target_field, transform, required, fallback_value, sort_order
         FROM webhook_field_mappings
         ORDER BY sort_order ASC`
      );

      const byWh = new Map<string, typeof mapRes.rows>();
      for (const m of mapRes.rows) {
        const list = byWh.get(m.webhook_id) || [];
        list.push(m);
        byWh.set(m.webhook_id, list);
      }

      return json({
        items: whRes.rows.map((w) => ({
          id: w.id,
          name: w.name,
          description: w.description,
          slug: w.slug,
          targetModule: w.target_module,
          eventType: w.event_type,
          sourceSystem: w.source_system,
          active: w.active,
          signingSecretHint: w.signing_secret_hint,
          createdAt: w.created_at,
          updatedAt: w.updated_at,
          fieldMappings: (byWh.get(w.id) || []).map((m) => ({
            id: m.id,
            sourceField: m.source_field,
            targetField: m.target_field,
            transform: m.transform,
            required: m.required,
            fallback: m.fallback_value,
          })),
        })),
      });
    }

    if (method === 'POST') {
      if (!isAdmin) return json({ error: 'Admin access required.' }, 403);
      if (!isEncryptionKeyConfigured()) {
        return json(
          {
            code: 'ENCRYPTION_NOT_CONFIGURED',
            error: 'Set APP_ENCRYPTION_KEY on the server before creating webhook endpoints.',
          },
          503
        );
      }

      const bodyRead = await readBoundedText(req);
      if (!bodyRead.ok) return json({ error: bodyRead.error }, bodyRead.status);
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(bodyRead.text) as Record<string, unknown>;
      } catch {
        return json({ error: 'Invalid JSON body.' }, 400);
      }

      const name = String(body.name || '').trim();
      const targetModule = String(body.targetModule || '').trim();
      const slug = sanitizeSlug(String(body.slug || name));
      if (!name) return json({ error: 'Webhook name is required.' }, 400);
      if (!ALLOWED_MODULES.has(targetModule)) {
        return json({ error: 'Invalid target CRM module.' }, 400);
      }
      if (!slug) return json({ error: 'Valid endpoint slug is required.' }, 400);

      const allowlist = TARGET_FIELD_ALLOWLIST[targetModule];
      const rawMappings = Array.isArray(body.fieldMappings) ? body.fieldMappings : [];
      const mappings = rawMappings
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .map((m, idx) => ({
          id: makeId('fm'),
          sourceField: String(m.sourceField || '').trim(),
          targetField: String(m.targetField || '').trim(),
          transform: ALLOWED_TRANSFORMS.has(String(m.transform)) ? String(m.transform) : 'none',
          required: Boolean(m.required),
          fallback: String(m.fallback || ''),
          sortOrder: idx,
        }))
        .filter((m) => m.sourceField && allowlist.has(m.targetField));

      const secret = generateWebhookSigningSecret();
      const enc = encryptSecret(secret.plaintext);
      const id = makeId('wh');

      try {
        await withTransaction(async (client) => {
          await client.query(
            `INSERT INTO webhook_configs (
              id, name, description, slug, target_module, event_type, source_system, active,
              signing_secret_encrypted, signing_secret_iv, signing_secret_tag, signing_secret_hint, created_by
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
            [
              id,
              name,
              String(body.description || '').trim(),
              slug,
              targetModule,
              String(body.eventType || `${targetModule.toLowerCase()}.received`).trim(),
              String(body.sourceSystem || '').trim(),
              Boolean(body.active),
              enc.encrypted,
              enc.iv,
              enc.tag,
              secret.hint,
              ctx.sessionUser!.id,
            ]
          );
          for (const m of mappings) {
            await client.query(
              `INSERT INTO webhook_field_mappings (
                id, webhook_id, source_field, target_field, transform, required, fallback_value, sort_order
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
              [m.id, id, m.sourceField, m.targetField, m.transform, m.required, m.fallback, m.sortOrder]
            );
          }
        });
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr.code === '23505') {
          return json({ error: `A webhook with slug "${slug}" already exists.` }, 409);
        }
        throw err;
      }

      return json(
        {
          id,
          slug,
          signingSecretHint: secret.hint,
          // Shown ONLY ONCE immediately after creation
          plaintextSigningSecret: secret.plaintext,
        },
        201
      );
    }
  }

  const whItemMatch = pathname.match(/^\/api\/integrations\/webhooks\/([^/]+)$/);
  if (whItemMatch) {
    if (!isAdmin) return json({ error: 'Admin access required.' }, 403);
    const whId = decodeURIComponent(whItemMatch[1]);

    if (method === 'DELETE') {
      const res = await query(`DELETE FROM webhook_configs WHERE id = $1`, [whId]);
      if (res.rowCount === 0) return json({ error: 'Webhook not found.' }, 404);
      return json({ ok: true });
    }

    if (method === 'PATCH') {
      const bodyRead = await readBoundedText(req);
      if (!bodyRead.ok) return json({ error: bodyRead.error }, bodyRead.status);
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(bodyRead.text) as Record<string, unknown>;
      } catch {
        return json({ error: 'Invalid JSON body.' }, 400);
      }

      const txResult = await withTransaction(async (client) => {
        const cur = await client.query<{ target_module: string }>(
          `SELECT target_module FROM webhook_configs WHERE id = $1`,
          [whId]
        );
        if (!cur.rows[0]) throw new Error('NOT_FOUND');

        const nextModule =
          typeof body.targetModule === 'string' && ALLOWED_MODULES.has(body.targetModule)
            ? body.targetModule
            : cur.rows[0].target_module;

        await client.query(
          `UPDATE webhook_configs SET
            name = COALESCE(NULLIF($2, ''), name),
            description = COALESCE($3, description),
            target_module = $4,
            event_type = COALESCE(NULLIF($5, ''), event_type),
            source_system = COALESCE($6, source_system),
            active = COALESCE($7, active),
            updated_at = NOW()
           WHERE id = $1`,
          [
            whId,
            typeof body.name === 'string' ? body.name.trim() : '',
            typeof body.description === 'string' ? body.description.trim() : null,
            nextModule,
            typeof body.eventType === 'string' ? body.eventType.trim() : '',
            typeof body.sourceSystem === 'string' ? body.sourceSystem.trim() : null,
            typeof body.active === 'boolean' ? body.active : null,
          ]
        );

        if (Array.isArray(body.fieldMappings)) {
          const allowlist = TARGET_FIELD_ALLOWLIST[nextModule];
          await client.query(`DELETE FROM webhook_field_mappings WHERE webhook_id = $1`, [whId]);
          const valid = body.fieldMappings
            .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
            .map((m, idx) => ({
              id: makeId('fm'),
              sourceField: String(m.sourceField || '').trim(),
              targetField: String(m.targetField || '').trim(),
              transform: ALLOWED_TRANSFORMS.has(String(m.transform)) ? String(m.transform) : 'none',
              required: Boolean(m.required),
              fallback: String(m.fallback || ''),
              sortOrder: idx,
            }))
            .filter((m) => m.sourceField && allowlist.has(m.targetField));
          for (const m of valid) {
            await client.query(
              `INSERT INTO webhook_field_mappings (
                id, webhook_id, source_field, target_field, transform, required, fallback_value, sort_order
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
              [m.id, whId, m.sourceField, m.targetField, m.transform, m.required, m.fallback, m.sortOrder]
            );
          }
        }
        return 'OK' as const;
      }).catch((err) => {
        if (err instanceof Error && err.message === 'NOT_FOUND') {
          return 'NOT_FOUND' as const;
        }
        throw err;
      });

      if (txResult === 'NOT_FOUND') {
        return json({ error: 'Webhook not found.' }, 404);
      }

      return json({ ok: true });
    }
  }

  const whRotateMatch = pathname.match(/^\/api\/integrations\/webhooks\/([^/]+)\/rotate-secret$/);
  if (whRotateMatch && method === 'POST') {
    if (!isAdmin) return json({ error: 'Admin access required.' }, 403);
    if (!isEncryptionKeyConfigured()) {
      return json({ error: 'APP_ENCRYPTION_KEY is not configured.' }, 503);
    }
    const whId = decodeURIComponent(whRotateMatch[1]);
    const secret = generateWebhookSigningSecret();
    const enc = encryptSecret(secret.plaintext);
    const res = await query(
      `UPDATE webhook_configs SET
        signing_secret_encrypted = $2,
        signing_secret_iv = $3,
        signing_secret_tag = $4,
        signing_secret_hint = $5,
        updated_at = NOW()
       WHERE id = $1`,
      [whId, enc.encrypted, enc.iv, enc.tag, secret.hint]
    );
    if (res.rowCount === 0) return json({ error: 'Webhook not found.' }, 404);
    return json({
      ok: true,
      signingSecretHint: secret.hint,
      plaintextSigningSecret: secret.plaintext,
    });
  }

  // ---- 6. WEBHOOK DELIVERY LOGS ----
  if (pathname === '/api/integrations/webhook-logs' && method === 'GET') {
    const limit = Math.min(200, Math.max(1, Number(params.get('limit')) || 100));
    const status = (params.get('status') || '').trim();
    const where: string[] = [];
    const values: unknown[] = [];
    if (['Success', 'Failed', 'Pending'].includes(status)) {
      values.push(status);
      where.push(`processing_status = $${values.length}`);
    }
    values.push(limit);
    const res = await query<{
      id: string;
      request_id: string;
      webhook_id: string | null;
      endpoint_path: string;
      source_system: string;
      event_type: string;
      target_module: string;
      received_at: string;
      http_status: number;
      processing_status: 'Success' | 'Failed' | 'Pending';
      created_ids: string[];
      updated_ids: string[];
      rejected_count: number;
      duration_ms: number;
      sanitized_error: string | null;
      payload_summary: Record<string, unknown>;
    }>(
      `SELECT id, request_id, webhook_id, endpoint_path, source_system, event_type,
              target_module, received_at, http_status, processing_status, created_ids,
              updated_ids, rejected_count, duration_ms, sanitized_error, payload_summary
       FROM webhook_delivery_logs
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY received_at DESC
       LIMIT $${values.length}`,
      values
    );

    return json({
      items: res.rows.map((r) => ({
        id: r.id,
        requestId: r.request_id,
        webhookId: r.webhook_id,
        timestamp: r.received_at,
        source: r.source_system || 'Webhook',
        eventType: r.event_type,
        endpointPath: r.endpoint_path,
        targetModule: r.target_module,
        status: r.processing_status,
        httpStatus: r.http_status,
        durationMs: r.duration_ms,
        createdIds: r.created_ids || [],
        updatedIds: r.updated_ids || [],
        rejectedCount: r.rejected_count,
        errorMessage: r.sanitized_error || undefined,
        payloadSummary: r.payload_summary || {},
      })),
    });
  }

  return json({ error: `Integration route not found: ${method} ${pathname}` }, 404);
}

function normalizeIngestKey(key: string): string {
  return key.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function pickAlias(record: Map<string, string>, aliases: string[]): string {
  for (const a of aliases) {
    const val = record.get(normalizeIngestKey(a));
    if (val) return val;
  }
  return '';
}

function mapRawRecordToFields(
  raw: Record<string, unknown>,
  targetModule: 'Leads' | 'Contacts'
): { fields: Record<string, string>; recognized: number } {
  const flat = new Map<string, string>();
  let recognized = 0;

  for (const [k, v] of Object.entries(raw)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      const str = String(v).trim();
      if (str) flat.set(normalizeIngestKey(k), str);
    }
  }

  const firstName = pickAlias(flat, ['first_name', 'firstname', 'given_name']);
  const lastName = pickAlias(flat, ['last_name', 'lastname', 'surname', 'family_name']);
  const fullName =
    pickAlias(flat, ['name', 'full_name', 'fullname', 'contact_name']) ||
    [firstName, lastName].filter(Boolean).join(' ').trim();
  const externalId = pickAlias(flat, ['externalid', 'external_id', 'ext_id', 'ref_id', 'reference_id']);
  const phone = pickAlias(flat, ['phone', 'mobile', 'phone_number', 'contact_number', 'telephone']);
  const email = pickAlias(flat, ['email', 'email_address', 'mail']).toLowerCase();
  const company = pickAlias(flat, ['company', 'company_name', 'companyname', 'organization', 'org']);
  const role = pickAlias(flat, ['role', 'title', 'job_title', 'designation']);
  const location = pickAlias(flat, ['location', 'city', 'region']);
  const source = pickAlias(flat, ['source', 'lead_source', 'utm_source']);
  const status = pickAlias(flat, ['status', 'lead_status']);
  const value = pickAlias(flat, ['value', 'deal_value', 'estimated_value', 'amount']);
  const notes = pickAlias(flat, ['notes', 'note', 'message', 'comments']);

  const fields: Record<string, string> = {};
  if (externalId) {
    fields.externalId = externalId;
    recognized += 1;
  }
  if (fullName) {
    fields.name = fullName;
    recognized += 1;
  }
  if (phone) {
    fields.phone = phone;
    recognized += 1;
  }
  if (email) {
    fields.email = email;
    recognized += 1;
  }
  if (company) {
    fields[targetModule === 'Leads' ? 'company' : 'companyName'] = company;
    recognized += 1;
  }
  if (role) {
    fields.role = role;
    recognized += 1;
  }
  if (location) {
    fields.location = location;
    recognized += 1;
  }
  if (source) {
    fields.source = source;
    recognized += 1;
  }
  if (status) {
    fields.status = status;
    recognized += 1;
  }
  if (value) {
    fields.value = value;
    recognized += 1;
  }
  if (notes) {
    fields.notes = notes;
    recognized += 1;
  }

  return { fields, recognized };
}

/**
 * Handles POST /api/v1/leads and POST /api/v1/contacts against PostgreSQL for
 * Vercel serverless deployments (Netlify keeps its existing Blobs handlers).
 */
export async function handleVercelLeadContactIngest(
  req: Request,
  pathname: '/api/v1/leads' | '/api/v1/contacts',
  legacyApiKeyValue?: string
): Promise<Response> {
  const startMs = Date.now();
  const requestId = makeId('req');
  const isLeads = pathname === '/api/v1/leads';
  const targetModule: 'Leads' | 'Contacts' = isLeads ? 'Leads' : 'Contacts';
  const requiredScope = isLeads ? 'leads:write' : 'contacts:write';

  const authCheck = await authenticateApiKeyWithScope(req, requiredScope, legacyApiKeyValue);
  if (!authCheck.ok) {
    return json({ error: authCheck.error, requestId }, authCheck.status);
  }

  const dbErr = await ensureDbReadyResponse(false);
  if (dbErr) return dbErr;

  const bodyRead = await readBoundedText(req);
  if (!bodyRead.ok) return json({ error: bodyRead.error, requestId }, bodyRead.status);

  let payload: unknown;
  try {
    payload = JSON.parse(bodyRead.text);
  } catch {
    return json({ error: 'Request body must be valid JSON.', requestId }, 400);
  }

  const rawItems: unknown[] = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
    ? [payload]
    : [];

  if (rawItems.length === 0) {
    return json({ error: 'Provide a JSON object or non-empty array of records.', requestId }, 400);
  }
  if (rawItems.length > 500) {
    return json({ error: 'Maximum batch size is 500 records per request.', requestId }, 400);
  }

  const createdIds: string[] = [];
  const updatedIds: string[] = [];
  const rejected: Array<{ index: number; error: string }> = [];

  await withTransaction(async (client) => {
    for (let i = 0; i < rawItems.length; i += 1) {
      const item = rawItems[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        rejected.push({ index: i, error: 'Record must be a JSON object.' });
        continue;
      }
      const mapped = mapRawRecordToFields(item as Record<string, unknown>, targetModule);
      if (mapped.recognized === 0) {
        rejected.push({ index: i, error: 'No recognised CRM fields found in record.' });
        continue;
      }
      if (mapped.fields.email && !EMAIL_RE.test(mapped.fields.email)) {
        rejected.push({ index: i, error: 'Invalid email address.' });
        continue;
      }
      const saved = await upsertRecordFromMappedFields(client, targetModule, mapped.fields);
      if (saved.action === 'created') createdIds.push(saved.id);
      else updatedIds.push(saved.id);
    }
  });

  const summary = {
    total: rawItems.length,
    created: createdIds.length,
    updated: updatedIds.length,
    rejected: rejected.length,
  };

  await query(
    `INSERT INTO api_request_logs (
       id, request_id, method, endpoint, status, latency_ms, actor, channel, api_key_id,
       total_count, created_count, updated_count, rejected_count, created_ids, updated_ids
     ) VALUES ($1,$2,'POST',$3,200,$4,$5,'v1-api',$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb)`,
    [
      makeId('log'),
      requestId,
      pathname,
      Date.now() - startMs,
      authCheck.actor,
      authCheck.apiKeyId,
      summary.total,
      summary.created,
      summary.updated,
      summary.rejected,
      JSON.stringify(createdIds),
      JSON.stringify(updatedIds),
    ]
  ).catch(() => {});

  return json(
    {
      summary,
      createdCount: createdIds.length,
      updatedCount: updatedIds.length,
      rejectedCount: rejected.length,
      createdIds,
      updatedIds,
      rejected,
    },
    200
  );
}

export async function listApiRequestLogs(limit = 200): Promise<
  Array<{
    id: string;
    timestamp: string;
    method: string;
    endpoint: string;
    status: number;
    latencyMs: number;
    actor: string;
    channel: string;
    totalCount?: number;
    createdCount?: number;
    updatedCount?: number;
    rejectedCount?: number;
    errorSummary?: string;
  }>
> {
  if (!isDatabaseConfigured()) return [];
  const health = await checkDatabaseHealth();
  if (!health.connected || !health.schemaReady) return [];

  const safeLimit = Math.min(Math.max(1, limit), 200);
  const res = await query<{
    id: string;
    timestamp: string;
    method: string;
    endpoint: string;
    status: number;
    latency_ms: number;
    actor: string;
    channel: string;
    total_count: number | null;
    created_count: number | null;
    updated_count: number | null;
    rejected_count: number | null;
    error_summary: string | null;
  }>(
    `SELECT id, timestamp, method, endpoint, status, latency_ms, actor, channel,
            total_count, created_count, updated_count, rejected_count, error_summary
     FROM api_request_logs
     ORDER BY timestamp DESC
     LIMIT $1`,
    [safeLimit]
  );

  return res.rows.map((r) => ({
    id: r.id,
    timestamp: r.timestamp,
    method: r.method,
    endpoint: r.endpoint,
    status: r.status,
    latencyMs: r.latency_ms,
    actor: r.actor,
    channel: r.channel,
    ...(r.total_count !== null ? { totalCount: r.total_count } : {}),
    ...(r.created_count !== null ? { createdCount: r.created_count } : {}),
    ...(r.updated_count !== null ? { updatedCount: r.updated_count } : {}),
    ...(r.rejected_count !== null ? { rejectedCount: r.rejected_count } : {}),
    ...(r.error_summary ? { errorSummary: r.error_summary } : {}),
  }));
}
