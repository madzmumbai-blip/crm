import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import type { UserRecord } from '../src/types/crm.js';
import {
  handleIntegrationRoute,
  handleVercelLeadContactIngest,
  listApiRequestLogs,
} from '../server/integrations.js';
import { checkDatabaseHealth } from '../server/db.js';
import { postgresCrmStore } from '../server/crmStore.js';
import { handleApiRequest } from '../netlify/functions/api.js';
import { setStoreOverrideForTest } from '../netlify/functions/lib/store.js';

setStoreOverrideForTest(postgresCrmStore);

const SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours

const ADMIN_USER: UserRecord = {
  id: 'usr_admin',
  ownerId: 'usr_admin',
  name: 'Workspace Admin',
  email: 'admin@meridian.local',
  role: 'Admin',
  approved: true,
  title: 'Administrator',
  activated: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function safeEqualString(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): Buffer {
  const padLen = (4 - (input.length % 4)) % 4;
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  return Buffer.from(normalized, 'base64');
}

function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}

function createSessionToken(user: UserRecord): { token: string; expiresAt: string } | null {
  const secret = (process.env.SESSION_SECRET || '').trim();
  if (!secret) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + SESSION_TTL_SECONDS;
  const payload = {
    sub: user.id,
    role: user.role,
    name: user.name,
    email: user.email,
    iat: nowSec,
    exp: expSec,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(payloadB64).digest();
  return {
    token: `${payloadB64}.${toBase64Url(sig)}`,
    expiresAt: new Date(expSec * 1000).toISOString(),
  };
}

function verifySessionBearer(req: Request): UserRecord | null {
  const secret = (process.env.SESSION_SECRET || '').trim();
  if (!secret) return null;
  const auth = req.headers.get('authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  const expected = crypto.createHmac('sha256', secret).update(payloadB64).digest();
  let provided: Buffer;
  try {
    provided = fromBase64Url(sigB64);
  } catch {
    return null;
  }
  if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
    return null;
  }
  try {
    const parsed = JSON.parse(fromBase64Url(payloadB64).toString('utf8')) as {
      sub?: string;
      name?: string;
      email?: string;
      role?: UserRecord['role'];
      exp?: number;
    };
    if (!parsed.exp || parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    return {
      ...ADMIN_USER,
      id: parsed.sub || ADMIN_USER.id,
      ownerId: parsed.sub || ADMIN_USER.ownerId,
      name: parsed.name || ADMIN_USER.name,
      email: parsed.email || ADMIN_USER.email,
      role: parsed.role === 'Manager' || parsed.role === 'Sales' ? parsed.role : 'Admin',
    };
  } catch {
    return null;
  }
}

async function readJsonBody(
  req: Request
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const text = await req.text();
  if (!text.trim()) return { ok: true, data: {} };
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, error: 'Invalid JSON body.' };
  }
}

async function nodeReqToWebRequest(req: IncomingMessage): Promise<Request> {
  const rawProto = String(req.headers['x-forwarded-proto'] || 'https');
  const proto = rawProto.split(',')[0].trim() || 'https';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost');
  const host = rawHost.split(',')[0].trim() || 'localhost';
  const url = `${proto}://${host}${req.url || '/'}`;
  const method = (req.method || 'GET').toUpperCase();

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else if (v !== undefined) {
      headers.set(k, v);
    }
  }

  let body: BodyInit | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    body = Buffer.concat(chunks);
  }

  return new Request(url, { method, headers, body });
}

async function routeRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();
  const legacyApiKey = (process.env.LEADS_API_KEY || '').trim();
  const adminPasscode = (process.env.ADMIN_PASSCODE || '').trim();

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        Allow: 'GET, POST, PATCH, DELETE, OPTIONS',
      },
    });
  }

  // ---- PUBLIC AUTH ROUTES ----
  if (pathname === '/api/auth/status' && method === 'GET') {
    return jsonResponse({
      configured: Boolean(adminPasscode),
      apiKeyConfigured: Boolean(legacyApiKey),
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    if (!adminPasscode) {
      return jsonResponse(
        {
          error:
            'ADMIN_PASSCODE is not configured on the server. Set it in Vercel Environment Variables to enable sign-in.',
        },
        503
      );
    }
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);
    const body = (parsed.data || {}) as Record<string, unknown>;
    const candidate = String(body.password ?? body.passcode ?? '');
    if (!candidate || !safeEqualString(candidate, adminPasscode)) {
      return jsonResponse({ error: 'Invalid passcode.' }, 401);
    }
    const session = createSessionToken(ADMIN_USER);
    if (!session) {
      return jsonResponse(
        {
          error:
            'SESSION_SECRET is not configured on the server. Set it in Vercel Environment Variables to enable sign-in.',
        },
        503
      );
    }
    return jsonResponse({
      token: session.token,
      expiresAt: session.expiresAt,
      user: ADMIN_USER,
    });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    return jsonResponse({ ok: true });
  }

  // ---- API KEY PROTECTED v1 INGESTION ROUTES ----
  if ((pathname === '/api/v1/leads' || pathname === '/api/v1/contacts') && method === 'POST') {
    return handleVercelLeadContactIngest(req, pathname, legacyApiKey || undefined);
  }

  // ---- PUBLIC HEALTH, ENQUIRIES & SIGNED WEBHOOK RECEIVER ----
  if (
    (pathname === '/api/integrations/health' && method === 'GET') ||
    (pathname === '/api/v1/enquiries' && method === 'POST') ||
    pathname.startsWith('/api/webhooks/')
  ) {
    const sessionUser =
      pathname === '/api/integrations/health' ? verifySessionBearer(req) : null;
    const intRes = await handleIntegrationRoute(req, {
      runtime: 'vercel',
      sessionUser,
      legacyApiKeyConfigured: Boolean(legacyApiKey),
      legacyApiKeyValue: legacyApiKey || undefined,
    });
    if (intRes) return intRes;
  }

  // ---- AUTHENTICATED SESSION GATE ----
  const sessionUser = verifySessionBearer(req);
  if (!sessionUser) {
    return jsonResponse({ error: 'Authentication required. Please sign in.' }, 401);
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    return jsonResponse({ user: sessionUser });
  }

  if (pathname === '/api/owners' && method === 'GET') {
    return jsonResponse({
      owners: [{ id: ADMIN_USER.id, name: ADMIN_USER.name, role: ADMIN_USER.role }],
    });
  }

  if (pathname === '/api/api-logs' && method === 'GET') {
    const items = await listApiRequestLogs(200);
    return jsonResponse({
      items,
      apiKeyConfigured: Boolean(legacyApiKey),
      apiKeySource: legacyApiKey ? 'env' : 'none',
    });
  }

  if (pathname === '/api/settings/api-key' && method === 'GET') {
    if (sessionUser.role !== 'Admin') {
      return jsonResponse({ error: 'Admin access required to view the API key.' }, 403);
    }
    if (!legacyApiKey) {
      return jsonResponse(
        {
          error:
            'LEADS_API_KEY is not configured on the server. Set it in Vercel Environment Variables or create a scoped API key in API & Webhooks.',
        },
        503
      );
    }
    return jsonResponse({
      apiKey: legacyApiKey,
      maskedKey: maskSecret(legacyApiKey),
      source: 'env',
      updatedAt: null,
      canRegenerate: false,
      sessionSecretSource: 'env',
    });
  }

  if (pathname.startsWith('/api/integrations/')) {
    const intRes = await handleIntegrationRoute(req, {
      runtime: 'vercel',
      sessionUser,
      legacyApiKeyConfigured: Boolean(legacyApiKey),
      legacyApiKeyValue: legacyApiKey || undefined,
    });
    if (intRes) return intRes;
  }

  // ---- CRM ROUTES (dashboard, search, reports, leads, contacts, companies, deals, tasks, activities, export) ----
  const db = await checkDatabaseHealth();
  if (!db.configured) {
    return jsonResponse(
      {
        code: 'DATABASE_NOT_CONFIGURED',
        error:
          'Render PostgreSQL is not configured. Set DATABASE_URL in Vercel Environment Variables to load CRM data.',
      },
      503
    );
  }
  if (!db.connected) {
    return jsonResponse(
      {
        code: 'DATABASE_UNREACHABLE',
        error: 'Unable to reach PostgreSQL. Verify DATABASE_URL and TLS settings.',
      },
      503
    );
  }
  if (!db.schemaReady) {
    return jsonResponse(
      {
        code: 'SCHEMA_NOT_INITIALIZED',
        error: `Database schema is incomplete. Run npm run db:migrate to apply db/schema.sql (missing: ${db.missingTables.join(', ')}).`,
      },
      503
    );
  }

  return handleApiRequest(req);
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  try {
    const webReq = await nodeReqToWebRequest(req);
    const response = await routeRequest(webReq);

    res.statusCode = response.status;
    response.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err) {
    console.error('Vercel API error:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Internal server error.' }));
  }
}
