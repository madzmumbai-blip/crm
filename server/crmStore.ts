import type {
  ActivityRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  LeadRecord,
  TaskRecord,
} from '../src/types/crm.js';
import type { BlobListResult, BlobStoreLike } from '../netlify/functions/lib/store.js';
import { query } from './db.js';

type CrmEntity = 'leads' | 'contacts' | 'companies' | 'deals' | 'tasks' | 'activities';

const DEFAULT_OWNER_ID = 'usr_admin';

const PREFIX_MAP: Array<{ prefix: string; entity: CrmEntity | 'logs' }> = [
  { prefix: 'leads/', entity: 'leads' },
  { prefix: 'contacts/', entity: 'contacts' },
  { prefix: 'companies/', entity: 'companies' },
  { prefix: 'deals/', entity: 'deals' },
  { prefix: 'tasks/', entity: 'tasks' },
  { prefix: 'activities/', entity: 'activities' },
  { prefix: 'logs/', entity: 'logs' },
];

function parsePrefix(prefix: string | undefined): CrmEntity | 'logs' | null {
  if (!prefix) return null;
  for (const entry of PREFIX_MAP) {
    if (prefix === entry.prefix || prefix === entry.entity) {
      return entry.entity;
    }
  }
  return null;
}

function parseKey(key: string): { entity: CrmEntity | 'logs'; id: string } | null {
  for (const entry of PREFIX_MAP) {
    if (key.startsWith(entry.prefix)) {
      const id = key.slice(entry.prefix.length);
      if (!id) return null;
      return { entity: entry.entity, id };
    }
  }
  return null;
}

function normalizePhoneDigits(phone: string | undefined | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  if (digits.length >= 7) return digits;
  return '';
}

function nullableText(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function nullableDate(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) {
    return Number.isNaN(v.getTime()) ? null : v.toISOString();
  }
  const s = String(v).trim();
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function nullableDateOnly(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function requiredTimestamp(v: unknown): string {
  return nullableDate(v) || new Date().toISOString();
}

function nullableNumber(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toIsoString(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string' && v.trim()) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? v : d.toISOString();
  }
  return new Date().toISOString();
}

function toOptionalIso(v: unknown): string | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v.toISOString();
  const s = String(v).trim();
  if (!s) return undefined;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toISOString();
}

function toDateOnly(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'string') return v.slice(0, 10);
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return '';
}

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function mapLeadRow(r: Record<string, unknown>): LeadRecord {
  const convertedAt = toOptionalIso(r.converted_at);
  return {
    id: String(r.id),
    ownerId: String(r.owner_id || DEFAULT_OWNER_ID),
    ...(r.external_id ? { externalId: String(r.external_id) } : {}),
    name: String(r.name || ''),
    company: String(r.company || ''),
    phone: String(r.phone || ''),
    email: String(r.email || ''),
    source: (r.source || 'Inbound Web') as LeadRecord['source'],
    ...(r.source_label ? { sourceLabel: String(r.source_label) } : {}),
    status: (r.status || 'New') as LeadRecord['status'],
    ...(r.value !== null && r.value !== undefined ? { value: toNum(r.value) } : {}),
    ...(r.notes ? { notes: String(r.notes) } : {}),
    location: String(r.location || ''),
    role: String(r.role || ''),
    ...(r.company_id ? { companyId: String(r.company_id) } : {}),
    ...(convertedAt ? { convertedAt } : {}),
    ...(r.converted_contact_id ? { convertedContactId: String(r.converted_contact_id) } : {}),
    createdAt: toIsoString(r.created_at),
    updatedAt: toIsoString(r.updated_at),
  };
}

function mapContactRow(r: Record<string, unknown>): ContactRecord {
  const out: ContactRecord & { externalId?: string; notes?: string; value?: number } = {
    id: String(r.id),
    ownerId: String(r.owner_id || DEFAULT_OWNER_ID),
    name: String(r.name || ''),
    email: String(r.email || ''),
    phone: String(r.phone || ''),
    role: String(r.role || ''),
    location: String(r.location || ''),
    companyId: r.company_id ? String(r.company_id) : '',
    companyName: String(r.company_name || ''),
    source: (r.source || 'Inbound Web') as ContactRecord['source'],
    status: (r.status || 'New') as ContactRecord['status'],
    createdAt: toIsoString(r.created_at),
    updatedAt: toIsoString(r.updated_at),
  };
  if (r.external_id) out.externalId = String(r.external_id);
  if (r.notes) out.notes = String(r.notes);
  if (r.value !== null && r.value !== undefined) out.value = toNum(r.value);
  return out;
}

function mapCompanyRow(r: Record<string, unknown>): CompanyRecord {
  return {
    id: String(r.id),
    ownerId: String(r.owner_id || DEFAULT_OWNER_ID),
    name: String(r.name || ''),
    industry: String(r.industry || 'General'),
    employees: Math.trunc(toNum(r.employees, 0)),
    annualRevenue: toNum(r.annual_revenue, 0),
    tier: (r.tier || 'Growth') as CompanyRecord['tier'],
    location: String(r.location || ''),
    website: String(r.website || ''),
    createdAt: toIsoString(r.created_at),
    updatedAt: toIsoString(r.updated_at),
  };
}

function mapDealRow(r: Record<string, unknown>): DealRecord {
  return {
    id: String(r.id),
    ownerId: String(r.owner_id || DEFAULT_OWNER_ID),
    title: String(r.title || ''),
    companyId: r.company_id ? String(r.company_id) : '',
    companyName: String(r.company_name || ''),
    ...(r.contact_id ? { contactId: String(r.contact_id) } : {}),
    value: toNum(r.value, 0),
    stage: (r.stage || 'New') as DealRecord['stage'],
    closeDate: toDateOnly(r.close_date),
    createdAt: toIsoString(r.created_at),
    updatedAt: toIsoString(r.updated_at),
  };
}

function mapTaskRow(r: Record<string, unknown>): TaskRecord {
  return {
    id: String(r.id),
    ownerId: String(r.owner_id || DEFAULT_OWNER_ID),
    title: String(r.title || ''),
    dueAt: toIsoString(r.due_at),
    status: (r.status || 'open') as TaskRecord['status'],
    ...(r.related_type ? { relatedType: r.related_type as TaskRecord['relatedType'] } : {}),
    ...(r.related_id ? { relatedId: String(r.related_id) } : {}),
    ...(r.related_label ? { relatedLabel: String(r.related_label) } : {}),
    createdAt: toIsoString(r.created_at),
    updatedAt: toIsoString(r.updated_at),
  };
}

function mapActivityRow(r: Record<string, unknown>): ActivityRecord {
  return {
    id: String(r.id),
    ownerId: String(r.owner_id || DEFAULT_OWNER_ID),
    type: (r.type || 'note') as ActivityRecord['type'],
    title: String(r.title || ''),
    body: String(r.body || ''),
    relatedType: (r.related_type || 'lead') as ActivityRecord['relatedType'],
    relatedId: String(r.related_id || ''),
    ...(r.related_label ? { relatedLabel: String(r.related_label) } : {}),
    occurredAt: toIsoString(r.occurred_at),
    createdAt: toIsoString(r.created_at),
    updatedAt: toIsoString(r.updated_at),
  };
}

async function selectById(entity: CrmEntity, id: string): Promise<unknown> {
  switch (entity) {
    case 'leads': {
      const res = await query(
        `SELECT id, owner_id, external_id, name, company, company_id, phone, email,
                source, source_label, status, value, notes, location, role,
                converted_at, converted_contact_id, created_at, updated_at
         FROM leads WHERE id = $1 LIMIT 1`,
        [id]
      );
      return res.rows[0] ? mapLeadRow(res.rows[0]) : null;
    }
    case 'contacts': {
      const res = await query(
        `SELECT id, owner_id, external_id, name, email, phone, role, location,
                company_id, company_name, source, status, notes, value, created_at, updated_at
         FROM contacts WHERE id = $1 LIMIT 1`,
        [id]
      );
      return res.rows[0] ? mapContactRow(res.rows[0]) : null;
    }
    case 'companies': {
      const res = await query(
        `SELECT id, owner_id, name, industry, employees, annual_revenue, tier,
                location, website, created_at, updated_at
         FROM companies WHERE id = $1 LIMIT 1`,
        [id]
      );
      return res.rows[0] ? mapCompanyRow(res.rows[0]) : null;
    }
    case 'deals': {
      const res = await query(
        `SELECT id, owner_id, title, company_id, company_name, contact_id, value, stage,
                close_date::text AS close_date, created_at, updated_at
         FROM deals WHERE id = $1 LIMIT 1`,
        [id]
      );
      return res.rows[0] ? mapDealRow(res.rows[0]) : null;
    }
    case 'tasks': {
      const res = await query(
        `SELECT id, owner_id, title, due_at, status, related_type, related_id,
                related_label, created_at, updated_at
         FROM tasks WHERE id = $1 LIMIT 1`,
        [id]
      );
      return res.rows[0] ? mapTaskRow(res.rows[0]) : null;
    }
    case 'activities': {
      const res = await query(
        `SELECT id, owner_id, type, title, body, related_type, related_id,
                related_label, occurred_at, created_at, updated_at
         FROM activities WHERE id = $1 LIMIT 1`,
        [id]
      );
      return res.rows[0] ? mapActivityRow(res.rows[0]) : null;
    }
  }
}

async function selectAll(entity: CrmEntity): Promise<unknown[]> {
  switch (entity) {
    case 'leads': {
      const res = await query(
        `SELECT id, owner_id, external_id, name, company, company_id, phone, email,
                source, source_label, status, value, notes, location, role,
                converted_at, converted_contact_id, created_at, updated_at
         FROM leads ORDER BY updated_at DESC`
      );
      return res.rows.map(mapLeadRow);
    }
    case 'contacts': {
      const res = await query(
        `SELECT id, owner_id, external_id, name, email, phone, role, location,
                company_id, company_name, source, status, notes, value, created_at, updated_at
         FROM contacts ORDER BY updated_at DESC`
      );
      return res.rows.map(mapContactRow);
    }
    case 'companies': {
      const res = await query(
        `SELECT id, owner_id, name, industry, employees, annual_revenue, tier,
                location, website, created_at, updated_at
         FROM companies ORDER BY updated_at DESC`
      );
      return res.rows.map(mapCompanyRow);
    }
    case 'deals': {
      const res = await query(
        `SELECT id, owner_id, title, company_id, company_name, contact_id, value, stage,
                close_date::text AS close_date, created_at, updated_at
         FROM deals ORDER BY updated_at DESC`
      );
      return res.rows.map(mapDealRow);
    }
    case 'tasks': {
      const res = await query(
        `SELECT id, owner_id, title, due_at, status, related_type, related_id,
                related_label, created_at, updated_at
         FROM tasks ORDER BY due_at ASC`
      );
      return res.rows.map(mapTaskRow);
    }
    case 'activities': {
      const res = await query(
        `SELECT id, owner_id, type, title, body, related_type, related_id,
                related_label, occurred_at, created_at, updated_at
         FROM activities ORDER BY occurred_at DESC`
      );
      return res.rows.map(mapActivityRow);
    }
  }
}

async function selectKeys(entity: CrmEntity): Promise<BlobListResult> {
  let table: string;
  switch (entity) {
    case 'leads':
      table = 'leads';
      break;
    case 'contacts':
      table = 'contacts';
      break;
    case 'companies':
      table = 'companies';
      break;
    case 'deals':
      table = 'deals';
      break;
    case 'tasks':
      table = 'tasks';
      break;
    case 'activities':
      table = 'activities';
      break;
  }
  const res = await query<{ id: string }>(`SELECT id FROM ${table}`);
  return {
    blobs: res.rows.map((r) => ({ key: `${entity}/${r.id}` })),
  };
}

async function upsertByEntity(
  entity: CrmEntity,
  id: string,
  value: Record<string, unknown>
): Promise<void> {
  const ownerId = String(value.ownerId || DEFAULT_OWNER_ID).trim() || DEFAULT_OWNER_ID;
  const createdAt = requiredTimestamp(value.createdAt);
  const updatedAt = requiredTimestamp(value.updatedAt);

  switch (entity) {
    case 'leads': {
      const phone = String(value.phone || '');
      const phoneNorm = normalizePhoneDigits(phone);
      await query(
        `INSERT INTO leads (
           id, owner_id, external_id, name, company, company_id, phone, phone_normalized,
           email, source, source_label, status, value, notes, location, role,
           converted_at, converted_contact_id, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20
         )
         ON CONFLICT (id) DO UPDATE SET
           owner_id = EXCLUDED.owner_id,
           external_id = EXCLUDED.external_id,
           name = EXCLUDED.name,
           company = EXCLUDED.company,
           company_id = EXCLUDED.company_id,
           phone = EXCLUDED.phone,
           phone_normalized = EXCLUDED.phone_normalized,
           email = EXCLUDED.email,
           source = EXCLUDED.source,
           source_label = EXCLUDED.source_label,
           status = EXCLUDED.status,
           value = EXCLUDED.value,
           notes = EXCLUDED.notes,
           location = EXCLUDED.location,
           role = EXCLUDED.role,
           converted_at = EXCLUDED.converted_at,
           converted_contact_id = EXCLUDED.converted_contact_id,
           updated_at = EXCLUDED.updated_at`,
        [
          id,
          ownerId,
          nullableText(value.externalId),
          String(value.name || ''),
          String(value.company || ''),
          nullableText(value.companyId),
          phone,
          phoneNorm,
          String(value.email || ''),
          String(value.source || 'Inbound Web'),
          nullableText(value.sourceLabel),
          String(value.status || 'New'),
          nullableNumber(value.value),
          String(value.notes || ''),
          String(value.location || ''),
          String(value.role || ''),
          nullableDate(value.convertedAt),
          nullableText(value.convertedContactId),
          createdAt,
          updatedAt,
        ]
      );
      return;
    }

    case 'contacts': {
      const phone = String(value.phone || '');
      const phoneNorm = normalizePhoneDigits(phone);
      await query(
        `INSERT INTO contacts (
           id, owner_id, external_id, name, email, phone, phone_normalized, role,
           location, company_id, company_name, source, status, notes, value,
           created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
         )
         ON CONFLICT (id) DO UPDATE SET
           owner_id = EXCLUDED.owner_id,
           external_id = EXCLUDED.external_id,
           name = EXCLUDED.name,
           email = EXCLUDED.email,
           phone = EXCLUDED.phone,
           phone_normalized = EXCLUDED.phone_normalized,
           role = EXCLUDED.role,
           location = EXCLUDED.location,
           company_id = EXCLUDED.company_id,
           company_name = EXCLUDED.company_name,
           source = EXCLUDED.source,
           status = EXCLUDED.status,
           notes = EXCLUDED.notes,
           value = EXCLUDED.value,
           updated_at = EXCLUDED.updated_at`,
        [
          id,
          ownerId,
          nullableText(value.externalId),
          String(value.name || ''),
          String(value.email || ''),
          phone,
          phoneNorm,
          String(value.role || ''),
          String(value.location || ''),
          nullableText(value.companyId),
          String(value.companyName || ''),
          String(value.source || 'Inbound Web'),
          String(value.status || 'New'),
          nullableText(value.notes),
          nullableNumber(value.value),
          createdAt,
          updatedAt,
        ]
      );
      return;
    }

    case 'companies': {
      await query(
        `INSERT INTO companies (
           id, owner_id, name, industry, employees, annual_revenue, tier,
           location, website, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11
         )
         ON CONFLICT (id) DO UPDATE SET
           owner_id = EXCLUDED.owner_id,
           name = EXCLUDED.name,
           industry = EXCLUDED.industry,
           employees = EXCLUDED.employees,
           annual_revenue = EXCLUDED.annual_revenue,
           tier = EXCLUDED.tier,
           location = EXCLUDED.location,
           website = EXCLUDED.website,
           updated_at = EXCLUDED.updated_at`,
        [
          id,
          ownerId,
          String(value.name || ''),
          String(value.industry || 'General'),
          Math.max(0, Math.trunc(toNum(value.employees, 0))),
          Math.max(0, toNum(value.annualRevenue, 0)),
          String(value.tier || 'Growth'),
          String(value.location || ''),
          String(value.website || ''),
          createdAt,
          updatedAt,
        ]
      );
      return;
    }

    case 'deals': {
      await query(
        `INSERT INTO deals (
           id, owner_id, title, company_id, company_name, contact_id, value, stage,
           close_date, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11
         )
         ON CONFLICT (id) DO UPDATE SET
           owner_id = EXCLUDED.owner_id,
           title = EXCLUDED.title,
           company_id = EXCLUDED.company_id,
           company_name = EXCLUDED.company_name,
           contact_id = EXCLUDED.contact_id,
           value = EXCLUDED.value,
           stage = EXCLUDED.stage,
           close_date = EXCLUDED.close_date,
           updated_at = EXCLUDED.updated_at`,
        [
          id,
          ownerId,
          String(value.title || ''),
          nullableText(value.companyId),
          String(value.companyName || ''),
          nullableText(value.contactId),
          Math.max(0, toNum(value.value, 0)),
          String(value.stage || 'New'),
          nullableDateOnly(value.closeDate),
          createdAt,
          updatedAt,
        ]
      );
      return;
    }

    case 'tasks': {
      await query(
        `INSERT INTO tasks (
           id, owner_id, title, due_at, status, related_type, related_id,
           related_label, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10
         )
         ON CONFLICT (id) DO UPDATE SET
           owner_id = EXCLUDED.owner_id,
           title = EXCLUDED.title,
           due_at = EXCLUDED.due_at,
           status = EXCLUDED.status,
           related_type = EXCLUDED.related_type,
           related_id = EXCLUDED.related_id,
           related_label = EXCLUDED.related_label,
           updated_at = EXCLUDED.updated_at`,
        [
          id,
          ownerId,
          String(value.title || ''),
          requiredTimestamp(value.dueAt),
          String(value.status || 'open'),
          nullableText(value.relatedType),
          nullableText(value.relatedId),
          nullableText(value.relatedLabel),
          createdAt,
          updatedAt,
        ]
      );
      return;
    }

    case 'activities': {
      await query(
        `INSERT INTO activities (
           id, owner_id, type, title, body, related_type, related_id,
           related_label, occurred_at, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11
         )
         ON CONFLICT (id) DO UPDATE SET
           owner_id = EXCLUDED.owner_id,
           type = EXCLUDED.type,
           title = EXCLUDED.title,
           body = EXCLUDED.body,
           related_type = EXCLUDED.related_type,
           related_id = EXCLUDED.related_id,
           related_label = EXCLUDED.related_label,
           occurred_at = EXCLUDED.occurred_at,
           updated_at = EXCLUDED.updated_at`,
        [
          id,
          ownerId,
          String(value.type || 'note'),
          String(value.title || ''),
          String(value.body || ''),
          String(value.relatedType || 'lead'),
          String(value.relatedId || ''),
          nullableText(value.relatedLabel),
          requiredTimestamp(value.occurredAt),
          createdAt,
          updatedAt,
        ]
      );
      return;
    }
  }
}

async function deleteByEntity(entity: CrmEntity, id: string): Promise<void> {
  switch (entity) {
    case 'leads':
      await query(`DELETE FROM leads WHERE id = $1`, [id]);
      return;
    case 'contacts':
      await query(`DELETE FROM contacts WHERE id = $1`, [id]);
      return;
    case 'companies':
      await query(`DELETE FROM companies WHERE id = $1`, [id]);
      return;
    case 'deals':
      await query(`DELETE FROM deals WHERE id = $1`, [id]);
      return;
    case 'tasks':
      await query(`DELETE FROM tasks WHERE id = $1`, [id]);
      return;
    case 'activities':
      await query(`DELETE FROM activities WHERE id = $1`, [id]);
      return;
  }
}

export const postgresCrmStore: BlobStoreLike = {
  async get(key) {
    const parsed = parseKey(key);
    if (!parsed || parsed.entity === 'logs') return null;
    return selectById(parsed.entity, parsed.id);
  },

  async setJSON(key, value) {
    const parsed = parseKey(key);
    if (!parsed || parsed.entity === 'logs') return;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    await upsertByEntity(parsed.entity, parsed.id, value as Record<string, unknown>);
  },

  async delete(key) {
    const parsed = parseKey(key);
    if (!parsed || parsed.entity === 'logs') return;
    await deleteByEntity(parsed.entity, parsed.id);
  },

  async list(options) {
    const entity = parsePrefix(options?.prefix);
    if (!entity || entity === 'logs') return { blobs: [] };
    return selectKeys(entity);
  },

  async listAll(prefix) {
    const entity = parsePrefix(prefix);
    if (!entity || entity === 'logs') return [];
    return selectAll(entity);
  },
};
