/**
 * Meridian CRM — Idempotent PostgreSQL Import & Verification Utility
 *
 * Imports an exported Netlify Blobs backup JSON into Render PostgreSQL inside a
 * single transaction. Safe to re-run: preserves original record IDs, relationships,
 * and timestamps, and uses ON CONFLICT (id) DO NOTHING to avoid duplicates.
 *
 * Usage:
 *   DATABASE_URL="<render-external-postgres-url>" \
 *     npx tsx scripts/migration/import-to-postgres.ts --file migration-exports/<ts>/export.json --dry-run
 *
 *   DATABASE_URL="<render-external-postgres-url>" \
 *     npx tsx scripts/migration/import-to-postgres.ts --file migration-exports/<ts>/export.json
 */

import fs from 'fs';
import path from 'path';
import { Pool, type PoolClient } from 'pg';

interface ExportBundle {
  exportedAt: string;
  sourceStore: string;
  collections: {
    leads?: Array<Record<string, unknown>>;
    contacts?: Array<Record<string, unknown>>;
    companies?: Array<Record<string, unknown>>;
    deals?: Array<Record<string, unknown>>;
    tasks?: Array<Record<string, unknown>>;
    activities?: Array<Record<string, unknown>>;
    logs?: Array<Record<string, unknown>>;
  };
}

const VALID_LEAD_SOURCES = new Set([
  'Inbound Web',
  'Outbound SDR',
  'Partner Referral',
  'Events & Webinars',
]);
const VALID_LEAD_STATUSES = new Set(['New', 'Contacted', 'Qualified', 'Unqualified']);
const VALID_DEAL_STAGES = new Set(['New', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost']);
const VALID_COMPANY_TIERS = new Set(['Enterprise', 'Mid-Market', 'Growth', 'Starter']);
const VALID_ACTIVITY_TYPES = new Set(['call', 'email', 'meeting', 'note', 'stage_change']);

function parseArgs(): { file: string; dryRun: boolean } {
  const args = process.argv.slice(2);
  let file = '';
  let dryRun = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--file' && args[i + 1]) {
      file = args[i + 1];
      i += 1;
    } else if (args[i] === '--dry-run') {
      dryRun = true;
    }
  }
  if (!file) {
    throw new Error('Missing required --file <path-to-export.json> argument.');
  }
  return { file, dryRun };
}

function asText(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return fallback;
}

function asNullableText(v: unknown): string | null {
  const s = asText(v).trim();
  return s ? s : null;
}

function asNonNegativeNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function asTimestamp(v: unknown, fallback: string): string {
  const s = asText(v).trim();
  if (!s) return fallback;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? fallback : new Date(ms).toISOString();
}

function normalizePhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  if (digits.length >= 7) return digits;
  return '';
}

function asDateOnly(v: unknown): string | null {
  const s = asText(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return null;
}

function resolveSsl(databaseUrl: string): false | { rejectUnauthorized: boolean } {
  if (databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1')) {
    return false;
  }
  return { rejectUnauthorized: true };
}

async function ensureAdminUser(client: PoolClient): Promise<void> {
  await client.query(
    `INSERT INTO crm_users (id, email, name, role, title, approved, activated)
     VALUES ($1, $2, $3, 'Admin', 'Administrator', TRUE, TRUE)
     ON CONFLICT (id) DO NOTHING`,
    ['usr_admin', 'admin@meridian.local', 'Workspace Admin']
  );
}

async function importAll(client: PoolClient, bundle: ExportBundle): Promise<Record<string, { source: number; inserted: number }>> {
  const nowIso = new Date().toISOString();
  const report: Record<string, { source: number; inserted: number }> = {};

  await ensureAdminUser(client);

  // 1. Companies first (referenced by contacts, deals, leads)
  const companies = bundle.collections.companies || [];
  const companyIds = new Set<string>();
  let companiesInserted = 0;
  for (const c of companies) {
    const id = asText(c.id).trim();
    if (!id) continue;
    companyIds.add(id);
    const tier = VALID_COMPANY_TIERS.has(asText(c.tier)) ? asText(c.tier) : 'Growth';
    const res = await client.query(
      `INSERT INTO companies (
        id, owner_id, name, industry, employees, annual_revenue, tier, location, website, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (id) DO NOTHING`,
      [
        id,
        'usr_admin',
        asText(c.name, 'Unnamed Company'),
        asText(c.industry, 'General'),
        Math.max(0, Math.floor(Number(c.employees) || 0)),
        asNonNegativeNum(c.annualRevenue) ?? 0,
        tier,
        asText(c.location),
        asText(c.website),
        asTimestamp(c.createdAt, nowIso),
        asTimestamp(c.updatedAt, nowIso),
      ]
    );
    companiesInserted += res.rowCount || 0;
  }
  report.companies = { source: companies.length, inserted: companiesInserted };

  // 2. Contacts (referenced by leads.converted_contact_id and deals.contact_id)
  const contacts = bundle.collections.contacts || [];
  const contactIds = new Set<string>();
  let contactsInserted = 0;
  for (const c of contacts) {
    const id = asText(c.id).trim();
    if (!id) continue;
    contactIds.add(id);
    const phone = asText(c.phone);
    const source = VALID_LEAD_SOURCES.has(asText(c.source)) ? asText(c.source) : 'Inbound Web';
    const status = VALID_LEAD_STATUSES.has(asText(c.status)) ? asText(c.status) : 'New';
    const rawCompanyId = asNullableText(c.companyId);
    const res = await client.query(
      `INSERT INTO contacts (
        id, owner_id, external_id, name, email, phone, phone_normalized, role, location,
        company_id, company_name, source, status, notes, value, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
      ON CONFLICT (id) DO NOTHING`,
      [
        id,
        'usr_admin',
        asNullableText(c.externalId),
        asText(c.name, 'Unnamed Contact'),
        asText(c.email).toLowerCase(),
        phone,
        normalizePhoneDigits(phone),
        asText(c.role),
        asText(c.location),
        rawCompanyId && companyIds.has(rawCompanyId) ? rawCompanyId : null,
        asText(c.companyName),
        source,
        status,
        asNullableText(c.notes),
        asNonNegativeNum(c.value),
        asTimestamp(c.createdAt, nowIso),
        asTimestamp(c.updatedAt, nowIso),
      ]
    );
    contactsInserted += res.rowCount || 0;
  }
  report.contacts = { source: contacts.length, inserted: contactsInserted };

  // 3. Leads
  const leads = bundle.collections.leads || [];
  let leadsInserted = 0;
  for (const l of leads) {
    const id = asText(l.id).trim();
    if (!id) continue;
    const phone = asText(l.phone);
    const source = VALID_LEAD_SOURCES.has(asText(l.source)) ? asText(l.source) : 'Inbound Web';
    const status = VALID_LEAD_STATUSES.has(asText(l.status)) ? asText(l.status) : 'New';
    const rawCompanyId = asNullableText(l.companyId);
    const rawConvertedId = asNullableText(l.convertedContactId);
    const res = await client.query(
      `INSERT INTO leads (
        id, owner_id, external_id, name, company, company_id, phone, phone_normalized,
        email, source, source_label, status, value, notes, location, role,
        converted_at, converted_contact_id, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
      ON CONFLICT (id) DO NOTHING`,
      [
        id,
        'usr_admin',
        asNullableText(l.externalId),
        asText(l.name, 'Unnamed Lead'),
        asText(l.company),
        rawCompanyId && companyIds.has(rawCompanyId) ? rawCompanyId : null,
        phone,
        normalizePhoneDigits(phone),
        asText(l.email).toLowerCase(),
        source,
        asNullableText(l.sourceLabel),
        status,
        asNonNegativeNum(l.value),
        asText(l.notes),
        asText(l.location),
        asText(l.role),
        l.convertedAt ? asTimestamp(l.convertedAt, nowIso) : null,
        rawConvertedId && contactIds.has(rawConvertedId) ? rawConvertedId : null,
        asTimestamp(l.createdAt, nowIso),
        asTimestamp(l.updatedAt, nowIso),
      ]
    );
    leadsInserted += res.rowCount || 0;
  }
  report.leads = { source: leads.length, inserted: leadsInserted };

  // 4. Deals
  const deals = bundle.collections.deals || [];
  let dealsInserted = 0;
  for (const d of deals) {
    const id = asText(d.id).trim();
    if (!id) continue;
    const stage = VALID_DEAL_STAGES.has(asText(d.stage)) ? asText(d.stage) : 'New';
    const rawCompanyId = asNullableText(d.companyId);
    const rawContactId = asNullableText(d.contactId);
    const res = await client.query(
      `INSERT INTO deals (
        id, owner_id, title, company_id, company_name, contact_id, value, stage, close_date, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (id) DO NOTHING`,
      [
        id,
        'usr_admin',
        asText(d.title, 'Untitled Deal'),
        rawCompanyId && companyIds.has(rawCompanyId) ? rawCompanyId : null,
        asText(d.companyName),
        rawContactId && contactIds.has(rawContactId) ? rawContactId : null,
        asNonNegativeNum(d.value) ?? 0,
        stage,
        asDateOnly(d.closeDate),
        asTimestamp(d.createdAt, nowIso),
        asTimestamp(d.updatedAt, nowIso),
      ]
    );
    dealsInserted += res.rowCount || 0;
  }
  report.deals = { source: deals.length, inserted: dealsInserted };

  // 5. Tasks
  const tasks = bundle.collections.tasks || [];
  let tasksInserted = 0;
  for (const t of tasks) {
    const id = asText(t.id).trim();
    if (!id) continue;
    const status = asText(t.status) === 'completed' ? 'completed' : 'open';
    const relType = asNullableText(t.relatedType);
    const validRelType =
      relType && ['lead', 'contact', 'deal', 'company', 'enquiry'].includes(relType)
        ? relType
        : null;
    const res = await client.query(
      `INSERT INTO tasks (
        id, owner_id, title, due_at, status, related_type, related_id, related_label, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (id) DO NOTHING`,
      [
        id,
        'usr_admin',
        asText(t.title, 'Untitled Task'),
        asTimestamp(t.dueAt, nowIso),
        status,
        validRelType,
        asNullableText(t.relatedId),
        asNullableText(t.relatedLabel),
        asTimestamp(t.createdAt, nowIso),
        asTimestamp(t.updatedAt, nowIso),
      ]
    );
    tasksInserted += res.rowCount || 0;
  }
  report.tasks = { source: tasks.length, inserted: tasksInserted };

  // 6. Activities
  const activities = bundle.collections.activities || [];
  let activitiesInserted = 0;
  for (const a of activities) {
    const id = asText(a.id).trim();
    if (!id) continue;
    const type = VALID_ACTIVITY_TYPES.has(asText(a.type)) ? asText(a.type) : 'note';
    const relType = asText(a.relatedType);
    const validRelType = ['lead', 'contact', 'deal', 'company', 'enquiry'].includes(relType)
      ? relType
      : 'lead';
    const res = await client.query(
      `INSERT INTO activities (
        id, owner_id, type, title, body, related_type, related_id, related_label, occurred_at, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (id) DO NOTHING`,
      [
        id,
        'usr_admin',
        type,
        asText(a.title, 'Activity'),
        asText(a.body),
        validRelType,
        asText(a.relatedId),
        asNullableText(a.relatedLabel),
        asTimestamp(a.occurredAt, nowIso),
        asTimestamp(a.createdAt, nowIso),
        asTimestamp(a.updatedAt, nowIso),
      ]
    );
    activitiesInserted += res.rowCount || 0;
  }
  report.activities = { source: activities.length, inserted: activitiesInserted };

  // 7. API Request Logs
  const logs = bundle.collections.logs || [];
  let logsInserted = 0;
  for (const log of logs) {
    const id = asText(log.id).trim();
    if (!id) continue;
    const channel = log.channel === 'internal' ? 'internal' : 'v1-api';
    const res = await client.query(
      `INSERT INTO api_request_logs (
        id, request_id, timestamp, method, endpoint, status, latency_ms, actor, channel,
        total_count, created_count, updated_count, rejected_count, error_summary
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      ON CONFLICT (id) DO NOTHING`,
      [
        id,
        id,
        asTimestamp(log.timestamp, nowIso),
        asText(log.method, 'POST'),
        asText(log.endpoint, '/api/v1/leads'),
        Math.floor(Number(log.status) || 200),
        Math.max(0, Math.floor(Number(log.latencyMs) || 0)),
        asText(log.actor, 'x-api-key'),
        channel,
        asNonNegativeNum(log.totalCount),
        asNonNegativeNum(log.createdCount),
        asNonNegativeNum(log.updatedCount),
        asNonNegativeNum(log.rejectedCount),
        asNullableText(log.errorSummary),
      ]
    );
    logsInserted += res.rowCount || 0;
  }
  report.api_request_logs = { source: logs.length, inserted: logsInserted };

  return report;
}

async function main(): Promise<void> {
  const { file, dryRun } = parseArgs();
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required.');
  }

  const resolvedFile = path.resolve(process.cwd(), file);
  const exportsRoot = path.resolve(process.cwd(), 'migration-exports');
  if (!resolvedFile.startsWith(exportsRoot + path.sep)) {
    throw new Error('Export file must reside inside the migration-exports/ directory.');
  }
  if (!fs.existsSync(resolvedFile)) {
    throw new Error(`Export file not found: ${resolvedFile}`);
  }

  const raw = fs.readFileSync(resolvedFile, 'utf8');
  const bundle = JSON.parse(raw) as ExportBundle;
  if (!bundle || !bundle.collections || typeof bundle.collections !== 'object') {
    throw new Error('Invalid export JSON format.');
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: resolveSsl(databaseUrl),
    max: 2,
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const report = await importAll(client, bundle);

    const destCounts: Record<string, number> = {};
    for (const table of [
      'companies',
      'contacts',
      'leads',
      'deals',
      'tasks',
      'activities',
      'api_request_logs',
    ]) {
      const q = await client.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM ${table}`);
      destCounts[table] = Number(q.rows[0]?.count || 0);
    }

    if (dryRun) {
      await client.query('ROLLBACK');
      console.log('DRY RUN complete — all changes were rolled back.\n');
    } else {
      await client.query(
        `INSERT INTO integration_settings (key, value)
         VALUES ('last_netlify_import', $1::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [
          JSON.stringify({
            importedAt: new Date().toISOString(),
            exportedAt: bundle.exportedAt,
            report,
            destCounts,
          }),
        ]
      );
      await client.query('COMMIT');
      console.log('LIVE IMPORT committed successfully.\n');
    }

    console.log('Migration Summary (source vs. inserted vs. destination total):');
    for (const [table, stats] of Object.entries(report)) {
      console.log(
        `  - ${table}: source=${stats.source}, inserted=${stats.inserted}, db_total=${destCounts[table]}`
      );
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Import failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
