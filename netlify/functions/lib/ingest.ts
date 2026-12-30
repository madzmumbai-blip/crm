import crypto from 'crypto';
import type {
  CompanyRecord,
  ContactRecord,
  LeadRecord,
  LeadSource,
  LeadStatus,
} from '../../../src/types/crm.js';
import {
  ADMIN_USER,
  getAllCompanies,
  getAllContacts,
  getAllLeads,
  PREFIXES,
  putRecord,
} from './store.js';

export const MAX_INGEST_BATCH = 500;
export const DEFAULT_LEAD_NAME = 'Unnamed Lead';
export const DEFAULT_CONTACT_NAME = 'Unnamed Contact';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const LEAD_SOURCE_ALIASES: Array<{ match: string[]; value: LeadSource }> = [
  { match: ['inbound web', 'inbound', 'web', 'website', 'form', 'organic', 'seo', 'ads', 'facebook', 'meta', 'google', 'instagram', 'linkedin'], value: 'Inbound Web' },
  { match: ['outbound sdr', 'outbound', 'sdr', 'cold', 'cold call', 'cold email', 'calling'], value: 'Outbound SDR' },
  { match: ['partner referral', 'partner', 'referral', 'referred', 'word of mouth'], value: 'Partner Referral' },
  { match: ['events & webinars', 'events', 'event', 'webinar', 'webinars', 'conference', 'expo', 'summit', 'trade show'], value: 'Events & Webinars' },
];

const LEAD_STATUS_MAP: Record<string, LeadStatus> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  unqualified: 'Unqualified',
};

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function normKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function cleanScalar(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'boolean') return '';
  return '';
}

function parseNumericValue(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  if (typeof val === 'number') {
    return Number.isFinite(val) && val >= 0 ? val : undefined;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₹$,\s]/g, '').trim();
    if (!cleaned) return undefined;
    const num = Number(cleaned);
    return Number.isFinite(num) && num >= 0 ? num : undefined;
  }
  return undefined;
}

export function normalizePhoneDigits(phone: string | undefined | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  if (digits.length >= 7) return digits;
  return '';
}

export function normalizeEmail(email: string | undefined | null): string {
  const trimmed = (email || '').trim().toLowerCase();
  return EMAIL_RE.test(trimmed) ? trimmed : '';
}

export function mapLeadSource(raw: string): { source: LeadSource; sourceLabel?: string } {
  const cleaned = raw.trim();
  if (!cleaned) return { source: 'Inbound Web' };
  const lower = cleaned.toLowerCase();
  for (const entry of LEAD_SOURCE_ALIASES) {
    if (entry.match.includes(lower)) {
      return {
        source: entry.value,
        sourceLabel: cleaned.toLowerCase() === entry.value.toLowerCase() ? undefined : cleaned,
      };
    }
  }
  return { source: 'Inbound Web', sourceLabel: cleaned };
}

export function mapLeadStatus(raw: string): LeadStatus | undefined {
  const key = raw.trim().toLowerCase();
  return LEAD_STATUS_MAP[key];
}

export interface NormalizedPayload {
  recognizedCount: number;
  externalId?: string;
  name?: string;
  phone?: string;
  email?: string;
  company?: string;
  source?: LeadSource;
  sourceLabel?: string;
  status?: LeadStatus;
  value?: number;
  notes?: string;
  location?: string;
  role?: string;
}

function pickFirst(map: Map<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    const nk = normKey(alias);
    if (map.has(nk)) {
      const v = map.get(nk);
      if (v !== null && v !== undefined && String(v).trim() !== '') {
        return v;
      }
    }
  }
  return undefined;
}

export function normalizeIngestPayload(raw: unknown): NormalizedPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { recognizedCount: 0 };
  }
  const map = new Map<string, unknown>();
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const nk = normKey(k);
    if (!map.has(nk) || map.get(nk) === '' || map.get(nk) === null || map.get(nk) === undefined) {
      map.set(nk, v);
    }
  }

  let recognizedCount = 0;

  // Name: name, full_name, fullName, or first_name + last_name
  let name = cleanScalar(pickFirst(map, ['name', 'full_name', 'fullName', 'contact_name', 'lead_name']));
  if (!name) {
    const first = cleanScalar(pickFirst(map, ['first_name', 'firstName', 'fname']));
    const last = cleanScalar(pickFirst(map, ['last_name', 'lastName', 'lname']));
    name = [first, last].filter(Boolean).join(' ').trim();
  }
  if (name) recognizedCount += 1;

  // Phone: phone, mobile, phone_number, contact_number
  const phone = cleanScalar(
    pickFirst(map, ['phone', 'mobile', 'phone_number', 'contact_number', 'mobile_number', 'whatsapp'])
  );
  if (phone) recognizedCount += 1;

  // Email: email, email_address
  const rawEmail = cleanScalar(pickFirst(map, ['email', 'email_address', 'work_email']));
  const email = rawEmail ? rawEmail.toLowerCase() : '';
  if (email) recognizedCount += 1;

  // Company: company, company_name, organization
  const company = cleanScalar(
    pickFirst(map, ['company', 'company_name', 'organization', 'organisation', 'account_name'])
  );
  if (company) recognizedCount += 1;

  // External ID
  const externalId = cleanScalar(
    pickFirst(map, ['externalId', 'external_id', 'ext_id', 'ref_id', 'reference_id'])
  );
  if (externalId) recognizedCount += 1;

  // Source
  const rawSource = cleanScalar(pickFirst(map, ['source', 'lead_source', 'channel', 'utm_source']));
  let source: LeadSource | undefined;
  let sourceLabel: string | undefined;
  if (rawSource) {
    const mapped = mapLeadSource(rawSource);
    source = mapped.source;
    sourceLabel = mapped.sourceLabel;
    recognizedCount += 1;
  }

  // Status
  const rawStatus = cleanScalar(pickFirst(map, ['status', 'lead_status', 'stage']));
  let status: LeadStatus | undefined;
  if (rawStatus) {
    const mappedStatus = mapLeadStatus(rawStatus);
    if (mappedStatus) {
      status = mappedStatus;
      recognizedCount += 1;
    }
  }

  // Value
  const rawValue = pickFirst(map, ['value', 'deal_value', 'estimated_value', 'amount', 'budget']);
  const value = parseNumericValue(rawValue);
  if (value !== undefined) recognizedCount += 1;

  // Notes
  const notes = cleanScalar(pickFirst(map, ['notes', 'note', 'message', 'comments', 'comment', 'description']));
  if (notes) recognizedCount += 1;

  // Location
  const location = cleanScalar(pickFirst(map, ['location', 'city', 'region', 'state', 'address']));
  if (location) recognizedCount += 1;

  // Role
  const role = cleanScalar(pickFirst(map, ['role', 'title', 'job_title', 'designation', 'position']));
  if (role) recognizedCount += 1;

  return {
    recognizedCount,
    externalId: externalId || undefined,
    name: name || undefined,
    phone: phone || undefined,
    email: email || undefined,
    company: company || undefined,
    source,
    sourceLabel,
    status,
    value,
    notes: notes || undefined,
    location: location || undefined,
    role: role || undefined,
  };
}

function isPlaceholderName(name: string | undefined | null, defaults: string[]): boolean {
  const cleaned = (name || '').trim().toLowerCase();
  if (!cleaned) return true;
  return defaults.some((d) => d.toLowerCase() === cleaned);
}

export interface IngestItemResult {
  index: number;
  action: 'created' | 'updated' | 'rejected';
  id?: string;
  matchedBy?: 'externalId' | 'email' | 'phone';
  reason?: string;
}

export interface IngestResponseBody {
  ok: true;
  summary: {
    total: number;
    created: number;
    updated: number;
    rejected: number;
  };
  createdCount: number;
  updatedCount: number;
  rejectedCount: number;
  createdIds: string[];
  updatedIds: string[];
  rejected: Array<{ index: number; reason: string }>;
  results: IngestItemResult[];
}

export function extractBatch(body: unknown): { items: unknown[] | null; error?: string; status?: number } {
  if (Array.isArray(body)) {
    if (body.length === 0) {
      return { items: null, error: 'Payload array cannot be empty.', status: 400 };
    }
    if (body.length > MAX_INGEST_BATCH) {
      return {
        items: null,
        error: `Batch limit exceeded. Send at most ${MAX_INGEST_BATCH} records per request.`,
        status: 400,
      };
    }
    return { items: body };
  }
  if (body && typeof body === 'object') {
    return { items: [body] };
  }
  return { items: null, error: 'Request body must be a JSON object or an array of up to 500 objects.', status: 400 };
}

function findMatchingLead(
  leads: LeadRecord[],
  payload: NormalizedPayload
): { record: LeadRecord; matchedBy: 'externalId' | 'email' | 'phone' } | null {
  if (payload.externalId) {
    const ext = payload.externalId.toLowerCase();
    const hit = leads.find((l) => (l.externalId || '').trim().toLowerCase() === ext);
    if (hit) return { record: hit, matchedBy: 'externalId' };
  }
  if (payload.email) {
    const em = payload.email.toLowerCase();
    const hit = leads.find((l) => (l.email || '').trim().toLowerCase() === em);
    if (hit) return { record: hit, matchedBy: 'email' };
  }
  if (payload.phone) {
    const norm = normalizePhoneDigits(payload.phone);
    if (norm) {
      const hit = leads.find((l) => normalizePhoneDigits(l.phone) === norm);
      if (hit) return { record: hit, matchedBy: 'phone' };
    }
  }
  return null;
}

function findMatchingContact(
  contacts: ContactRecord[],
  payload: NormalizedPayload
): { record: ContactRecord; matchedBy: 'externalId' | 'email' | 'phone' } | null {
  if (payload.externalId) {
    const ext = payload.externalId.toLowerCase();
    const hit = contacts.find(
      (c) => ((c as ContactRecord & { externalId?: string }).externalId || '').trim().toLowerCase() === ext
    );
    if (hit) return { record: hit, matchedBy: 'externalId' };
  }
  if (payload.email) {
    const em = payload.email.toLowerCase();
    const hit = contacts.find((c) => (c.email || '').trim().toLowerCase() === em);
    if (hit) return { record: hit, matchedBy: 'email' };
  }
  if (payload.phone) {
    const norm = normalizePhoneDigits(payload.phone);
    if (norm) {
      const hit = contacts.find((c) => normalizePhoneDigits(c.phone) === norm);
      if (hit) return { record: hit, matchedBy: 'phone' };
    }
  }
  return null;
}

export async function ingestLeads(items: unknown[]): Promise<IngestResponseBody> {
  const existing = await getAllLeads();
  const createdIds: string[] = [];
  const updatedIds: string[] = [];
  const rejected: Array<{ index: number; reason: string }> = [];
  const results: IngestItemResult[] = [];
  const now = new Date().toISOString();

  for (let i = 0; i < items.length; i += 1) {
    const payload = normalizeIngestPayload(items[i]);
    if (payload.recognizedCount === 0) {
      const reason = 'No recognised CRM fields found.';
      rejected.push({ index: i, reason });
      results.push({ index: i, action: 'rejected', reason });
      continue;
    }

    const match = findMatchingLead(existing, payload);
    if (match) {
      const rec = match.record;
      // Never overwrite saved values with blanks; allow upgrading placeholder default name
      if (payload.name && (isPlaceholderName(rec.name, [DEFAULT_LEAD_NAME]) || payload.name.trim())) {
        rec.name = payload.name;
      }
      if (payload.company) rec.company = payload.company;
      if (payload.phone) rec.phone = payload.phone;
      if (payload.email) rec.email = payload.email;
      if (payload.externalId) rec.externalId = payload.externalId;
      if (payload.source) {
        rec.source = payload.source;
        if (payload.sourceLabel) {
          rec.sourceLabel = payload.sourceLabel;
        } else if (!rec.sourceLabel) {
          rec.sourceLabel = undefined;
        }
      }
      if (payload.status) rec.status = payload.status;
      if (payload.value !== undefined) rec.value = payload.value;
      if (payload.notes) {
        rec.notes = rec.notes && rec.notes !== payload.notes
          ? `${rec.notes}\n${payload.notes}`
          : payload.notes;
      }
      if (payload.location) rec.location = payload.location;
      if (payload.role) rec.role = payload.role;
      rec.updatedAt = now;

      await putRecord(PREFIXES.leads, rec.id, rec);
      if (!updatedIds.includes(rec.id)) updatedIds.push(rec.id);
      results.push({ index: i, action: 'updated', id: rec.id, matchedBy: match.matchedBy });
    } else {
      const id = makeId('lead');
      const rec: LeadRecord = {
        id,
        ownerId: ADMIN_USER.id,
        externalId: payload.externalId,
        name: payload.name || DEFAULT_LEAD_NAME,
        company: payload.company || '',
        phone: payload.phone || '',
        email: payload.email || '',
        source: payload.source || 'Inbound Web',
        sourceLabel: payload.sourceLabel,
        status: payload.status || 'New',
        value: payload.value,
        notes: payload.notes || '',
        location: payload.location || '',
        role: payload.role || '',
        createdAt: now,
        updatedAt: now,
      };
      await putRecord(PREFIXES.leads, id, rec);
      existing.unshift(rec);
      createdIds.push(id);
      results.push({ index: i, action: 'created', id });
    }
  }

  return {
    ok: true,
    summary: {
      total: items.length,
      created: createdIds.length,
      updated: updatedIds.length,
      rejected: rejected.length,
    },
    createdCount: createdIds.length,
    updatedCount: updatedIds.length,
    rejectedCount: rejected.length,
    createdIds,
    updatedIds,
    rejected,
    results,
  };
}

export async function ingestContacts(items: unknown[]): Promise<IngestResponseBody> {
  const [existing, companies] = await Promise.all([getAllContacts(), getAllCompanies()]);
  const createdIds: string[] = [];
  const updatedIds: string[] = [];
  const rejected: Array<{ index: number; reason: string }> = [];
  const results: IngestItemResult[] = [];
  const now = new Date().toISOString();

  async function resolveCompany(companyName: string | undefined): Promise<CompanyRecord | null> {
    if (!companyName) return null;
    const norm = companyName.trim().toLowerCase();
    const found = companies.find((c) => c.name.trim().toLowerCase() === norm);
    if (found) return found;
    const newCo: CompanyRecord = {
      id: makeId('cmp'),
      ownerId: ADMIN_USER.id,
      name: companyName.trim(),
      industry: 'General',
      employees: 0,
      annualRevenue: 0,
      tier: 'Growth',
      location: '',
      website: '',
      createdAt: now,
      updatedAt: now,
    };
    await putRecord(PREFIXES.companies, newCo.id, newCo);
    companies.unshift(newCo);
    return newCo;
  }

  for (let i = 0; i < items.length; i += 1) {
    const payload = normalizeIngestPayload(items[i]);
    if (payload.recognizedCount === 0) {
      const reason = 'No recognised CRM fields found.';
      rejected.push({ index: i, reason });
      results.push({ index: i, action: 'rejected', reason });
      continue;
    }

    const match = findMatchingContact(existing, payload);
    if (match) {
      const rec = match.record as ContactRecord & { externalId?: string; notes?: string; value?: number };
      if (payload.name && (isPlaceholderName(rec.name, [DEFAULT_CONTACT_NAME]) || payload.name.trim())) {
        rec.name = payload.name;
      }
      if (payload.phone) rec.phone = payload.phone;
      if (payload.email) rec.email = payload.email;
      if (payload.role) rec.role = payload.role;
      if (payload.location) rec.location = payload.location;
      if (payload.source) rec.source = payload.source;
      if (payload.status) rec.status = payload.status;
      if (payload.externalId) rec.externalId = payload.externalId;
      if (payload.value !== undefined) rec.value = payload.value;
      if (payload.notes) {
        rec.notes = rec.notes && rec.notes !== payload.notes
          ? `${rec.notes}\n${payload.notes}`
          : payload.notes;
      }
      if (payload.company) {
        const co = await resolveCompany(payload.company);
        rec.companyName = co ? co.name : payload.company;
        if (co) rec.companyId = co.id;
      }
      rec.updatedAt = now;

      await putRecord(PREFIXES.contacts, rec.id, rec);
      if (!updatedIds.includes(rec.id)) updatedIds.push(rec.id);
      results.push({ index: i, action: 'updated', id: rec.id, matchedBy: match.matchedBy });
    } else {
      const id = makeId('cnt');
      const co = await resolveCompany(payload.company);
      const rec: ContactRecord & { externalId?: string; notes?: string; value?: number } = {
        id,
        ownerId: ADMIN_USER.id,
        externalId: payload.externalId,
        name: payload.name || DEFAULT_CONTACT_NAME,
        email: payload.email || '',
        phone: payload.phone || '',
        role: payload.role || '',
        location: payload.location || '',
        companyId: co?.id || '',
        companyName: co?.name || payload.company || '',
        source: payload.source || 'Inbound Web',
        status: payload.status || 'New',
        notes: payload.notes,
        value: payload.value,
        createdAt: now,
        updatedAt: now,
      };
      await putRecord(PREFIXES.contacts, id, rec);
      existing.unshift(rec);
      createdIds.push(id);
      results.push({ index: i, action: 'created', id });
    }
  }

  return {
    ok: true,
    summary: {
      total: items.length,
      created: createdIds.length,
      updated: updatedIds.length,
      rejected: rejected.length,
    },
    createdCount: createdIds.length,
    updatedCount: updatedIds.length,
    rejectedCount: rejected.length,
    createdIds,
    updatedIds,
    rejected,
    results,
  };
}
