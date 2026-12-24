import ExcelJS from 'exceljs';
import {
  buildActivitiesSheet,
  buildCompaniesSheet,
  buildContactsSheet,
  buildDealsSheet,
  buildLeadsSheet,
  buildSummarySheet,
  buildTasksSheet,
  DATE_ONLY_RE,
  downloadWorkbookInBrowser,
  formatISTMonthLabel,
  getConvertedLeadIds,
  getISTDayKeyLocal,
  getISTMonthKey,
  getMonthsForRange,
  isDateInRange,
  parseDateRange,
} from './demoExcel';
import {
  DEMO_USER,
  loadDemoDb,
  resetDemoData,
  saveDemoDb,
  type DemoDatabase,
} from './demoStore';
import {
  COMPANY_TIERS,
  DEAL_STAGES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  type ActivityRecord,
  type ActivityType,
  type CompanyRecord,
  type ContactRecord,
  type DashboardData,
  type DealRecord,
  type DealStage,
  type LeadRecord,
  type LeadSource,
  type LeadStatus,
  type ReportResponse,
  type SearchResultItem,
  type TaskRecord,
  type TaskStatus,
} from '../types/crm';

export const API_BASE_URL = '';

export function resolveApiUrl(path: string): string {
  return path;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function setAuthToken(_token: string | null): void {
  // No-op in static demo mode
}

export function getAuthToken(): string | null {
  return null;
}

export function setUnauthorizedHandler(_handler: (() => void) | null): void {
  // No-op in static demo mode
}

export { DEMO_USER, resetDemoData };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_ACTIVITY_TYPES: ActivityType[] = ['call', 'email', 'meeting', 'note', 'stage_change'];

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${rand}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function buildOwnerNames(db: DemoDatabase): Record<string, string> {
  const map: Record<string, string> = {};
  for (const u of db.users) {
    map[u.id] = u.name;
  }
  return map;
}

function formatInrPlain(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(amount) ? amount : 0);
}

function normalizeText(value: string | undefined | null): string {
  return (value || '').trim().toLowerCase();
}

function lastTenDigits(phone: string | undefined | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  return digits.length >= 7 ? digits.slice(-10) : '';
}

function validateSafeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ApiError('Website URL must start with http:// or https://.', 400);
    }
    return withScheme;
  } catch {
    throw new ApiError('Enter a valid website URL.', 400);
  }
}

function parseJsonBody(body?: BodyInit | null): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      throw new ApiError('Invalid request payload.', 400);
    }
  }
  return {};
}

function addActivity(
  db: DemoDatabase,
  params: {
    type: ActivityType;
    title: string;
    body: string;
    relatedType: 'lead' | 'contact' | 'deal' | 'company';
    relatedId: string;
    relatedLabel?: string;
    ownerId?: string;
  }
): ActivityRecord {
  const ts = nowIso();
  const act: ActivityRecord = {
    id: makeId('act'),
    ownerId: params.ownerId || DEMO_USER.id,
    type: params.type,
    title: params.title,
    body: params.body,
    relatedType: params.relatedType,
    relatedId: params.relatedId,
    relatedLabel: params.relatedLabel,
    occurredAt: ts,
    createdAt: ts,
    updatedAt: ts,
  };
  db.activities.unshift(act);
  return act;
}

function sortByDateDesc<T extends { occurredAt?: string; updatedAt?: string }>(
  items: T[],
  key: 'occurredAt' | 'updatedAt'
): T[] {
  return [...items].sort((a, b) => {
    const ta = new Date(a[key] || 0).getTime();
    const tb = new Date(b[key] || 0).getTime();
    return tb - ta;
  });
}

function filterAndSortLeads(db: DemoDatabase, params: URLSearchParams): LeadRecord[] {
  const q = normalizeText(params.get('q'));
  const status = params.get('status') || 'all';
  const source = params.get('source') || 'all';
  const ownerId = params.get('ownerId') || 'all';
  const sortKey = params.get('sortKey') || 'updatedAt';
  const sortDir = params.get('sortDir') === 'asc' ? 1 : -1;

  const filtered = db.leads.filter((l) => {
    if (status !== 'all' && l.status !== status) return false;
    if (source !== 'all' && l.source !== source) return false;
    if (ownerId !== 'all' && l.ownerId !== ownerId) return false;
    if (q) {
      const hay = `${l.name} ${l.company} ${l.email} ${l.phone} ${l.source} ${l.status} ${l.location || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    if (sortKey === 'name') return a.name.localeCompare(b.name) * sortDir;
    if (sortKey === 'company') return a.company.localeCompare(b.company) * sortDir;
    if (sortKey === 'status') return a.status.localeCompare(b.status) * sortDir;
    if (sortKey === 'source') return a.source.localeCompare(b.source) * sortDir;
    if (sortKey === 'value') return ((a.value || 0) - (b.value || 0)) * sortDir;
    if (sortKey === 'createdAt') {
      return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * sortDir;
    }
    return (new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()) * sortDir;
  });
}

function filterAndSortContacts(db: DemoDatabase, params: URLSearchParams): ContactRecord[] {
  const q = normalizeText(params.get('q'));
  const status = params.get('status') || 'all';
  const source = params.get('source') || 'all';
  const ownerId = params.get('ownerId') || 'all';
  const sortKey = params.get('sortKey') || 'updatedAt';
  const sortDir = params.get('sortDir') === 'asc' ? 1 : -1;

  const filtered = db.contacts.filter((c) => {
    if (status !== 'all' && c.status !== status) return false;
    if (source !== 'all' && c.source !== source) return false;
    if (ownerId !== 'all' && c.ownerId !== ownerId) return false;
    if (q) {
      const hay = `${c.name} ${c.email} ${c.phone} ${c.companyName} ${c.role} ${c.location}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    if (sortKey === 'name') return a.name.localeCompare(b.name) * sortDir;
    if (sortKey === 'company' || sortKey === 'companyName') {
      return a.companyName.localeCompare(b.companyName) * sortDir;
    }
    if (sortKey === 'status') return a.status.localeCompare(b.status) * sortDir;
    if (sortKey === 'source') return a.source.localeCompare(b.source) * sortDir;
    if (sortKey === 'createdAt') {
      return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * sortDir;
    }
    return (new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()) * sortDir;
  });
}

function filterAndSortDeals(db: DemoDatabase, params: URLSearchParams): DealRecord[] {
  const q = normalizeText(params.get('q'));
  const stage = params.get('stage') || 'all';
  const ownerId = params.get('ownerId') || 'all';
  const sortBy = params.get('sortBy') || 'updatedAt';

  const filtered = db.deals.filter((d) => {
    if (stage !== 'all' && d.stage !== stage) return false;
    if (ownerId !== 'all' && d.ownerId !== ownerId) return false;
    if (q) {
      const hay = `${d.title} ${d.companyName} ${d.stage}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    if (sortBy === 'value-desc') return b.value - a.value;
    if (sortBy === 'value-asc') return a.value - b.value;
    if (sortBy === 'closeDate') return (a.closeDate || '').localeCompare(b.closeDate || '');
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

function filterAndSortTasks(db: DemoDatabase, params: URLSearchParams): TaskRecord[] {
  const q = normalizeText(params.get('q'));
  const tab = params.get('tab') || 'all';
  const ownerId = params.get('ownerId') || 'all';
  const sortBy = params.get('sortBy') || 'dueAt-asc';
  const todayIST = getISTDayKeyLocal(new Date());

  const filtered = db.tasks.filter((t) => {
    if (ownerId !== 'all' && t.ownerId !== ownerId) return false;
    if (tab === 'open' && t.status !== 'open') return false;
    if (tab === 'completed' && t.status !== 'completed') return false;
    if (tab === 'today') {
      if (t.status !== 'open' || getISTDayKeyLocal(t.dueAt) !== todayIST) return false;
    }
    if (tab === 'overdue') {
      const dueDay = getISTDayKeyLocal(t.dueAt);
      if (t.status !== 'open' || !dueDay || dueDay >= todayIST) return false;
    }
    if (q) {
      const hay = `${t.title} ${t.relatedLabel || ''} ${t.status}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    const ta = new Date(a.dueAt).getTime();
    const tb = new Date(b.dueAt).getTime();
    if (sortBy === 'dueAt-desc') return tb - ta;
    if (sortBy === 'updatedAt') {
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    }
    return ta - tb;
  });
}

function buildDashboard(db: DemoDatabase, params: URLSearchParams): DashboardData {
  const range = parseDateRange(params.get('range'), params.get('from'), params.get('to'));
  const leads = db.leads.filter((l) => isDateInRange(l.createdAt, range));
  const deals = db.deals.filter((d) => isDateInRange(d.closeDate || d.createdAt, range));
  const convertedIds = getConvertedLeadIds(db.activities);

  const convertedLeads = leads.filter(
    (l) => Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedIds.has(l.id)
  ).length;
  const openDeals = deals.filter((d) => d.stage !== 'Won' && d.stage !== 'Lost');
  const wonDeals = deals.filter((d) => d.stage === 'Won');
  const lostDeals = deals.filter((d) => d.stage === 'Lost');

  const pipelineValue = openDeals.reduce((sum, d) => sum + d.value, 0);
  const wonRevenue = wonDeals.reduce((sum, d) => sum + d.value, 0);
  const conversionRate = leads.length > 0 ? Math.round((convertedLeads / leads.length) * 1000) / 10 : 0;
  const closedCount = wonDeals.length + lostDeals.length;
  const winRate = closedCount > 0 ? Math.round((wonDeals.length / closedCount) * 1000) / 10 : 0;

  const months = getMonthsForRange(range);
  const monthBuckets = new Map<string, number>();
  months.forEach((m) => monthBuckets.set(m, 0));
  for (const d of wonDeals) {
    const key = getISTMonthKey(d.closeDate || d.updatedAt || d.createdAt);
    if (monthBuckets.has(key)) {
      monthBuckets.set(key, (monthBuckets.get(key) || 0) + d.value);
    }
  }
  const monthlyRevenue = months.map((m) => ({
    month: m,
    label: formatISTMonthLabel(m),
    value: monthBuckets.get(m) || 0,
  }));

  const stageCounts = new Map<DealStage, number>();
  DEAL_STAGES.forEach((s) => stageCounts.set(s, 0));
  for (const d of deals) {
    stageCounts.set(d.stage, (stageCounts.get(d.stage) || 0) + 1);
  }
  const maxStageCount = Math.max(1, ...Array.from(stageCounts.values()));
  const funnel = DEAL_STAGES.map((stage) => {
    const count = stageCounts.get(stage) || 0;
    return {
      stage,
      count,
      percent: Math.round((count / maxStageCount) * 100),
    };
  });

  const sourceCounts = new Map<LeadSource, number>();
  LEAD_SOURCES.forEach((s) => sourceCounts.set(s, 0));
  for (const l of leads) {
    sourceCounts.set(l.source, (sourceCounts.get(l.source) || 0) + 1);
  }
  const leadsBySource = LEAD_SOURCES.map((source) => {
    const count = sourceCounts.get(source) || 0;
    return {
      source,
      count,
      percent: leads.length > 0 ? Math.round((count / leads.length) * 100) : 0,
    };
  });

  const todayIST = getISTDayKeyLocal(new Date());
  const tasksDueToday = db.tasks
    .filter((t) => getISTDayKeyLocal(t.dueAt) === todayIST)
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());

  const openTasks = db.tasks.filter((t) => t.status === 'open').length;

  return {
    range: {
      key: range.key,
      label: range.label,
      from: range.from,
      to: range.to,
    },
    metrics: {
      totalLeads: leads.length,
      convertedLeads,
      openDeals: openDeals.length,
      lostDeals: lostDeals.length,
      pipelineValue,
      wonRevenue,
      conversionRate,
      winRate,
      openTasks,
      totalContacts: db.contacts.length,
      totalCompanies: db.companies.length,
    },
    monthlyRevenue,
    funnel,
    leadsBySource,
    tasksDueToday,
    ownerNames: buildOwnerNames(db),
  };
}

function buildReport(db: DemoDatabase, params: URLSearchParams): ReportResponse {
  const type = params.get('type') || 'revenue-by-owner';
  const range = parseDateRange(params.get('range'), params.get('from'), params.get('to'));

  if (type === 'pipeline-velocity') {
    const deals = db.deals.filter((d) => isDateInRange(d.closeDate || d.createdAt, range));
    const totalDeals = deals.length || 1;
    return {
      headers: ['Deal Stage', 'Deal Count', 'Stage Value (INR)', 'Avg Deal Value', 'Share of Pipeline'],
      rows: DEAL_STAGES.map((stage) => {
        const list = deals.filter((d) => d.stage === stage);
        const val = list.reduce((s, d) => s + d.value, 0);
        const avg = list.length > 0 ? Math.round(val / list.length) : 0;
        const share = Math.round((list.length / totalDeals) * 100);
        return {
          cells: [stage, String(list.length), formatInrPlain(val), formatInrPlain(avg), `${share}%`],
          highlightIndex: 2,
        };
      }),
    };
  }

  if (type === 'lead-source') {
    const leads = db.leads.filter((l) => isDateInRange(l.createdAt, range));
    const convertedIds = getConvertedLeadIds(db.activities);
    return {
      headers: ['Lead Source', 'Total Leads', 'Qualified', 'Converted', 'Conversion Rate'],
      rows: LEAD_SOURCES.map((source) => {
        const list = leads.filter((l) => l.source === source);
        const qual = list.filter((l) => l.status === 'Qualified').length;
        const conv = list.filter(
          (l) => Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedIds.has(l.id)
        ).length;
        const rate = list.length > 0 ? Math.round((conv / list.length) * 1000) / 10 : 0;
        return {
          cells: [source, String(list.length), String(qual), String(conv), `${rate}%`],
          highlightIndex: 4,
        };
      }),
    };
  }

  // Default: revenue-by-owner
  const deals = db.deals.filter((d) => isDateInRange(d.closeDate || d.createdAt, range));
  return {
    headers: ['Owner', 'Role', 'Won Deals', 'Won Revenue (INR)', 'Open Pipeline (INR)', 'Win Rate'],
    rows: db.users.map((u) => {
      const owned = deals.filter((d) => d.ownerId === u.id);
      const won = owned.filter((d) => d.stage === 'Won');
      const lost = owned.filter((d) => d.stage === 'Lost');
      const open = owned.filter((d) => d.stage !== 'Won' && d.stage !== 'Lost');
      const wonVal = won.reduce((s, d) => s + d.value, 0);
      const openVal = open.reduce((s, d) => s + d.value, 0);
      const closed = won.length + lost.length;
      const wr = closed > 0 ? Math.round((won.length / closed) * 1000) / 10 : 0;
      return {
        cells: [
          u.name,
          u.role,
          String(won.length),
          formatInrPlain(wonVal),
          formatInrPlain(openVal),
          `${wr}%`,
        ],
        highlightIndex: 3,
      };
    }),
  };
}

function buildSearchResults(db: DemoDatabase, rawQuery: string): SearchResultItem[] {
  const q = normalizeText(rawQuery);
  if (!q) return [];
  const results: SearchResultItem[] = [];

  for (const l of db.leads) {
    if (`${l.name} ${l.company} ${l.email}`.toLowerCase().includes(q)) {
      results.push({ type: 'Lead', id: l.id, title: l.name, sub: `${l.company} · ${l.status}` });
    }
  }
  for (const c of db.contacts) {
    if (`${c.name} ${c.companyName} ${c.email}`.toLowerCase().includes(q)) {
      results.push({ type: 'Contact', id: c.id, title: c.name, sub: `${c.companyName} · ${c.email}` });
    }
  }
  for (const co of db.companies) {
    if (`${co.name} ${co.industry} ${co.location}`.toLowerCase().includes(q)) {
      results.push({ type: 'Company', id: co.id, title: co.name, sub: `${co.industry} · ${co.location}` });
    }
  }
  for (const d of db.deals) {
    if (`${d.title} ${d.companyName} ${d.stage}`.toLowerCase().includes(q)) {
      results.push({ type: 'Deal', id: d.id, title: d.title, sub: `${d.companyName} · ${d.stage}` });
    }
  }

  return results.slice(0, 12);
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const [pathname, queryStr = ''] = path.split('?');
  const params = new URLSearchParams(queryStr);
  const body = parseJsonBody(options.body);
  const db = loadDemoDb();
  const ownerNames = buildOwnerNames(db);

  // Owners
  if (pathname === '/api/owners' && method === 'GET') {
    return {
      owners: db.users.map((u) => ({ id: u.id, name: u.name, role: u.role })),
    } as T;
  }

  // Dashboard
  if (pathname === '/api/dashboard' && method === 'GET') {
    return buildDashboard(db, params) as T;
  }

  // Search
  if (pathname === '/api/search' && method === 'GET') {
    return { results: buildSearchResults(db, params.get('q') || '') } as T;
  }

  // Reports
  if (pathname === '/api/reports' && method === 'GET') {
    return buildReport(db, params) as T;
  }

  // Leads collection
  if (pathname === '/api/leads') {
    if (method === 'GET') {
      return {
        items: sortByDateDesc(db.leads, 'updatedAt'),
        ownerNames,
      } as T;
    }
    if (method === 'POST') {
      const name = String(body.name || '').trim();
      const company = String(body.company || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const phone = String(body.phone || '').trim();
      if (!name || !company) {
        throw new ApiError('Name and company are required.', 400);
      }
      if (!email && !phone) {
        throw new ApiError('Provide either an email address or phone number.', 400);
      }
      if (email && !EMAIL_RE.test(email)) {
        throw new ApiError('Enter a valid email address.', 400);
      }
      const valueRaw = body.value;
      const value =
        valueRaw === undefined || valueRaw === null || valueRaw === ''
          ? undefined
          : Number(valueRaw);
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
        throw new ApiError('Lead value must be a non-negative INR number.', 400);
      }
      const source = LEAD_SOURCES.includes(body.source as LeadSource)
        ? (body.source as LeadSource)
        : 'Inbound Web';
      const status = LEAD_STATUSES.includes(body.status as LeadStatus)
        ? (body.status as LeadStatus)
        : 'New';
      const ownerId =
        typeof body.ownerId === 'string' && db.users.some((u) => u.id === body.ownerId)
          ? body.ownerId
          : DEMO_USER.id;
      const ts = nowIso();
      const item: LeadRecord = {
        id: makeId('lead'),
        ownerId,
        externalId: typeof body.externalId === 'string' && body.externalId.trim() ? body.externalId.trim() : undefined,
        name,
        company,
        phone,
        email,
        source,
        status,
        value,
        notes: typeof body.notes === 'string' ? body.notes.trim() : undefined,
        location: typeof body.location === 'string' ? body.location.trim() : '',
        role: typeof body.role === 'string' ? body.role.trim() : '',
        createdAt: ts,
        updatedAt: ts,
      };
      db.leads.unshift(item);
      saveDemoDb(db);
      return { item } as T;
    }
  }

  // Lead convert
  const leadConvertMatch = pathname.match(/^\/api\/leads\/([^/]+)\/convert$/);
  if (leadConvertMatch && method === 'POST') {
    const leadId = decodeURIComponent(leadConvertMatch[1]);
    const lead = db.leads.find((l) => l.id === leadId);
    if (!lead) throw new ApiError('Lead not found.', 404);

    const companyName = String(body.companyName || lead.company || '').trim();
    if (!companyName) throw new ApiError('Company name is required to convert.', 400);
    const industry = String(body.industry || 'General').trim() || 'General';
    const createDeal = Boolean(body.createDeal);
    const dealValueRaw = body.dealValue;
    const dealValue = dealValueRaw !== undefined && dealValueRaw !== null && dealValueRaw !== ''
      ? Number(dealValueRaw)
      : 0;
    if (createDeal && (!Number.isFinite(dealValue) || dealValue < 0)) {
      throw new ApiError('Deal value must be a non-negative INR number.', 400);
    }

    const ts = nowIso();
    const prevStatus = lead.status;
    let companyCreated = false;
    let contactCreated = false;
    let dealCreated = false;

    // 1. Reuse or create company by normalized name
    let company = db.companies.find((c) => normalizeText(c.name) === normalizeText(companyName));
    if (!company) {
      company = {
        id: makeId('cmp'),
        ownerId: lead.ownerId,
        name: companyName,
        industry,
        employees: 50,
        annualRevenue: Math.max(dealValue * 5, 10000000),
        tier: 'Growth',
        location: lead.location || 'India',
        website: '',
        createdAt: ts,
        updatedAt: ts,
      };
      db.companies.unshift(company);
      companyCreated = true;
    }

    // 2. Reuse or create contact by email or last 10 phone digits
    const leadEmailNorm = normalizeText(lead.email);
    const leadPhoneLast = lastTenDigits(lead.phone);
    let contact = db.contacts.find((c) => {
      if (leadEmailNorm && normalizeText(c.email) === leadEmailNorm) return true;
      if (leadPhoneLast && lastTenDigits(c.phone) === leadPhoneLast) return true;
      return false;
    });
    if (!contact) {
      contact = {
        id: makeId('cnt'),
        ownerId: lead.ownerId,
        name: lead.name,
        email: lead.email || `${makeId('contact')}@example.com`,
        phone: lead.phone,
        role: lead.role || 'Decision Maker',
        location: lead.location || 'India',
        companyId: company.id,
        companyName: company.name,
        source: lead.source,
        status: 'Qualified',
        createdAt: ts,
        updatedAt: ts,
      };
      db.contacts.unshift(contact);
      contactCreated = true;
    } else if (!contact.companyId) {
      contact.companyId = company.id;
      contact.companyName = company.name;
      contact.updatedAt = ts;
    }

    // 3. Optionally reuse or create deal
    let deal: DealRecord | null = null;
    if (createDeal) {
      const dealTitle = String(body.dealTitle || `${company.name} Opportunity`).trim();
      const dealStage = DEAL_STAGES.includes(body.dealStage as DealStage)
        ? (body.dealStage as DealStage)
        : 'Qualified';
      const closeDateRaw = String(body.closeDate || '').trim();
      const closeDate = DATE_ONLY_RE.test(closeDateRaw)
        ? closeDateRaw
        : getISTDayKeyLocal(new Date(Date.now() + 30 * 86400000));

      deal =
        db.deals.find(
          (d) =>
            d.companyId === company!.id &&
            normalizeText(d.title) === normalizeText(dealTitle)
        ) || null;
      if (!deal) {
        deal = {
          id: makeId('deal'),
          ownerId: lead.ownerId,
          title: dealTitle,
          companyId: company.id,
          companyName: company.name,
          contactId: contact.id,
          value: dealValue,
          stage: dealStage,
          closeDate,
          createdAt: ts,
          updatedAt: ts,
        };
        db.deals.unshift(deal);
        dealCreated = true;
      }
    }

    lead.status = 'Qualified';
    lead.companyId = company.id;
    lead.convertedAt = lead.convertedAt || ts;
    lead.convertedContactId = contact.id;
    lead.updatedAt = ts;

    const summary = [
      `Company: ${company.name} (${companyCreated ? 'created' : 'reused'})`,
      `Contact: ${contact.name} (${contactCreated ? 'created' : 'reused'})`,
      deal ? `Deal: ${deal.title} — ${formatInrPlain(deal.value)} (${dealCreated ? 'created' : 'reused'})` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    addActivity(db, {
      type: 'stage_change',
      title: `Lead converted (${prevStatus} → Qualified)`,
      body: summary,
      relatedType: 'lead',
      relatedId: lead.id,
      relatedLabel: lead.name,
      ownerId: DEMO_USER.id,
    });
    addActivity(db, {
      type: 'stage_change',
      title: contactCreated ? 'Contact created from lead' : 'Lead linked to existing contact',
      body: `Converted from lead ${lead.name} (${company.name}).`,
      relatedType: 'contact',
      relatedId: contact.id,
      relatedLabel: contact.name,
      ownerId: DEMO_USER.id,
    });
    if (deal && dealCreated) {
      addActivity(db, {
        type: 'stage_change',
        title: `Deal created (${deal.stage})`,
        body: `Created from lead conversion — ${formatInrPlain(deal.value)}.`,
        relatedType: 'deal',
        relatedId: deal.id,
        relatedLabel: deal.title,
        ownerId: DEMO_USER.id,
      });
    }

    saveDemoDb(db);
    return {
      company,
      contact,
      deal,
      lead,
      created: { company: companyCreated, contact: contactCreated, deal: dealCreated },
    } as T;
  }

  // Lead item
  const leadItemMatch = pathname.match(/^\/api\/leads\/([^/]+)$/);
  if (leadItemMatch) {
    const id = decodeURIComponent(leadItemMatch[1]);
    const idx = db.leads.findIndex((l) => l.id === id);
    if (idx === -1) throw new ApiError('Lead not found.', 404);
    const lead = db.leads[idx];

    if (method === 'GET') {
      const activities = sortByDateDesc(
        db.activities.filter((a) => a.relatedType === 'lead' && a.relatedId === id),
        'occurredAt'
      );
      return { lead, activities, ownerNames } as T;
    }

    if (method === 'PATCH') {
      const nextEmail = body.email !== undefined ? String(body.email).trim().toLowerCase() : lead.email;
      const nextPhone = body.phone !== undefined ? String(body.phone).trim() : lead.phone;
      if (!nextEmail && !nextPhone) {
        throw new ApiError('Lead must have an email address or phone number.', 400);
      }
      if (nextEmail && !EMAIL_RE.test(nextEmail)) {
        throw new ApiError('Enter a valid email address.', 400);
      }
      if (body.value !== undefined) {
        if (body.value === null || body.value === '') {
          lead.value = undefined;
        } else {
          const val = Number(body.value);
          if (!Number.isFinite(val) || val < 0) {
            throw new ApiError('Lead value must be a non-negative INR number.', 400);
          }
          lead.value = val;
        }
      }
      const prevStatus = lead.status;
      if (body.name !== undefined) lead.name = String(body.name).trim() || lead.name;
      if (body.company !== undefined) lead.company = String(body.company).trim() || lead.company;
      lead.email = nextEmail;
      lead.phone = nextPhone;
      if (body.role !== undefined) lead.role = String(body.role).trim();
      if (body.location !== undefined) lead.location = String(body.location).trim();
      if (body.externalId !== undefined) {
        lead.externalId = String(body.externalId).trim() || undefined;
      }
      if (body.notes !== undefined) lead.notes = String(body.notes).trim() || undefined;
      if (body.source !== undefined && LEAD_SOURCES.includes(body.source as LeadSource)) {
        lead.source = body.source as LeadSource;
      }
      if (body.status !== undefined && LEAD_STATUSES.includes(body.status as LeadStatus)) {
        lead.status = body.status as LeadStatus;
      }
      if (typeof body.ownerId === 'string' && db.users.some((u) => u.id === body.ownerId)) {
        lead.ownerId = body.ownerId;
      }
      lead.updatedAt = nowIso();

      if (lead.status !== prevStatus) {
        addActivity(db, {
          type: 'stage_change',
          title: `Lead status updated (${prevStatus} → ${lead.status})`,
          body: `Status changed for ${lead.name}.`,
          relatedType: 'lead',
          relatedId: lead.id,
          relatedLabel: lead.name,
        });
      }
      saveDemoDb(db);
      return { item: lead } as T;
    }

    if (method === 'DELETE') {
      db.leads.splice(idx, 1);
      saveDemoDb(db);
      return { ok: true } as T;
    }
  }

  // Companies collection
  if (pathname === '/api/companies') {
    if (method === 'GET') {
      return {
        items: sortByDateDesc(db.companies, 'updatedAt'),
        ownerNames,
      } as T;
    }
    if (method === 'POST') {
      const name = String(body.name || '').trim();
      if (!name) throw new ApiError('Company name is required.', 400);
      const employees = Number(body.employees || 0);
      const annualRevenue = Number(body.annualRevenue || 0);
      if (!Number.isFinite(employees) || employees < 0) {
        throw new ApiError('Employees must be a non-negative number.', 400);
      }
      if (!Number.isFinite(annualRevenue) || annualRevenue < 0) {
        throw new ApiError('Annual revenue must be a non-negative INR number.', 400);
      }
      const tier = COMPANY_TIERS.includes(body.tier as CompanyRecord['tier'])
        ? (body.tier as CompanyRecord['tier'])
        : 'Growth';
      const website = validateSafeUrl(String(body.website || ''));
      const ownerId =
        typeof body.ownerId === 'string' && db.users.some((u) => u.id === body.ownerId)
          ? body.ownerId
          : DEMO_USER.id;
      const ts = nowIso();
      const item: CompanyRecord = {
        id: makeId('cmp'),
        ownerId,
        name,
        industry: String(body.industry || 'General').trim() || 'General',
        employees,
        annualRevenue,
        tier,
        location: String(body.location || '').trim(),
        website,
        createdAt: ts,
        updatedAt: ts,
      };
      db.companies.unshift(item);
      saveDemoDb(db);
      return { item } as T;
    }
  }

  // Company item
  const companyItemMatch = pathname.match(/^\/api\/companies\/([^/]+)$/);
  if (companyItemMatch) {
    const id = decodeURIComponent(companyItemMatch[1]);
    const idx = db.companies.findIndex((c) => c.id === id);
    if (idx === -1) throw new ApiError('Company not found.', 404);
    const company = db.companies[idx];

    if (method === 'GET') {
      const contacts = db.contacts.filter((c) => c.companyId === id);
      const deals = db.deals.filter((d) => d.companyId === id);
      const activities = sortByDateDesc(
        db.activities.filter((a) => a.relatedType === 'company' && a.relatedId === id),
        'occurredAt'
      );
      return { company, contacts, deals, activities, ownerNames } as T;
    }

    if (method === 'PATCH') {
      if (body.name !== undefined) company.name = String(body.name).trim() || company.name;
      if (body.industry !== undefined) company.industry = String(body.industry).trim();
      if (body.location !== undefined) company.location = String(body.location).trim();
      if (body.employees !== undefined) {
        const emp = Number(body.employees || 0);
        if (!Number.isFinite(emp) || emp < 0) {
          throw new ApiError('Employees must be a non-negative number.', 400);
        }
        company.employees = emp;
      }
      if (body.annualRevenue !== undefined) {
        const rev = Number(body.annualRevenue || 0);
        if (!Number.isFinite(rev) || rev < 0) {
          throw new ApiError('Annual revenue must be a non-negative INR number.', 400);
        }
        company.annualRevenue = rev;
      }
      if (body.tier !== undefined && COMPANY_TIERS.includes(body.tier as CompanyRecord['tier'])) {
        company.tier = body.tier as CompanyRecord['tier'];
      }
      if (body.website !== undefined) {
        company.website = validateSafeUrl(String(body.website || ''));
      }
      if (typeof body.ownerId === 'string' && db.users.some((u) => u.id === body.ownerId)) {
        company.ownerId = body.ownerId;
      }
      company.updatedAt = nowIso();
      saveDemoDb(db);
      return { item: company } as T;
    }

    if (method === 'DELETE') {
      db.companies.splice(idx, 1);
      saveDemoDb(db);
      return { ok: true } as T;
    }
  }

  // Contacts collection
  if (pathname === '/api/contacts') {
    if (method === 'GET') {
      return {
        items: sortByDateDesc(db.contacts, 'updatedAt'),
        ownerNames,
      } as T;
    }
    if (method === 'POST') {
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      if (!name) throw new ApiError('Contact name is required.', 400);
      if (!EMAIL_RE.test(email)) throw new ApiError('Enter a valid email address.', 400);
      const companyId = typeof body.companyId === 'string' ? body.companyId : '';
      const matchedCompany = companyId ? db.companies.find((c) => c.id === companyId) : undefined;
      const companyName = String(body.companyName || matchedCompany?.name || '').trim();
      const ownerId =
        typeof body.ownerId === 'string' && db.users.some((u) => u.id === body.ownerId)
          ? body.ownerId
          : DEMO_USER.id;
      const ts = nowIso();
      const item: ContactRecord = {
        id: makeId('cnt'),
        ownerId,
        name,
        email,
        phone: String(body.phone || '').trim(),
        role: String(body.role || '').trim(),
        location: String(body.location || '').trim(),
        companyId: matchedCompany?.id || companyId,
        companyName,
        source: LEAD_SOURCES.includes(body.source as LeadSource)
          ? (body.source as LeadSource)
          : 'Inbound Web',
        status: LEAD_STATUSES.includes(body.status as LeadStatus)
          ? (body.status as LeadStatus)
          : 'New',
        createdAt: ts,
        updatedAt: ts,
      };
      db.contacts.unshift(item);
      saveDemoDb(db);
      return { item } as T;
    }
  }

  // Contact item
  const contactItemMatch = pathname.match(/^\/api\/contacts\/([^/]+)$/);
  if (contactItemMatch) {
    const id = decodeURIComponent(contactItemMatch[1]);
    const idx = db.contacts.findIndex((c) => c.id === id);
    if (idx === -1) throw new ApiError('Contact not found.', 404);
    const contact = db.contacts[idx];

    if (method === 'GET') {
      const company = contact.companyId
        ? db.companies.find((c) => c.id === contact.companyId) || null
        : null;
      const deals = db.deals.filter(
        (d) => d.contactId === id || (contact.companyId && d.companyId === contact.companyId)
      );
      const activities = sortByDateDesc(
        db.activities.filter((a) => a.relatedType === 'contact' && a.relatedId === id),
        'occurredAt'
      );
      const tasks = db.tasks.filter((t) => t.relatedType === 'contact' && t.relatedId === id);
      return { contact, company, deals, activities, tasks, ownerNames } as T;
    }

    if (method === 'PATCH') {
      if (body.email !== undefined) {
        const nextEmail = String(body.email).trim().toLowerCase();
        if (!EMAIL_RE.test(nextEmail)) throw new ApiError('Enter a valid email address.', 400);
        contact.email = nextEmail;
      }
      if (body.name !== undefined) contact.name = String(body.name).trim() || contact.name;
      if (body.phone !== undefined) contact.phone = String(body.phone).trim();
      if (body.role !== undefined) contact.role = String(body.role).trim();
      if (body.location !== undefined) contact.location = String(body.location).trim();
      if (body.companyId !== undefined) {
        const coId = String(body.companyId || '');
        const co = db.companies.find((c) => c.id === coId);
        contact.companyId = coId;
        if (co) contact.companyName = co.name;
      }
      if (body.companyName !== undefined) {
        contact.companyName = String(body.companyName).trim();
      }
      if (body.source !== undefined && LEAD_SOURCES.includes(body.source as LeadSource)) {
        contact.source = body.source as LeadSource;
      }
      if (body.status !== undefined && LEAD_STATUSES.includes(body.status as LeadStatus)) {
        contact.status = body.status as LeadStatus;
      }
      if (typeof body.ownerId === 'string' && db.users.some((u) => u.id === body.ownerId)) {
        contact.ownerId = body.ownerId;
      }
      contact.updatedAt = nowIso();
      saveDemoDb(db);
      return { item: contact } as T;
    }

    if (method === 'DELETE') {
      db.contacts.splice(idx, 1);
      saveDemoDb(db);
      return { ok: true } as T;
    }
  }

  // Deals collection
  if (pathname === '/api/deals') {
    if (method === 'GET') {
      return {
        items: sortByDateDesc(db.deals, 'updatedAt'),
        ownerNames,
      } as T;
    }
    if (method === 'POST') {
      const title = String(body.title || '').trim();
      if (!title) throw new ApiError('Deal title is required.', 400);
      const value = Number(body.value || 0);
      if (!Number.isFinite(value) || value < 0) {
        throw new ApiError('Deal value must be a non-negative INR number.', 400);
      }
      const companyId = String(body.companyId || '').trim();
      const matchedCompany = companyId ? db.companies.find((c) => c.id === companyId) : undefined;
      const companyName = String(body.companyName || matchedCompany?.name || '').trim();
      const stage = DEAL_STAGES.includes(body.stage as DealStage)
        ? (body.stage as DealStage)
        : 'New';
      const closeDateRaw = String(body.closeDate || '').trim();
      const closeDate = DATE_ONLY_RE.test(closeDateRaw)
        ? closeDateRaw
        : getISTDayKeyLocal(new Date(Date.now() + 30 * 86400000));
      const ownerId =
        typeof body.ownerId === 'string' && db.users.some((u) => u.id === body.ownerId)
          ? body.ownerId
          : DEMO_USER.id;
      const ts = nowIso();
      const item: DealRecord = {
        id: makeId('deal'),
        ownerId,
        title,
        companyId: matchedCompany?.id || companyId,
        companyName,
        contactId: typeof body.contactId === 'string' && body.contactId ? body.contactId : undefined,
        value,
        stage,
        closeDate,
        createdAt: ts,
        updatedAt: ts,
      };
      db.deals.unshift(item);
      saveDemoDb(db);
      return { item } as T;
    }
  }

  // Deal item
  const dealItemMatch = pathname.match(/^\/api\/deals\/([^/]+)$/);
  if (dealItemMatch) {
    const id = decodeURIComponent(dealItemMatch[1]);
    const idx = db.deals.findIndex((d) => d.id === id);
    if (idx === -1) throw new ApiError('Deal not found.', 404);
    const deal = db.deals[idx];

    if (method === 'GET') {
      const contact = deal.contactId
        ? db.contacts.find((c) => c.id === deal.contactId) || null
        : null;
      const activities = sortByDateDesc(
        db.activities.filter((a) => a.relatedType === 'deal' && a.relatedId === id),
        'occurredAt'
      );
      return { deal, contact, activities, ownerNames } as T;
    }

    if (method === 'PATCH') {
      const prevStage = deal.stage;
      if (body.title !== undefined) deal.title = String(body.title).trim() || deal.title;
      if (body.value !== undefined) {
        const val = Number(body.value);
        if (!Number.isFinite(val) || val < 0) {
          throw new ApiError('Deal value must be a non-negative INR number.', 400);
        }
        deal.value = val;
      }
      if (body.stage !== undefined && DEAL_STAGES.includes(body.stage as DealStage)) {
        deal.stage = body.stage as DealStage;
      }
      if (body.closeDate !== undefined) {
        const cd = String(body.closeDate).trim();
        if (DATE_ONLY_RE.test(cd)) deal.closeDate = cd;
      }
      if (body.companyId !== undefined) {
        const coId = String(body.companyId || '');
        const co = db.companies.find((c) => c.id === coId);
        deal.companyId = coId;
        if (co) deal.companyName = co.name;
      }
      if (body.companyName !== undefined) {
        deal.companyName = String(body.companyName).trim();
      }
      if (typeof body.ownerId === 'string' && db.users.some((u) => u.id === body.ownerId)) {
        deal.ownerId = body.ownerId;
      }
      deal.updatedAt = nowIso();

      if (deal.stage !== prevStage) {
        addActivity(db, {
          type: 'stage_change',
          title: `Deal stage moved (${prevStage} → ${deal.stage})`,
          body: `${deal.title} — ${formatInrPlain(deal.value)}`,
          relatedType: 'deal',
          relatedId: deal.id,
          relatedLabel: deal.title,
        });
      }
      saveDemoDb(db);
      return { item: deal } as T;
    }

    if (method === 'DELETE') {
      db.deals.splice(idx, 1);
      saveDemoDb(db);
      return { ok: true } as T;
    }
  }

  // Tasks collection
  if (pathname === '/api/tasks') {
    if (method === 'GET') {
      return {
        items: [...db.tasks].sort(
          (a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime()
        ),
        ownerNames,
      } as T;
    }
    if (method === 'POST') {
      const title = String(body.title || '').trim();
      if (!title) throw new ApiError('Task title is required.', 400);
      const dueRaw = String(body.dueAt || '').trim();
      const dueAt = dueRaw
        ? new Date(dueRaw).toISOString()
        : new Date(Date.now() + 86400000).toISOString();
      const status: TaskStatus = body.status === 'completed' ? 'completed' : 'open';
      const ownerId =
        typeof body.ownerId === 'string' && db.users.some((u) => u.id === body.ownerId)
          ? body.ownerId
          : DEMO_USER.id;
      const relatedType =
        body.relatedType === 'lead' ||
        body.relatedType === 'contact' ||
        body.relatedType === 'deal' ||
        body.relatedType === 'company'
          ? body.relatedType
          : undefined;
      const ts = nowIso();
      const item: TaskRecord = {
        id: makeId('tsk'),
        ownerId,
        title,
        dueAt: Number.isNaN(new Date(dueAt).getTime()) ? ts : dueAt,
        status,
        relatedType,
        relatedId: typeof body.relatedId === 'string' && body.relatedId ? body.relatedId : undefined,
        relatedLabel: typeof body.relatedLabel === 'string' && body.relatedLabel ? body.relatedLabel : undefined,
        createdAt: ts,
        updatedAt: ts,
      };
      db.tasks.unshift(item);
      saveDemoDb(db);
      return { item } as T;
    }
  }

  // Task item
  const taskItemMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskItemMatch) {
    const id = decodeURIComponent(taskItemMatch[1]);
    const idx = db.tasks.findIndex((t) => t.id === id);
    if (idx === -1) throw new ApiError('Task not found.', 404);
    const task = db.tasks[idx];

    if (method === 'PATCH') {
      if (body.title !== undefined) task.title = String(body.title).trim() || task.title;
      if (body.status === 'open' || body.status === 'completed') {
        task.status = body.status;
      }
      if (body.dueAt !== undefined && String(body.dueAt).trim()) {
        const parsed = new Date(String(body.dueAt));
        if (!Number.isNaN(parsed.getTime())) task.dueAt = parsed.toISOString();
      }
      if (body.relatedLabel !== undefined) {
        task.relatedLabel = String(body.relatedLabel).trim() || undefined;
      }
      if (typeof body.ownerId === 'string' && db.users.some((u) => u.id === body.ownerId)) {
        task.ownerId = body.ownerId;
      }
      task.updatedAt = nowIso();
      saveDemoDb(db);
      return { item: task } as T;
    }

    if (method === 'DELETE') {
      db.tasks.splice(idx, 1);
      saveDemoDb(db);
      return { ok: true } as T;
    }
  }

  // Activities
  if (pathname === '/api/activities') {
    if (method === 'GET') {
      return {
        items: sortByDateDesc(db.activities, 'occurredAt'),
        ownerNames,
      } as T;
    }
    if (method === 'POST') {
      const title = String(body.title || '').trim();
      const relatedId = String(body.relatedId || '').trim();
      const relatedType = body.relatedType;
      if (!title || !relatedId) {
        throw new ApiError('Activity summary and related record are required.', 400);
      }
      if (
        relatedType !== 'lead' &&
        relatedType !== 'contact' &&
        relatedType !== 'deal' &&
        relatedType !== 'company'
      ) {
        throw new ApiError('Invalid related record type.', 400);
      }
      const type = VALID_ACTIVITY_TYPES.includes(body.type as ActivityType)
        ? (body.type as ActivityType)
        : 'note';
      const item = addActivity(db, {
        type,
        title,
        body: String(body.body || '').trim(),
        relatedType,
        relatedId,
        relatedLabel: typeof body.relatedLabel === 'string' ? body.relatedLabel : undefined,
      });
      saveDemoDb(db);
      return { item } as T;
    }
  }

  throw new ApiError(`Unsupported demo endpoint: ${method} ${pathname}`, 404);
}

export async function downloadAuthenticatedFile(
  path: string,
  fallbackFilename: string
): Promise<void> {
  const [pathname, queryStr = ''] = path.split('?');
  const params = new URLSearchParams(queryStr);
  const db = loadDemoDb();
  const ownerNames = buildOwnerNames(db);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Meridian CRM Demo';
  wb.created = new Date();

  const today = getISTDayKeyLocal(new Date());

  if (pathname === '/api/export/leads.xlsx') {
    const rows = filterAndSortLeads(db, params);
    const convertedIds = getConvertedLeadIds(db.activities);
    buildLeadsSheet(wb, rows, ownerNames, convertedIds);
    await downloadWorkbookInBrowser(wb, fallbackFilename || `meridian-leads-${today}.xlsx`);
    return;
  }

  if (pathname === '/api/export/contacts.xlsx') {
    const rows = filterAndSortContacts(db, params);
    buildContactsSheet(wb, rows, ownerNames);
    await downloadWorkbookInBrowser(wb, fallbackFilename || `meridian-contacts-${today}.xlsx`);
    return;
  }

  if (pathname === '/api/export/deals.xlsx') {
    const rows = filterAndSortDeals(db, params);
    buildDealsSheet(wb, rows, ownerNames);
    await downloadWorkbookInBrowser(wb, fallbackFilename || `meridian-deals-${today}.xlsx`);
    return;
  }

  if (pathname === '/api/export/tasks.xlsx') {
    const rows = filterAndSortTasks(db, params);
    buildTasksSheet(wb, rows, ownerNames);
    await downloadWorkbookInBrowser(wb, fallbackFilename || `meridian-tasks-${today}.xlsx`);
    return;
  }

  if (pathname === '/api/export/full-report.xlsx') {
    const range = parseDateRange(params.get('range'), params.get('from'), params.get('to'));
    const leads = db.leads.filter((l) => isDateInRange(l.createdAt, range));
    const deals = db.deals.filter((d) => isDateInRange(d.closeDate || d.createdAt, range));
    const activities = db.activities.filter((a) => isDateInRange(a.occurredAt, range));
    const convertedIds = getConvertedLeadIds(db.activities);

    buildSummarySheet(wb, {
      user: DEMO_USER,
      range,
      leads,
      contacts: db.contacts,
      companies: db.companies,
      deals,
      tasks: db.tasks,
      activities,
      convertedIds,
    });
    buildLeadsSheet(wb, leads, ownerNames, convertedIds);
    buildContactsSheet(wb, db.contacts, ownerNames);
    buildCompaniesSheet(wb, db.companies, ownerNames);
    buildDealsSheet(wb, deals, ownerNames);
    buildTasksSheet(wb, db.tasks, ownerNames);
    buildActivitiesSheet(wb, activities, ownerNames);

    await downloadWorkbookInBrowser(
      wb,
      fallbackFilename || `meridian-crm-report-${range.key}-${today}.xlsx`
    );
    return;
  }

  throw new ApiError('Unknown export endpoint.', 404);
}
