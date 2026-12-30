import type { Config, Context } from '@netlify/functions';
import crypto from 'crypto';
import ExcelJS from 'exceljs';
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
} from '../../src/types/crm.js';
import { handleIntegrationRoute } from '../../server/integrations.js';
import {
  createSessionToken,
  isAdminPasscodeConfigured,
  requireSession,
  verifyAdminPasscode,
  verifyLeadsApiKey,
} from './lib/auth.js';
import {
  getLeadsApiKeyInfo,
  getSessionSecretInfo,
  maskSecret,
  regenerateLeadsApiKey,
} from './lib/secrets.js';
import {
  buildActivitiesSheet,
  buildCompaniesSheet,
  buildContactsSheet,
  buildDealsSheet,
  buildLeadsSheet,
  buildSummarySheet,
  buildTasksSheet,
  DATE_ONLY_RE,
  formatISTMonthLabel,
  getConvertedLeadIds,
  getISTDayKey,
  getISTMonthKey,
  getMonthsForRange,
  isDateInRange,
  parseDateRange,
  workbookToResponse,
} from './lib/excel.js';
import { extractBatch, ingestContacts, ingestLeads, normalizePhoneDigits } from './lib/ingest.js';
import {
  ADMIN_USER,
  appendApiLog,
  buildOwnerNames,
  deleteRecord,
  getAllActivities,
  getAllCompanies,
  getAllContacts,
  getAllDeals,
  getAllLeads,
  getAllLogs,
  getAllTasks,
  getRecord,
  PREFIXES,
  putRecord,
} from './lib/store.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_ACTIVITY_TYPES: ActivityType[] = ['call', 'email', 'meeting', 'note', 'stage_change'];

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

function nowIso(): string {
  return new Date().toISOString();
}

export function resolveNetlifyRuntime(): 'netlify' | 'netlify-preview' {
  return process.env.NETLIFY === 'true' && process.env.NETLIFY_DEV !== 'true'
    ? 'netlify'
    : 'netlify-preview';
}

function formatInrPlain(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(amount) ? amount : 0);
}

function normText(v: string | undefined | null): string {
  return (v || '').trim().toLowerCase();
}

function safeUrl(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: '' };
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Website URL must use http:// or https://.' };
    }
    return { ok: true, value: withScheme };
  } catch {
    return { ok: false, error: 'Enter a valid website URL.' };
  }
}

async function readJsonBody(req: Request): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const text = await req.text();
  if (!text.trim()) return { ok: true, data: {} };
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, error: 'Invalid JSON body.' };
  }
}

async function addActivity(params: {
  type: ActivityType;
  title: string;
  body: string;
  relatedType: 'lead' | 'contact' | 'deal' | 'company';
  relatedId: string;
  relatedLabel?: string;
}): Promise<ActivityRecord> {
  const ts = nowIso();
  const act: ActivityRecord = {
    id: makeId('act'),
    ownerId: ADMIN_USER.id,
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
  await putRecord(PREFIXES.activities, act.id, act);
  return act;
}

function sortByDateDesc<T extends { occurredAt?: string; updatedAt?: string }>(
  items: T[],
  key: 'occurredAt' | 'updatedAt'
): T[] {
  return [...items].sort((a, b) => new Date(b[key] || 0).getTime() - new Date(a[key] || 0).getTime());
}

function filterAndSortLeads(leads: LeadRecord[], params: URLSearchParams): LeadRecord[] {
  const q = normText(params.get('q'));
  const status = params.get('status') || 'all';
  const source = params.get('source') || 'all';
  const ownerId = params.get('ownerId') || 'all';
  const sortKey = params.get('sortKey') || 'updatedAt';
  const sortDir = params.get('sortDir') === 'asc' ? 1 : -1;

  return leads
    .filter((l) => {
      if (status !== 'all' && l.status !== status) return false;
      if (source !== 'all' && l.source !== source) return false;
      if (ownerId !== 'all' && l.ownerId !== ownerId) return false;
      if (q) {
        const hay = `${l.name} ${l.company} ${l.email} ${l.phone} ${l.source} ${l.sourceLabel || ''} ${l.status} ${l.location || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortKey === 'name') return (a.name || '').localeCompare(b.name || '') * sortDir;
      if (sortKey === 'company') return (a.company || '').localeCompare(b.company || '') * sortDir;
      if (sortKey === 'status') return (a.status || '').localeCompare(b.status || '') * sortDir;
      if (sortKey === 'source') return (a.source || '').localeCompare(b.source || '') * sortDir;
      if (sortKey === 'value') return ((a.value || 0) - (b.value || 0)) * sortDir;
      if (sortKey === 'createdAt') {
        return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * sortDir;
      }
      return (new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()) * sortDir;
    });
}

function filterAndSortContacts(contacts: ContactRecord[], params: URLSearchParams): ContactRecord[] {
  const q = normText(params.get('q'));
  const status = params.get('status') || 'all';
  const source = params.get('source') || 'all';
  const ownerId = params.get('ownerId') || 'all';
  const sortKey = params.get('sortKey') || 'updatedAt';
  const sortDir = params.get('sortDir') === 'asc' ? 1 : -1;

  return contacts
    .filter((c) => {
      if (status !== 'all' && c.status !== status) return false;
      if (source !== 'all' && c.source !== source) return false;
      if (ownerId !== 'all' && c.ownerId !== ownerId) return false;
      if (q) {
        const hay = `${c.name} ${c.email} ${c.phone} ${c.companyName} ${c.role} ${c.location}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortKey === 'name') return (a.name || '').localeCompare(b.name || '') * sortDir;
      if (sortKey === 'company' || sortKey === 'companyName') {
        return (a.companyName || '').localeCompare(b.companyName || '') * sortDir;
      }
      if (sortKey === 'status') return (a.status || '').localeCompare(b.status || '') * sortDir;
      if (sortKey === 'source') return (a.source || '').localeCompare(b.source || '') * sortDir;
      if (sortKey === 'createdAt') {
        return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * sortDir;
      }
      return (new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()) * sortDir;
    });
}

function filterAndSortDeals(deals: DealRecord[], params: URLSearchParams): DealRecord[] {
  const q = normText(params.get('q'));
  const stage = params.get('stage') || 'all';
  const ownerId = params.get('ownerId') || 'all';
  const sortBy = params.get('sortBy') || 'updatedAt';

  return deals
    .filter((d) => {
      if (stage !== 'all' && d.stage !== stage) return false;
      if (ownerId !== 'all' && d.ownerId !== ownerId) return false;
      if (q) {
        const hay = `${d.title} ${d.companyName} ${d.stage}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'value-desc') return b.value - a.value;
      if (sortBy === 'value-asc') return a.value - b.value;
      if (sortBy === 'closeDate') return (a.closeDate || '').localeCompare(b.closeDate || '');
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
}

function filterAndSortTasks(tasks: TaskRecord[], params: URLSearchParams): TaskRecord[] {
  const q = normText(params.get('q'));
  const tab = params.get('tab') || 'all';
  const ownerId = params.get('ownerId') || 'all';
  const sortBy = params.get('sortBy') || 'dueAt-asc';
  const todayIST = getISTDayKey(new Date());

  return tasks
    .filter((t) => {
      if (ownerId !== 'all' && t.ownerId !== ownerId) return false;
      if (tab === 'open' && t.status !== 'open') return false;
      if (tab === 'completed' && t.status !== 'completed') return false;
      if (tab === 'today') {
        if (t.status !== 'open' || getISTDayKey(t.dueAt) !== todayIST) return false;
      }
      if (tab === 'overdue') {
        const dueDay = getISTDayKey(t.dueAt);
        if (t.status !== 'open' || !dueDay || dueDay >= todayIST) return false;
      }
      if (q) {
        const hay = `${t.title} ${t.relatedLabel || ''} ${t.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const ta = new Date(a.dueAt).getTime();
      const tb = new Date(b.dueAt).getTime();
      if (sortBy === 'dueAt-desc') return tb - ta;
      if (sortBy === 'updatedAt') {
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      }
      return ta - tb;
    });
}

function buildDashboardData(params: {
  allLeads: LeadRecord[];
  allContacts: ContactRecord[];
  allCompanies: CompanyRecord[];
  allDeals: DealRecord[];
  allTasks: TaskRecord[];
  allActivities: ActivityRecord[];
  query: URLSearchParams;
}): DashboardData {
  const range = parseDateRange(
    params.query.get('range'),
    params.query.get('from'),
    params.query.get('to')
  );
  const leads = params.allLeads.filter((l) => isDateInRange(l.createdAt, range));
  const deals = params.allDeals.filter((d) => isDateInRange(d.closeDate || d.createdAt, range));
  const convertedIds = getConvertedLeadIds(params.allActivities);

  const convertedLeads = leads.filter(
    (l) => Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedIds.has(l.id)
  ).length;
  const openDeals = deals.filter((d) => d.stage !== 'Won' && d.stage !== 'Lost');
  const wonDeals = deals.filter((d) => d.stage === 'Won');
  const lostDeals = deals.filter((d) => d.stage === 'Lost');

  const pipelineValue = openDeals.reduce((sum, d) => sum + (d.value || 0), 0);
  const wonRevenue = wonDeals.reduce((sum, d) => sum + (d.value || 0), 0);
  const conversionRate =
    leads.length > 0 ? Math.round((convertedLeads / leads.length) * 1000) / 10 : 0;
  const closedCount = wonDeals.length + lostDeals.length;
  const winRate = closedCount > 0 ? Math.round((wonDeals.length / closedCount) * 1000) / 10 : 0;

  const months = getMonthsForRange(range);
  const monthBuckets = new Map<string, number>();
  months.forEach((m) => monthBuckets.set(m, 0));
  for (const d of wonDeals) {
    const key = getISTMonthKey(d.closeDate || d.updatedAt || d.createdAt);
    if (monthBuckets.has(key)) {
      monthBuckets.set(key, (monthBuckets.get(key) || 0) + (d.value || 0));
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
    const src = LEAD_SOURCES.includes(l.source) ? l.source : 'Inbound Web';
    sourceCounts.set(src, (sourceCounts.get(src) || 0) + 1);
  }
  const leadsBySource = LEAD_SOURCES.map((source) => {
    const count = sourceCounts.get(source) || 0;
    return {
      source,
      count,
      percent: leads.length > 0 ? Math.round((count / leads.length) * 100) : 0,
    };
  });

  const todayIST = getISTDayKey(new Date());
  const tasksDueToday = params.allTasks
    .filter((t) => getISTDayKey(t.dueAt) === todayIST)
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());

  const openTasks = params.allTasks.filter((t) => t.status === 'open').length;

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
      totalContacts: params.allContacts.length,
      totalCompanies: params.allCompanies.length,
    },
    monthlyRevenue,
    funnel,
    leadsBySource,
    tasksDueToday,
    ownerNames: buildOwnerNames(),
  };
}

function buildReportData(
  leads: LeadRecord[],
  deals: DealRecord[],
  activities: ActivityRecord[],
  query: URLSearchParams
): ReportResponse {
  const type = query.get('type') || 'revenue-by-owner';
  const range = parseDateRange(query.get('range'), query.get('from'), query.get('to'));

  if (type === 'pipeline-velocity') {
    const scoped = deals.filter((d) => isDateInRange(d.closeDate || d.createdAt, range));
    const total = scoped.length || 1;
    return {
      headers: ['Deal Stage', 'Deal Count', 'Stage Value (INR)', 'Avg Deal Value', 'Share of Pipeline'],
      rows: DEAL_STAGES.map((stage) => {
        const list = scoped.filter((d) => d.stage === stage);
        const val = list.reduce((s, d) => s + (d.value || 0), 0);
        const avg = list.length > 0 ? Math.round(val / list.length) : 0;
        const share = Math.round((list.length / total) * 100);
        return {
          cells: [stage, String(list.length), formatInrPlain(val), formatInrPlain(avg), `${share}%`],
          highlightIndex: 2,
        };
      }),
    };
  }

  if (type === 'lead-source') {
    const scoped = leads.filter((l) => isDateInRange(l.createdAt, range));
    const convertedIds = getConvertedLeadIds(activities);
    return {
      headers: ['Lead Source', 'Total Leads', 'Qualified', 'Converted', 'Conversion Rate'],
      rows: LEAD_SOURCES.map((source) => {
        const list = scoped.filter((l) => l.source === source);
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

  const scoped = deals.filter((d) => isDateInRange(d.closeDate || d.createdAt, range));
  const won = scoped.filter((d) => d.stage === 'Won');
  const lost = scoped.filter((d) => d.stage === 'Lost');
  const open = scoped.filter((d) => d.stage !== 'Won' && d.stage !== 'Lost');
  const wonVal = won.reduce((s, d) => s + (d.value || 0), 0);
  const openVal = open.reduce((s, d) => s + (d.value || 0), 0);
  const closed = won.length + lost.length;
  const wr = closed > 0 ? Math.round((won.length / closed) * 1000) / 10 : 0;

  return {
    headers: ['Owner', 'Role', 'Won Deals', 'Won Revenue (INR)', 'Open Pipeline (INR)', 'Win Rate'],
    rows: [
      {
        cells: [
          ADMIN_USER.name,
          ADMIN_USER.role,
          String(won.length),
          formatInrPlain(wonVal),
          formatInrPlain(openVal),
          `${wr}%`,
        ],
        highlightIndex: 3,
      },
    ],
  };
}

export async function handleApiRequest(req: Request): Promise<Response> {
  const startMs = Date.now();
  const url = new URL(req.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();
  const params = url.searchParams;

  // Handle CORS preflight cleanly for API ingestion callers
  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Allow': 'GET, POST, PATCH, DELETE, OPTIONS',
      },
    });
  }

  // ---- PUBLIC AUTH STATUS ----
  if (pathname === '/api/auth/status' && method === 'GET') {
    return json({
      configured: isAdminPasscodeConfigured(),
      apiKeyConfigured: true,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    });
  }

  // ---- PUBLIC LOGIN ----
  if (pathname === '/api/auth/login' && method === 'POST') {
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    const body = (parsed.data || {}) as Record<string, unknown>;
    const passcode = String(body.password ?? body.passcode ?? '');
    const check = verifyAdminPasscode(passcode);
    if (!check.ok) {
      return json({ error: check.error }, check.status);
    }
    const session = await createSessionToken(ADMIN_USER);
    return json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: ADMIN_USER,
    });
  }

  // ---- PUBLIC LOGOUT ----
  if (pathname === '/api/auth/logout' && method === 'POST') {
    return json({ ok: true });
  }

  // ---- API KEY PROTECTED INGESTION: POST /api/v1/leads ----
  if (pathname === '/api/v1/leads' && method === 'POST') {
    const keyCheck = await verifyLeadsApiKey(req);
    if (!keyCheck.ok) {
      await appendApiLog({
        method,
        endpoint: pathname,
        status: keyCheck.status,
        latencyMs: Date.now() - startMs,
        actor: 'x-api-key',
        channel: 'v1-api',
        errorSummary: keyCheck.error,
      });
      return json({ error: keyCheck.error }, keyCheck.status);
    }

    const parsed = await readJsonBody(req);
    if (!parsed.ok) {
      await appendApiLog({
        method,
        endpoint: pathname,
        status: 400,
        latencyMs: Date.now() - startMs,
        actor: 'x-api-key',
        channel: 'v1-api',
        errorSummary: parsed.error,
      });
      return json({ error: parsed.error }, 400);
    }

    const batch = extractBatch(parsed.data);
    if (!batch.items) {
      await appendApiLog({
        method,
        endpoint: pathname,
        status: batch.status || 400,
        latencyMs: Date.now() - startMs,
        actor: 'x-api-key',
        channel: 'v1-api',
        errorSummary: batch.error,
      });
      return json({ error: batch.error }, batch.status || 400);
    }

    const result = await ingestLeads(batch.items);
    await appendApiLog({
      method,
      endpoint: pathname,
      status: 200,
      latencyMs: Date.now() - startMs,
      actor: 'x-api-key',
      channel: 'v1-api',
      totalCount: result.summary.total,
      createdCount: result.createdCount,
      updatedCount: result.updatedCount,
      rejectedCount: result.rejectedCount,
    });
    return json(result, 200);
  }

  // ---- API KEY PROTECTED INGESTION: POST /api/v1/contacts ----
  if (pathname === '/api/v1/contacts' && method === 'POST') {
    const keyCheck = await verifyLeadsApiKey(req);
    if (!keyCheck.ok) {
      await appendApiLog({
        method,
        endpoint: pathname,
        status: keyCheck.status,
        latencyMs: Date.now() - startMs,
        actor: 'x-api-key',
        channel: 'v1-api',
        errorSummary: keyCheck.error,
      });
      return json({ error: keyCheck.error }, keyCheck.status);
    }

    const parsed = await readJsonBody(req);
    if (!parsed.ok) {
      await appendApiLog({
        method,
        endpoint: pathname,
        status: 400,
        latencyMs: Date.now() - startMs,
        actor: 'x-api-key',
        channel: 'v1-api',
        errorSummary: parsed.error,
      });
      return json({ error: parsed.error }, 400);
    }

    const batch = extractBatch(parsed.data);
    if (!batch.items) {
      await appendApiLog({
        method,
        endpoint: pathname,
        status: batch.status || 400,
        latencyMs: Date.now() - startMs,
        actor: 'x-api-key',
        channel: 'v1-api',
        errorSummary: batch.error,
      });
      return json({ error: batch.error }, batch.status || 400);
    }

    const result = await ingestContacts(batch.items);
    await appendApiLog({
      method,
      endpoint: pathname,
      status: 200,
      latencyMs: Date.now() - startMs,
      actor: 'x-api-key',
      channel: 'v1-api',
      totalCount: result.summary.total,
      createdCount: result.createdCount,
      updatedCount: result.updatedCount,
      rejectedCount: result.rejectedCount,
    });
    return json(result, 200);
  }

  // ---- INTEGRATION PUBLIC / API-KEY / WEBHOOK ROUTES ----
  const runtimeLabel = resolveNetlifyRuntime();
  if (pathname === '/api/v1/enquiries' || pathname.startsWith('/api/webhooks/')) {
    const legacyKey = pathname === '/api/v1/enquiries'
      ? (await getLeadsApiKeyInfo()).value
      : undefined;
    const intRes = await handleIntegrationRoute(req, {
      runtime: runtimeLabel,
      sessionUser: null,
      legacyApiKeyConfigured: Boolean(legacyKey),
      legacyApiKeyValue: legacyKey,
    });
    if (intRes) return intRes;
  }

  // ---- SESSION AUTH GATE FOR ALL OTHER /api/* ROUTES ----
  const auth = await requireSession(req);
  if (!auth.user) {
    return json({ error: auth.error || 'Unauthorized' }, 401);
  }
  const ownerNames = buildOwnerNames();

  // ---- AUTHENTICATED INTEGRATION ROUTES (/api/integrations/*) ----
  if (pathname.startsWith('/api/integrations/')) {
    const legacyInfo = await getLeadsApiKeyInfo().catch(() => null);
    const intRes = await handleIntegrationRoute(req, {
      runtime: runtimeLabel,
      sessionUser: auth.user,
      legacyApiKeyConfigured: Boolean(legacyInfo?.value),
      legacyApiKeyValue: legacyInfo?.value,
    });
    if (intRes) return intRes;
  }

  // ---- AUTH ME ----
  if (pathname === '/api/auth/me' && method === 'GET') {
    return json({ user: auth.user });
  }

  // ---- ADMIN-ONLY API KEY SETTINGS ----
  if (pathname === '/api/settings/api-key' && method === 'GET') {
    if (auth.user.role !== 'Admin') {
      return json({ error: 'Admin access required to view the API key.' }, 403);
    }
    const [apiKeyInfo, sessionSecretInfo] = await Promise.all([
      getLeadsApiKeyInfo(),
      getSessionSecretInfo(),
    ]);
    return json({
      apiKey: apiKeyInfo.value,
      maskedKey: maskSecret(apiKeyInfo.value),
      source: apiKeyInfo.source,
      updatedAt: apiKeyInfo.updatedAt,
      canRegenerate: apiKeyInfo.source !== 'env',
      sessionSecretSource: sessionSecretInfo.source,
    });
  }

  if (pathname === '/api/settings/api-key/regenerate' && method === 'POST') {
    if (auth.user.role !== 'Admin') {
      return json({ error: 'Admin access required to regenerate the API key.' }, 403);
    }
    const regen = await regenerateLeadsApiKey();
    if (!regen.ok) {
      return json({ error: regen.error }, regen.status);
    }
    await appendApiLog({
      method,
      endpoint: pathname,
      status: 200,
      latencyMs: Date.now() - startMs,
      actor: auth.user.name,
      channel: 'internal',
      errorSummary: 'API key regenerated (old key invalidated)',
    });
    return json({
      apiKey: regen.info.value,
      maskedKey: maskSecret(regen.info.value),
      source: regen.info.source,
      updatedAt: regen.info.updatedAt,
      canRegenerate: true,
    });
  }

  // ---- OWNERS ----
  if (pathname === '/api/owners' && method === 'GET') {
    return json({
      owners: [{ id: ADMIN_USER.id, name: ADMIN_USER.name, role: ADMIN_USER.role }],
    });
  }

  // ---- API LOGS ----
  if (pathname === '/api/api-logs' && method === 'GET') {
    const [items, keyInfo] = await Promise.all([getAllLogs(), getLeadsApiKeyInfo()]);
    return json({
      items: items.slice(0, 200),
      apiKeyConfigured: true,
      apiKeySource: keyInfo.source,
    });
  }

  // ---- DASHBOARD ----
  if (pathname === '/api/dashboard' && method === 'GET') {
    const [allLeads, allContacts, allCompanies, allDeals, allTasks, allActivities] =
      await Promise.all([
        getAllLeads(),
        getAllContacts(),
        getAllCompanies(),
        getAllDeals(),
        getAllTasks(),
        getAllActivities(),
      ]);
    return json(
      buildDashboardData({
        allLeads,
        allContacts,
        allCompanies,
        allDeals,
        allTasks,
        allActivities,
        query: params,
      })
    );
  }

  // ---- GLOBAL SEARCH ----
  if (pathname === '/api/search' && method === 'GET') {
    const q = normText(params.get('q'));
    if (!q) return json({ results: [] });
    const [leads, contacts, companies, deals] = await Promise.all([
      getAllLeads(),
      getAllContacts(),
      getAllCompanies(),
      getAllDeals(),
    ]);
    const results: SearchResultItem[] = [];
    for (const l of leads) {
      if (`${l.name} ${l.company} ${l.email} ${l.phone}`.toLowerCase().includes(q)) {
        results.push({ type: 'Lead', id: l.id, title: l.name, sub: `${l.company || l.phone || l.email} · ${l.status}` });
      }
    }
    for (const c of contacts) {
      if (`${c.name} ${c.companyName} ${c.email} ${c.phone}`.toLowerCase().includes(q)) {
        results.push({ type: 'Contact', id: c.id, title: c.name, sub: `${c.companyName || c.phone || c.email}` });
      }
    }
    for (const co of companies) {
      if (`${co.name} ${co.industry} ${co.location}`.toLowerCase().includes(q)) {
        results.push({ type: 'Company', id: co.id, title: co.name, sub: `${co.industry} · ${co.location}` });
      }
    }
    for (const d of deals) {
      if (`${d.title} ${d.companyName} ${d.stage}`.toLowerCase().includes(q)) {
        results.push({ type: 'Deal', id: d.id, title: d.title, sub: `${d.companyName} · ${d.stage}` });
      }
    }
    return json({ results: results.slice(0, 12) });
  }

  // ---- REPORTS ----
  if (pathname === '/api/reports' && method === 'GET') {
    const [leads, deals, activities] = await Promise.all([
      getAllLeads(),
      getAllDeals(),
      getAllActivities(),
    ]);
    return json(buildReportData(leads, deals, activities, params));
  }

  // ---- LEADS ----
  if (pathname === '/api/leads') {
    if (method === 'GET') {
      const items = sortByDateDesc(await getAllLeads(), 'updatedAt');
      return json({ items, ownerNames });
    }
    if (method === 'POST') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      const name = String(body.name || '').trim();
      const company = String(body.company || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const phone = String(body.phone || '').trim();
      if (!name && !company && !email && !phone) {
        return json({ error: 'Provide at least a name, company, email, or phone number.' }, 400);
      }
      if (email && !EMAIL_RE.test(email)) {
        return json({ error: 'Enter a valid email address.' }, 400);
      }
      const valueRaw = body.value;
      const value =
        valueRaw === undefined || valueRaw === null || valueRaw === '' ? undefined : Number(valueRaw);
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
        return json({ error: 'Lead value must be a non-negative INR number.' }, 400);
      }
      const ts = nowIso();
      const item: LeadRecord = {
        id: makeId('lead'),
        ownerId: ADMIN_USER.id,
        externalId: typeof body.externalId === 'string' && body.externalId.trim() ? body.externalId.trim() : undefined,
        name: name || 'Unnamed Lead',
        company,
        phone,
        email,
        source: LEAD_SOURCES.includes(body.source as LeadSource) ? (body.source as LeadSource) : 'Inbound Web',
        status: LEAD_STATUSES.includes(body.status as LeadStatus) ? (body.status as LeadStatus) : 'New',
        value,
        notes: typeof body.notes === 'string' ? body.notes.trim() : '',
        location: typeof body.location === 'string' ? body.location.trim() : '',
        role: typeof body.role === 'string' ? body.role.trim() : '',
        createdAt: ts,
        updatedAt: ts,
      };
      await putRecord(PREFIXES.leads, item.id, item);
      return json({ item }, 201);
    }
  }

  // ---- LEAD CONVERT ----
  const leadConvertMatch = pathname.match(/^\/api\/leads\/([^/]+)\/convert$/);
  if (leadConvertMatch && method === 'POST') {
    const id = decodeURIComponent(leadConvertMatch[1]);
    const lead = await getRecord<LeadRecord>(PREFIXES.leads, id);
    if (!lead) return json({ error: 'Lead not found.' }, 404);

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    const body = (parsed.data || {}) as Record<string, unknown>;

    const companyName = String(body.companyName || lead.company || '').trim();
    if (!companyName) return json({ error: 'Company name is required to convert.' }, 400);
    const industry = String(body.industry || 'General').trim() || 'General';
    const createDeal = Boolean(body.createDeal);
    const dealValue =
      body.dealValue !== undefined && body.dealValue !== null && body.dealValue !== ''
        ? Number(body.dealValue)
        : 0;
    if (createDeal && (!Number.isFinite(dealValue) || dealValue < 0)) {
      return json({ error: 'Deal value must be a non-negative INR number.' }, 400);
    }

    const [companies, contacts, deals] = await Promise.all([
      getAllCompanies(),
      getAllContacts(),
      getAllDeals(),
    ]);
    const ts = nowIso();
    const prevStatus = lead.status;
    let companyCreated = false;
    let contactCreated = false;
    let dealCreated = false;

    let company = companies.find((c) => normText(c.name) === normText(companyName));
    if (!company) {
      company = {
        id: makeId('cmp'),
        ownerId: ADMIN_USER.id,
        name: companyName,
        industry,
        employees: 0,
        annualRevenue: Math.max(dealValue * 5, 0),
        tier: 'Growth',
        location: lead.location || '',
        website: '',
        createdAt: ts,
        updatedAt: ts,
      };
      await putRecord(PREFIXES.companies, company.id, company);
      companyCreated = true;
    }

    const leadEmailNorm = normText(lead.email);
    const leadPhoneNorm = normalizePhoneDigits(lead.phone);
    let contact = contacts.find((c) => {
      if (leadEmailNorm && normText(c.email) === leadEmailNorm) return true;
      if (leadPhoneNorm && normalizePhoneDigits(c.phone) === leadPhoneNorm) return true;
      return false;
    });
    if (!contact) {
      contact = {
        id: makeId('cnt'),
        ownerId: ADMIN_USER.id,
        name: lead.name || 'Unnamed Contact',
        email: lead.email || '',
        phone: lead.phone || '',
        role: lead.role || '',
        location: lead.location || '',
        companyId: company.id,
        companyName: company.name,
        source: lead.source,
        status: 'Qualified',
        createdAt: ts,
        updatedAt: ts,
      };
      await putRecord(PREFIXES.contacts, contact.id, contact);
      contactCreated = true;
    } else if (!contact.companyId) {
      contact.companyId = company.id;
      contact.companyName = company.name;
      contact.updatedAt = ts;
      await putRecord(PREFIXES.contacts, contact.id, contact);
    }

    let deal: DealRecord | null = null;
    if (createDeal) {
      const dealTitle = String(body.dealTitle || `${company.name} Opportunity`).trim();
      const dealStage = DEAL_STAGES.includes(body.dealStage as DealStage)
        ? (body.dealStage as DealStage)
        : 'Qualified';
      const closeDateRaw = String(body.closeDate || '').trim();
      const closeDate = DATE_ONLY_RE.test(closeDateRaw)
        ? closeDateRaw
        : getISTDayKey(new Date(Date.now() + 30 * 86400000));
      deal =
        deals.find((d) => d.companyId === company!.id && normText(d.title) === normText(dealTitle)) ||
        null;
      if (!deal) {
        deal = {
          id: makeId('deal'),
          ownerId: ADMIN_USER.id,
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
        await putRecord(PREFIXES.deals, deal.id, deal);
        dealCreated = true;
      }
    }

    lead.status = 'Qualified';
    lead.companyId = company.id;
    lead.convertedAt = lead.convertedAt || ts;
    lead.convertedContactId = contact.id;
    lead.updatedAt = ts;
    await putRecord(PREFIXES.leads, lead.id, lead);

    const summary = [
      `Company: ${company.name} (${companyCreated ? 'created' : 'reused'})`,
      `Contact: ${contact.name} (${contactCreated ? 'created' : 'reused'})`,
      deal ? `Deal: ${deal.title} — ${formatInrPlain(deal.value)} (${dealCreated ? 'created' : 'reused'})` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    await addActivity({
      type: 'stage_change',
      title: `Lead converted (${prevStatus} → Qualified)`,
      body: summary,
      relatedType: 'lead',
      relatedId: lead.id,
      relatedLabel: lead.name,
    });
    await addActivity({
      type: 'stage_change',
      title: contactCreated ? 'Contact created from lead' : 'Lead linked to existing contact',
      body: `Converted from lead ${lead.name} (${company.name}).`,
      relatedType: 'contact',
      relatedId: contact.id,
      relatedLabel: contact.name,
    });
    if (deal && dealCreated) {
      await addActivity({
        type: 'stage_change',
        title: `Deal created (${deal.stage})`,
        body: `Created from lead conversion — ${formatInrPlain(deal.value)}.`,
        relatedType: 'deal',
        relatedId: deal.id,
        relatedLabel: deal.title,
      });
    }

    return json({
      company,
      contact,
      deal,
      lead,
      created: { company: companyCreated, contact: contactCreated, deal: dealCreated },
    });
  }

  // ---- LEAD ITEM ----
  const leadItemMatch = pathname.match(/^\/api\/leads\/([^/]+)$/);
  if (leadItemMatch) {
    const id = decodeURIComponent(leadItemMatch[1]);
    const lead = await getRecord<LeadRecord>(PREFIXES.leads, id);
    if (!lead) return json({ error: 'Lead not found.' }, 404);

    if (method === 'GET') {
      const activities = sortByDateDesc(
        (await getAllActivities()).filter((a) => a.relatedType === 'lead' && a.relatedId === id),
        'occurredAt'
      );
      return json({ lead, activities, ownerNames });
    }
    if (method === 'PATCH') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      const nextEmail = body.email !== undefined ? String(body.email).trim().toLowerCase() : lead.email;
      const nextPhone = body.phone !== undefined ? String(body.phone).trim() : lead.phone;
      if (nextEmail && !EMAIL_RE.test(nextEmail)) {
        return json({ error: 'Enter a valid email address.' }, 400);
      }
      if (body.value !== undefined) {
        if (body.value === null || body.value === '') {
          lead.value = undefined;
        } else {
          const val = Number(body.value);
          if (!Number.isFinite(val) || val < 0) {
            return json({ error: 'Lead value must be a non-negative INR number.' }, 400);
          }
          lead.value = val;
        }
      }
      const prevStatus = lead.status;
      if (body.name !== undefined) lead.name = String(body.name).trim() || lead.name;
      if (body.company !== undefined) lead.company = String(body.company).trim();
      lead.email = nextEmail;
      lead.phone = nextPhone;
      if (body.role !== undefined) lead.role = String(body.role).trim();
      if (body.location !== undefined) lead.location = String(body.location).trim();
      if (body.externalId !== undefined) {
        lead.externalId = String(body.externalId).trim() || undefined;
      }
      if (body.notes !== undefined) lead.notes = String(body.notes).trim();
      if (body.source !== undefined && LEAD_SOURCES.includes(body.source as LeadSource)) {
        lead.source = body.source as LeadSource;
      }
      if (body.status !== undefined && LEAD_STATUSES.includes(body.status as LeadStatus)) {
        lead.status = body.status as LeadStatus;
      }
      lead.updatedAt = nowIso();
      await putRecord(PREFIXES.leads, id, lead);

      if (lead.status !== prevStatus) {
        await addActivity({
          type: 'stage_change',
          title: `Lead status updated (${prevStatus} → ${lead.status})`,
          body: `Status changed for ${lead.name}.`,
          relatedType: 'lead',
          relatedId: lead.id,
          relatedLabel: lead.name,
        });
      }
      return json({ item: lead });
    }
    if (method === 'DELETE') {
      await deleteRecord(PREFIXES.leads, id);
      return json({ ok: true });
    }
  }

  // ---- COMPANIES ----
  if (pathname === '/api/companies') {
    if (method === 'GET') {
      const items = sortByDateDesc(await getAllCompanies(), 'updatedAt');
      return json({ items, ownerNames });
    }
    if (method === 'POST') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      const name = String(body.name || '').trim();
      if (!name) return json({ error: 'Company name is required.' }, 400);
      const employees = Number(body.employees || 0);
      const annualRevenue = Number(body.annualRevenue || 0);
      if (!Number.isFinite(employees) || employees < 0) {
        return json({ error: 'Employees must be a non-negative number.' }, 400);
      }
      if (!Number.isFinite(annualRevenue) || annualRevenue < 0) {
        return json({ error: 'Annual revenue must be a non-negative INR number.' }, 400);
      }
      const urlCheck = safeUrl(String(body.website || ''));
      if (!urlCheck.ok) return json({ error: urlCheck.error }, 400);
      const ts = nowIso();
      const item: CompanyRecord = {
        id: makeId('cmp'),
        ownerId: ADMIN_USER.id,
        name,
        industry: String(body.industry || 'General').trim() || 'General',
        employees,
        annualRevenue,
        tier: COMPANY_TIERS.includes(body.tier as CompanyRecord['tier'])
          ? (body.tier as CompanyRecord['tier'])
          : 'Growth',
        location: String(body.location || '').trim(),
        website: urlCheck.value,
        createdAt: ts,
        updatedAt: ts,
      };
      await putRecord(PREFIXES.companies, item.id, item);
      return json({ item }, 201);
    }
  }

  const companyItemMatch = pathname.match(/^\/api\/companies\/([^/]+)$/);
  if (companyItemMatch) {
    const id = decodeURIComponent(companyItemMatch[1]);
    const company = await getRecord<CompanyRecord>(PREFIXES.companies, id);
    if (!company) return json({ error: 'Company not found.' }, 404);

    if (method === 'GET') {
      const [contacts, deals, activities] = await Promise.all([
        getAllContacts(),
        getAllDeals(),
        getAllActivities(),
      ]);
      return json({
        company,
        contacts: contacts.filter((c) => c.companyId === id),
        deals: deals.filter((d) => d.companyId === id),
        activities: sortByDateDesc(
          activities.filter((a) => a.relatedType === 'company' && a.relatedId === id),
          'occurredAt'
        ),
        ownerNames,
      });
    }
    if (method === 'PATCH') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      if (body.name !== undefined) company.name = String(body.name).trim() || company.name;
      if (body.industry !== undefined) company.industry = String(body.industry).trim();
      if (body.location !== undefined) company.location = String(body.location).trim();
      if (body.employees !== undefined) {
        const emp = Number(body.employees || 0);
        if (!Number.isFinite(emp) || emp < 0) return json({ error: 'Invalid employees count.' }, 400);
        company.employees = emp;
      }
      if (body.annualRevenue !== undefined) {
        const rev = Number(body.annualRevenue || 0);
        if (!Number.isFinite(rev) || rev < 0) return json({ error: 'Invalid revenue.' }, 400);
        company.annualRevenue = rev;
      }
      if (body.tier !== undefined && COMPANY_TIERS.includes(body.tier as CompanyRecord['tier'])) {
        company.tier = body.tier as CompanyRecord['tier'];
      }
      if (body.website !== undefined) {
        const urlCheck = safeUrl(String(body.website || ''));
        if (!urlCheck.ok) return json({ error: urlCheck.error }, 400);
        company.website = urlCheck.value;
      }
      company.updatedAt = nowIso();
      await putRecord(PREFIXES.companies, id, company);
      return json({ item: company });
    }
    if (method === 'DELETE') {
      await deleteRecord(PREFIXES.companies, id);
      return json({ ok: true });
    }
  }

  // ---- CONTACTS ----
  if (pathname === '/api/contacts') {
    if (method === 'GET') {
      const items = sortByDateDesc(await getAllContacts(), 'updatedAt');
      return json({ items, ownerNames });
    }
    if (method === 'POST') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const phone = String(body.phone || '').trim();
      if (!name && !email && !phone) {
        return json({ error: 'Provide at least a name, email, or phone number.' }, 400);
      }
      if (email && !EMAIL_RE.test(email)) {
        return json({ error: 'Enter a valid email address.' }, 400);
      }
      const companyId = typeof body.companyId === 'string' ? body.companyId : '';
      const matchedCo = companyId ? await getRecord<CompanyRecord>(PREFIXES.companies, companyId) : null;
      const ts = nowIso();
      const item: ContactRecord = {
        id: makeId('cnt'),
        ownerId: ADMIN_USER.id,
        name: name || 'Unnamed Contact',
        email,
        phone,
        role: String(body.role || '').trim(),
        location: String(body.location || '').trim(),
        companyId: matchedCo?.id || companyId,
        companyName: String(body.companyName || matchedCo?.name || '').trim(),
        source: LEAD_SOURCES.includes(body.source as LeadSource) ? (body.source as LeadSource) : 'Inbound Web',
        status: LEAD_STATUSES.includes(body.status as LeadStatus) ? (body.status as LeadStatus) : 'New',
        createdAt: ts,
        updatedAt: ts,
      };
      await putRecord(PREFIXES.contacts, item.id, item);
      return json({ item }, 201);
    }
  }

  const contactItemMatch = pathname.match(/^\/api\/contacts\/([^/]+)$/);
  if (contactItemMatch) {
    const id = decodeURIComponent(contactItemMatch[1]);
    const contact = await getRecord<ContactRecord>(PREFIXES.contacts, id);
    if (!contact) return json({ error: 'Contact not found.' }, 404);

    if (method === 'GET') {
      const [company, deals, activities, tasks] = await Promise.all([
        contact.companyId ? getRecord<CompanyRecord>(PREFIXES.companies, contact.companyId) : Promise.resolve(null),
        getAllDeals(),
        getAllActivities(),
        getAllTasks(),
      ]);
      return json({
        contact,
        company,
        deals: deals.filter((d) => d.contactId === id || (contact.companyId && d.companyId === contact.companyId)),
        activities: sortByDateDesc(
          activities.filter((a) => a.relatedType === 'contact' && a.relatedId === id),
          'occurredAt'
        ),
        tasks: tasks.filter((t) => t.relatedType === 'contact' && t.relatedId === id),
        ownerNames,
      });
    }
    if (method === 'PATCH') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      if (body.email !== undefined) {
        const nextEmail = String(body.email).trim().toLowerCase();
        if (nextEmail && !EMAIL_RE.test(nextEmail)) {
          return json({ error: 'Enter a valid email address.' }, 400);
        }
        contact.email = nextEmail;
      }
      if (body.name !== undefined) contact.name = String(body.name).trim() || contact.name;
      if (body.phone !== undefined) contact.phone = String(body.phone).trim();
      if (body.role !== undefined) contact.role = String(body.role).trim();
      if (body.location !== undefined) contact.location = String(body.location).trim();
      if (body.companyId !== undefined) {
        const coId = String(body.companyId || '');
        const co = coId ? await getRecord<CompanyRecord>(PREFIXES.companies, coId) : null;
        contact.companyId = coId;
        if (co) contact.companyName = co.name;
      }
      if (body.companyName !== undefined) contact.companyName = String(body.companyName).trim();
      if (body.source !== undefined && LEAD_SOURCES.includes(body.source as LeadSource)) {
        contact.source = body.source as LeadSource;
      }
      if (body.status !== undefined && LEAD_STATUSES.includes(body.status as LeadStatus)) {
        contact.status = body.status as LeadStatus;
      }
      contact.updatedAt = nowIso();
      await putRecord(PREFIXES.contacts, id, contact);
      return json({ item: contact });
    }
    if (method === 'DELETE') {
      await deleteRecord(PREFIXES.contacts, id);
      return json({ ok: true });
    }
  }

  // ---- DEALS ----
  if (pathname === '/api/deals') {
    if (method === 'GET') {
      const items = sortByDateDesc(await getAllDeals(), 'updatedAt');
      return json({ items, ownerNames });
    }
    if (method === 'POST') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      const title = String(body.title || '').trim();
      if (!title) return json({ error: 'Deal title is required.' }, 400);
      const value = Number(body.value || 0);
      if (!Number.isFinite(value) || value < 0) {
        return json({ error: 'Deal value must be a non-negative INR number.' }, 400);
      }
      const companyId = String(body.companyId || '').trim();
      const matchedCo = companyId ? await getRecord<CompanyRecord>(PREFIXES.companies, companyId) : null;
      const closeDateRaw = String(body.closeDate || '').trim();
      const closeDate = DATE_ONLY_RE.test(closeDateRaw)
        ? closeDateRaw
        : getISTDayKey(new Date(Date.now() + 30 * 86400000));
      const ts = nowIso();
      const item: DealRecord = {
        id: makeId('deal'),
        ownerId: ADMIN_USER.id,
        title,
        companyId: matchedCo?.id || companyId,
        companyName: String(body.companyName || matchedCo?.name || '').trim(),
        contactId: typeof body.contactId === 'string' && body.contactId ? body.contactId : undefined,
        value,
        stage: DEAL_STAGES.includes(body.stage as DealStage) ? (body.stage as DealStage) : 'New',
        closeDate,
        createdAt: ts,
        updatedAt: ts,
      };
      await putRecord(PREFIXES.deals, item.id, item);
      return json({ item }, 201);
    }
  }

  const dealItemMatch = pathname.match(/^\/api\/deals\/([^/]+)$/);
  if (dealItemMatch) {
    const id = decodeURIComponent(dealItemMatch[1]);
    const deal = await getRecord<DealRecord>(PREFIXES.deals, id);
    if (!deal) return json({ error: 'Deal not found.' }, 404);

    if (method === 'GET') {
      const [contact, activities] = await Promise.all([
        deal.contactId ? getRecord<ContactRecord>(PREFIXES.contacts, deal.contactId) : Promise.resolve(null),
        getAllActivities(),
      ]);
      return json({
        deal,
        contact,
        activities: sortByDateDesc(
          activities.filter((a) => a.relatedType === 'deal' && a.relatedId === id),
          'occurredAt'
        ),
        ownerNames,
      });
    }
    if (method === 'PATCH') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      const prevStage = deal.stage;
      if (body.title !== undefined) deal.title = String(body.title).trim() || deal.title;
      if (body.value !== undefined) {
        const val = Number(body.value);
        if (!Number.isFinite(val) || val < 0) return json({ error: 'Invalid deal value.' }, 400);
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
        const co = coId ? await getRecord<CompanyRecord>(PREFIXES.companies, coId) : null;
        deal.companyId = coId;
        if (co) deal.companyName = co.name;
      }
      if (body.companyName !== undefined) deal.companyName = String(body.companyName).trim();
      deal.updatedAt = nowIso();
      await putRecord(PREFIXES.deals, id, deal);

      if (deal.stage !== prevStage) {
        await addActivity({
          type: 'stage_change',
          title: `Deal stage moved (${prevStage} → ${deal.stage})`,
          body: `${deal.title} — ${formatInrPlain(deal.value)}`,
          relatedType: 'deal',
          relatedId: deal.id,
          relatedLabel: deal.title,
        });
      }
      return json({ item: deal });
    }
    if (method === 'DELETE') {
      await deleteRecord(PREFIXES.deals, id);
      return json({ ok: true });
    }
  }

  // ---- TASKS ----
  if (pathname === '/api/tasks') {
    if (method === 'GET') {
      const items = (await getAllTasks()).sort(
        (a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime()
      );
      return json({ items, ownerNames });
    }
    if (method === 'POST') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      const title = String(body.title || '').trim();
      if (!title) return json({ error: 'Task title is required.' }, 400);
      const dueRaw = String(body.dueAt || '').trim();
      const dueDate = dueRaw ? new Date(dueRaw) : new Date(Date.now() + 86400000);
      const ts = nowIso();
      const relatedType =
        body.relatedType === 'lead' ||
        body.relatedType === 'contact' ||
        body.relatedType === 'deal' ||
        body.relatedType === 'company'
          ? body.relatedType
          : undefined;
      const item: TaskRecord = {
        id: makeId('tsk'),
        ownerId: ADMIN_USER.id,
        title,
        dueAt: Number.isNaN(dueDate.getTime()) ? ts : dueDate.toISOString(),
        status: (body.status === 'completed' ? 'completed' : 'open') as TaskStatus,
        relatedType,
        relatedId: typeof body.relatedId === 'string' && body.relatedId ? body.relatedId : undefined,
        relatedLabel: typeof body.relatedLabel === 'string' && body.relatedLabel ? body.relatedLabel : undefined,
        createdAt: ts,
        updatedAt: ts,
      };
      await putRecord(PREFIXES.tasks, item.id, item);
      return json({ item }, 201);
    }
  }

  const taskItemMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskItemMatch) {
    const id = decodeURIComponent(taskItemMatch[1]);
    const task = await getRecord<TaskRecord>(PREFIXES.tasks, id);
    if (!task) return json({ error: 'Task not found.' }, 404);

    if (method === 'PATCH') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      if (body.title !== undefined) task.title = String(body.title).trim() || task.title;
      if (body.status === 'open' || body.status === 'completed') task.status = body.status;
      if (body.dueAt !== undefined && String(body.dueAt).trim()) {
        const parsedDate = new Date(String(body.dueAt));
        if (!Number.isNaN(parsedDate.getTime())) task.dueAt = parsedDate.toISOString();
      }
      if (body.relatedLabel !== undefined) {
        task.relatedLabel = String(body.relatedLabel).trim() || undefined;
      }
      task.updatedAt = nowIso();
      await putRecord(PREFIXES.tasks, id, task);
      return json({ item: task });
    }
    if (method === 'DELETE') {
      await deleteRecord(PREFIXES.tasks, id);
      return json({ ok: true });
    }
  }

  // ---- ACTIVITIES ----
  if (pathname === '/api/activities') {
    if (method === 'GET') {
      const items = sortByDateDesc(await getAllActivities(), 'occurredAt');
      return json({ items, ownerNames });
    }
    if (method === 'POST') {
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const body = (parsed.data || {}) as Record<string, unknown>;
      const title = String(body.title || '').trim();
      const relatedId = String(body.relatedId || '').trim();
      const relatedType = body.relatedType;
      if (!title || !relatedId) {
        return json({ error: 'Activity summary and related record are required.' }, 400);
      }
      if (
        relatedType !== 'lead' &&
        relatedType !== 'contact' &&
        relatedType !== 'deal' &&
        relatedType !== 'company'
      ) {
        return json({ error: 'Invalid related record type.' }, 400);
      }
      const item = await addActivity({
        type: VALID_ACTIVITY_TYPES.includes(body.type as ActivityType)
          ? (body.type as ActivityType)
          : 'note',
        title,
        body: String(body.body || '').trim(),
        relatedType,
        relatedId,
        relatedLabel: typeof body.relatedLabel === 'string' ? body.relatedLabel : undefined,
      });
      return json({ item }, 201);
    }
  }

  // ---- SERVER-SIDE EXCEL EXPORTS ----
  const today = getISTDayKey(new Date());
  if (pathname === '/api/export/leads.xlsx' && method === 'GET') {
    const [leads, activities] = await Promise.all([getAllLeads(), getAllActivities()]);
    const rows = filterAndSortLeads(leads, params);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Meridian CRM';
    wb.created = new Date();
    buildLeadsSheet(wb, rows, ownerNames, getConvertedLeadIds(activities));
    return workbookToResponse(wb, `meridian-leads-${today}.xlsx`);
  }

  if (pathname === '/api/export/contacts.xlsx' && method === 'GET') {
    const contacts = await getAllContacts();
    const rows = filterAndSortContacts(contacts, params);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Meridian CRM';
    wb.created = new Date();
    buildContactsSheet(wb, rows, ownerNames);
    return workbookToResponse(wb, `meridian-contacts-${today}.xlsx`);
  }

  if (pathname === '/api/export/deals.xlsx' && method === 'GET') {
    const deals = await getAllDeals();
    const rows = filterAndSortDeals(deals, params);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Meridian CRM';
    wb.created = new Date();
    buildDealsSheet(wb, rows, ownerNames);
    return workbookToResponse(wb, `meridian-deals-${today}.xlsx`);
  }

  if (pathname === '/api/export/tasks.xlsx' && method === 'GET') {
    const tasks = await getAllTasks();
    const rows = filterAndSortTasks(tasks, params);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Meridian CRM';
    wb.created = new Date();
    buildTasksSheet(wb, rows, ownerNames);
    return workbookToResponse(wb, `meridian-tasks-${today}.xlsx`);
  }

  if (pathname === '/api/export/full-report.xlsx' && method === 'GET') {
    const [allLeads, allContacts, allCompanies, allDeals, allTasks, allActivities] =
      await Promise.all([
        getAllLeads(),
        getAllContacts(),
        getAllCompanies(),
        getAllDeals(),
        getAllTasks(),
        getAllActivities(),
      ]);
    const range = parseDateRange(params.get('range'), params.get('from'), params.get('to'));
    const leads = allLeads.filter((l) => isDateInRange(l.createdAt, range));
    const deals = allDeals.filter((d) => isDateInRange(d.closeDate || d.createdAt, range));
    const activities = allActivities.filter((a) => isDateInRange(a.occurredAt, range));
    const convertedIds = getConvertedLeadIds(allActivities);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Meridian CRM';
    wb.created = new Date();
    buildSummarySheet(wb, {
      user: auth.user,
      range,
      leads,
      contacts: allContacts,
      companies: allCompanies,
      deals,
      tasks: allTasks,
      activities,
      convertedIds,
    });
    buildLeadsSheet(wb, leads, ownerNames, convertedIds);
    buildContactsSheet(wb, allContacts, ownerNames);
    buildCompaniesSheet(wb, allCompanies, ownerNames);
    buildDealsSheet(wb, deals, ownerNames);
    buildTasksSheet(wb, allTasks, ownerNames);
    buildActivitiesSheet(wb, activities, ownerNames);
    return workbookToResponse(wb, `meridian-crm-report-${range.key}-${today}.xlsx`);
  }

  return json({ error: `Route not found: ${method} ${pathname}` }, 404);
}

export default async function handler(req: Request, _context: Context): Promise<Response> {
  try {
    return await handleApiRequest(req);
  } catch (err) {
    console.error('API function error:', err);
    return json(
      { error: 'Internal server error while processing your request.' },
      500
    );
  }
}

export const config: Config = {
  path: '/api/*',
};
