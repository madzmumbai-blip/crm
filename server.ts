import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import ExcelJS from 'exceljs';
import { neon } from '@neondatabase/serverless';
import { waitUntil } from '@vercel/functions';

dotenv.config();
dotenv.config({ path: '.env.development.local' });

type UserRole = 'Admin' | 'Manager' | 'Sales';
type LeadStatus = 'New' | 'Contacted' | 'Qualified' | 'Unqualified';
type LeadSource = 'Inbound Web' | 'Outbound SDR' | 'Partner Referral' | 'Events & Webinars';
type DealStage = 'New' | 'Qualified' | 'Proposal' | 'Negotiation' | 'Won' | 'Lost';
type CompanyTier = 'Enterprise' | 'Mid-Market' | 'Growth' | 'Starter';
type ActivityType = 'call' | 'email' | 'meeting' | 'note' | 'stage_change';
type RelatedType = 'lead' | 'contact' | 'deal' | 'company';

interface BaseRecord {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredUser extends BaseRecord {
  email: string;
  name: string;
  role: UserRole;
  approved: boolean;
  title: string;
  passwordHash: string | null;
}

interface CompanyRecord extends BaseRecord {
  name: string;
  industry: string;
  employees: number;
  annualRevenue: number;
  tier: CompanyTier;
  location: string;
  website: string;
}

interface LeadRecord extends BaseRecord {
  externalId?: string;
  name: string;
  company: string;
  phone: string;
  email: string;
  source: LeadSource;
  sourceLabel?: string;
  status: LeadStatus;
  value?: number;
  notes?: string;
  location: string;
  role: string;
  companyId?: string;
  convertedAt?: string;
  convertedContactId?: string;
}

interface ContactRecord extends BaseRecord {
  name: string;
  email: string;
  phone: string;
  role: string;
  location: string;
  companyId: string;
  companyName: string;
  source: LeadSource;
  status: LeadStatus;
}

interface DealRecord extends BaseRecord {
  title: string;
  companyId: string;
  companyName: string;
  contactId?: string;
  value: number;
  stage: DealStage;
  closeDate: string;
}

interface TaskRecord extends BaseRecord {
  title: string;
  dueAt: string;
  status: 'open' | 'completed';
  relatedType?: RelatedType;
  relatedId?: string;
  relatedLabel?: string;
}

interface ActivityRecord extends BaseRecord {
  type: ActivityType;
  title: string;
  body: string;
  relatedType: RelatedType;
  relatedId: string;
  relatedLabel?: string;
  occurredAt: string;
}

interface StoredApiKey {
  id: string;
  name: string;
  scope: 'Read/Write' | 'Read Only';
  maskedKey: string;
  keyHash: string;
  revoked: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  createdBy: string;
}

interface ApiLogEntry {
  id: string;
  timestamp: string;
  method: string;
  endpoint: string;
  status: number;
  latencyMs: number;
  actor: string;
  channel?: 'v1-api' | 'internal';
  totalCount?: number;
  createdCount?: number;
  updatedCount?: number;
  rejectedCount?: number;
  errorSummary?: string;
}

interface CrmDatabase {
  users: StoredUser[];
  companies: CompanyRecord[];
  leads: LeadRecord[];
  contacts: ContactRecord[];
  deals: DealRecord[];
  tasks: TaskRecord[];
  activities: ActivityRecord[];
  apiKeys: StoredApiKey[];
  apiLogs: ApiLogEntry[];
}

const PORT = Number(process.env.PORT || 3000);
const FIRST_ADMIN_EMAIL = 'madzmumbai@gmail.com';
// Resolved at startup: env var first, otherwise a random secret persisted in the database
// so sessions stay valid across serverless instances and cold starts.
let SESSION_SECRET = (process.env.SESSION_SECRET || '').trim();
const ENV_ADMIN_PASSCODE = (process.env.ADMIN_PASSCODE || '').trim();
const ENV_LEADS_API_KEY = (process.env.LEADS_API_KEY || '').trim();
const V1_LEADS_RATE_LIMIT_MAX = 60;
const V1_LEADS_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const V1_LEADS_MAX_BATCH = 500;
const MAX_STORED_API_LOGS = 500;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const DATA_DIR = path.resolve(process.env.CRM_DATA_DIR || path.join(process.cwd(), 'data'));
const DATA_FILE = path.join(DATA_DIR, 'crm-store.json');

const LEAD_STATUSES = new Set<LeadStatus>(['New', 'Contacted', 'Qualified', 'Unqualified']);
const LEAD_SOURCES = new Set<LeadSource>([
  'Inbound Web',
  'Outbound SDR',
  'Partner Referral',
  'Events & Webinars',
]);
const DEAL_STAGES = new Set<DealStage>([
  'New',
  'Qualified',
  'Proposal',
  'Negotiation',
  'Won',
  'Lost',
]);
const COMPANY_TIERS = new Set<CompanyTier>(['Enterprise', 'Mid-Market', 'Growth', 'Starter']);
const ACTIVITY_TYPES = new Set<ActivityType>(['call', 'email', 'meeting', 'note', 'stage_change']);
const RELATED_TYPES = new Set<RelatedType>(['lead', 'contact', 'deal', 'company']);
const USER_ROLES = new Set<UserRole>(['Admin', 'Manager', 'Sales']);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

const rateLimitBuckets = new Map<string, number[]>();

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function normalizeEmail(input: unknown): string {
  return typeof input === 'string' ? input.trim().toLowerCase() : '';
}

function normalizePhoneDigits(input: unknown): string {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return String(Math.trunc(input));
  }
  if (typeof input !== 'string') return '';
  return input.replace(/\D/g, '');
}

function phonesMatch(a: string, b: string): boolean {
  const da = normalizePhoneDigits(a);
  const dbDigits = normalizePhoneDigits(b);
  if (da.length < 7 || dbDigits.length < 7) return false;
  if (da === dbDigits) return true;
  // Treat Indian +91 / leading 0 variants as matching when last 10 digits align
  if (da.length >= 10 && dbDigits.length >= 10) {
    return da.slice(-10) === dbDigits.slice(-10);
  }
  return false;
}

function mapExternalLeadSource(rawSource: string): { source: LeadSource; sourceLabel?: string } {
  const cleaned = rawSource.trim();
  if (!cleaned) return { source: 'Inbound Web' };
  for (const allowed of LEAD_SOURCES) {
    if (allowed.toLowerCase() === cleaned.toLowerCase()) {
      return { source: allowed };
    }
  }
  const lower = cleaned.toLowerCase();
  if (lower.includes('outbound') || lower.includes('cold') || lower.includes('sdr')) {
    return { source: 'Outbound SDR', sourceLabel: cleaned };
  }
  if (lower.includes('refer') || lower.includes('partner') || lower.includes('affiliate')) {
    return { source: 'Partner Referral', sourceLabel: cleaned };
  }
  if (lower.includes('event') || lower.includes('webinar') || lower.includes('expo') || lower.includes('conference')) {
    return { source: 'Events & Webinars', sourceLabel: cleaned };
  }
  return { source: 'Inbound Web', sourceLabel: cleaned };
}

function cleanString(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}

function cleanScalarString(input: unknown, maxLen: number): string {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return String(input).trim().slice(0, maxLen);
  }
  return cleanString(input, maxLen);
}

function checkRateLimit(bucketKey: string, limit: number, windowMs: number): {
  allowed: boolean;
  remaining: number;
  resetMs: number;
} {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (rateLimitBuckets.get(bucketKey) || []).filter((t) => t > cutoff);
  if (timestamps.length >= limit) {
    const oldest = timestamps[0] || now;
    rateLimitBuckets.set(bucketKey, timestamps);
    return {
      allowed: false,
      remaining: 0,
      resetMs: Math.max(1000, oldest + windowMs - now),
    };
  }
  timestamps.push(now);
  rateLimitBuckets.set(bucketKey, timestamps);
  // Keep bucket map bounded
  if (rateLimitBuckets.size > 500) {
    for (const [k, list] of rateLimitBuckets.entries()) {
      const fresh = list.filter((t) => t > cutoff);
      if (fresh.length === 0) rateLimitBuckets.delete(k);
      else rateLimitBuckets.set(k, fresh);
    }
  }
  return {
    allowed: true,
    remaining: Math.max(0, limit - timestamps.length),
    resetMs: windowMs,
  };
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !password) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const aHash = crypto.createHash('sha256').update(a).digest();
  const bHash = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(aHash, bHash);
}

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

function signToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, exp: Date.now() + SESSION_TTL_MS })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token: string): { uid: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof parsed.uid !== 'string' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return { uid: parsed.uid, exp: parsed.exp };
  } catch {
    return null;
  }
}

function sanitizeUser(user: StoredUser) {
  return {
    id: user.id,
    ownerId: user.ownerId,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    email: user.email,
    name: user.name,
    role: user.role,
    approved: user.approved,
    title: user.title,
    activated: Boolean(user.passwordHash) || (user.email === FIRST_ADMIN_EMAIL && Boolean(ENV_ADMIN_PASSCODE)),
  };
}

function createInitialDb(): CrmDatabase {
  const ts = nowIso();
  const adminId = 'usr_admin_root';
  return {
    users: [
      {
        id: adminId,
        ownerId: adminId,
        email: FIRST_ADMIN_EMAIL,
        name: 'Workspace Admin',
        role: 'Admin',
        approved: true,
        title: 'Administrator',
        passwordHash: null,
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    companies: [],
    leads: [],
    contacts: [],
    deals: [],
    tasks: [],
    activities: [],
    apiKeys: [],
    apiLogs: [],
  };
}

const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
const USE_NEON = Boolean(DATABASE_URL);
const sql = USE_NEON ? neon(DATABASE_URL) : null;
let pendingWrite: Promise<void> = Promise.resolve();
let schemaReady: Promise<void> | null = null;

function normalizeDb(parsed: Partial<CrmDatabase>): CrmDatabase {
  const fallback = createInitialDb();
  const next: CrmDatabase = {
    users: Array.isArray(parsed.users) ? parsed.users : fallback.users,
    companies: Array.isArray(parsed.companies) ? parsed.companies : [],
    leads: Array.isArray(parsed.leads) ? parsed.leads : [],
    contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
    deals: Array.isArray(parsed.deals) ? parsed.deals : [],
    tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
    activities: Array.isArray(parsed.activities) ? parsed.activities : [],
    apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
    apiLogs: Array.isArray(parsed.apiLogs) ? parsed.apiLogs.slice(0, MAX_STORED_API_LOGS) : [],
  };
  if (!next.users.some((u) => u.email === FIRST_ADMIN_EMAIL)) {
    next.users.unshift(fallback.users[0]);
  }
  return next;
}

function ensureSchema(): Promise<void> {
  if (!sql) return Promise.resolve();
  if (!schemaReady) {
    schemaReady = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS crm_store (
        id integer PRIMARY KEY,
        data jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`;
      await sql`CREATE TABLE IF NOT EXISTS crm_settings (
        key text PRIMARY KEY,
        value text NOT NULL
      )`;
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

async function resolveSessionSecret(): Promise<void> {
  if (SESSION_SECRET) return;
  if (!sql) {
    SESSION_SECRET = crypto.randomBytes(32).toString('hex');
    return;
  }
  const candidate = crypto.randomBytes(32).toString('hex');
  await sql`INSERT INTO crm_settings (key, value) VALUES ('session_secret', ${candidate}) ON CONFLICT (key) DO NOTHING`;
  const rows = (await sql`SELECT value FROM crm_settings WHERE key = 'session_secret'`) as { value: string }[];
  SESSION_SECRET = rows[0]?.value || candidate;
}

// Refreshes the shared in-memory db from Neon so every serverless instance sees current data.
async function hydrateDbFromNeon(): Promise<void> {
  if (!sql) return;
  await ensureSchema();
  await resolveSessionSecret();
  await pendingWrite;
  const rows = (await sql`SELECT data FROM crm_store WHERE id = 1`) as { data: Partial<CrmDatabase> }[];
  if (rows.length === 0) {
    Object.assign(db, createInitialDb());
    await sql`INSERT INTO crm_store (id, data) VALUES (1, ${JSON.stringify(db)}::jsonb) ON CONFLICT (id) DO NOTHING`;
    return;
  }
  Object.assign(db, normalizeDb(rows[0].data || {}));
}

function queueNeonWrite(snapshot: string): Promise<void> {
  pendingWrite = pendingWrite
    .catch(() => undefined)
    .then(async () => {
      await ensureSchema();
      await sql!`INSERT INTO crm_store (id, data, updated_at) VALUES (1, ${snapshot}::jsonb, now())
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`;
    });
  pendingWrite.catch((err) => console.error('Failed to persist CRM data to Neon:', err));
  try {
    waitUntil(pendingWrite.catch(() => undefined));
  } catch {
    // waitUntil is only available inside Vercel functions; local writes are awaited per request.
  }
  return pendingWrite;
}

function loadDb(): CrmDatabase {
  if (USE_NEON) {
    return createInitialDb();
  }
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DATA_FILE)) {
      const initial = createInitialDb();
      saveDb(initial);
      return initial;
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CrmDatabase>;
    const fallback = createInitialDb();
    const db: CrmDatabase = {
      users: Array.isArray(parsed.users) ? parsed.users : fallback.users,
      companies: Array.isArray(parsed.companies) ? parsed.companies : [],
      leads: Array.isArray(parsed.leads) ? parsed.leads : [],
      contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
      deals: Array.isArray(parsed.deals) ? parsed.deals : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      activities: Array.isArray(parsed.activities) ? parsed.activities : [],
      apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
      apiLogs: Array.isArray(parsed.apiLogs) ? parsed.apiLogs.slice(0, MAX_STORED_API_LOGS) : [],
    };
    // Ensure the first Admin email always exists as an approved entry on boot if table was wiped.
    if (!db.users.some((u) => u.email === FIRST_ADMIN_EMAIL)) {
      db.users.unshift(fallback.users[0]);
      saveDb(db);
    }
    return db;
  } catch {
    return createInitialDb();
  }
}

function saveDb(db: CrmDatabase): void {
  if (USE_NEON) {
    void queueNeonWrite(JSON.stringify(db));
    return;
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DATA_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, DATA_FILE);
}

const db: CrmDatabase = loadDb();

function getISTDayKey(input: string | Date): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function getISTMonthKey(input: string | Date): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).format(date);
}

function formatISTMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  const d = new Date(Date.UTC(y, m - 1, 15));
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
  }).format(d);
}

function getRecentMonths(count: number): string[] {
  const now = new Date();
  const months: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 15);
    months.push(getISTMonthKey(d));
  }
  return months;
}

function isValidUrl(raw: string): boolean {
  if (!raw) return true;
  try {
    const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatINRServer(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(value) ? value : 0);
}

interface AuthedRequest extends Request {
  authUser?: StoredUser;
  authActorLabel?: string;
  apiLogMeta?: {
    channel?: 'v1-api' | 'internal';
    totalCount?: number;
    createdCount?: number;
    updatedCount?: number;
    rejectedCount?: number;
    errorSummary?: string;
  };
}

function findDefaultAdminUser(): StoredUser {
  const rootAdmin = db.users.find(
    (u) => u.email === FIRST_ADMIN_EMAIL && u.role === 'Admin' && u.approved
  );
  if (rootAdmin) return rootAdmin;
  const anyAdmin = db.users.find((u) => u.role === 'Admin' && u.approved);
  if (anyAdmin) return anyAdmin;
  return db.users[0];
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = header.slice(7).trim();
  const verified = verifyToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const user = db.users.find((u) => u.id === verified.uid);
  if (!user || !user.approved) {
    res.status(403).json({ error: 'Account access is not approved.' });
    return;
  }
  req.authUser = user;
  req.authActorLabel = user.email;
  next();
}

function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const user = req.authUser;
    if (!user || !roles.includes(user.role)) {
      res.status(403).json({ error: 'Insufficient role permissions for this action.' });
      return;
    }
    next();
  };
}

function canReadRecord(user: StoredUser, record: BaseRecord): boolean {
  return user.role === 'Admin' || user.role === 'Manager' || record.ownerId === user.id;
}

function canWriteRecord(user: StoredUser, record: BaseRecord): boolean {
  return user.role === 'Admin' || user.role === 'Manager' || record.ownerId === user.id;
}

function scopeRecords<T extends BaseRecord>(user: StoredUser, items: T[]): T[] {
  if (user.role === 'Admin' || user.role === 'Manager') return items;
  return items.filter((item) => item.ownerId === user.id);
}

function resolveOwnerId(user: StoredUser, requestedOwnerId: unknown): string {
  if ((user.role === 'Admin' || user.role === 'Manager') && typeof requestedOwnerId === 'string') {
    const found = db.users.find((u) => u.id === requestedOwnerId && u.approved);
    if (found) return found.id;
  }
  return user.id;
}

function validateIdParam(req: Request, res: Response): string | null {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!raw || !ID_RE.test(raw)) {
    res.status(400).json({ error: 'Invalid record identifier.' });
    return null;
  }
  return raw;
}

type DateRangeKey = 'all' | 'last-30' | 'last-90' | 'this-quarter' | 'ytd' | 'custom';

interface ParsedDateRange {
  key: DateRangeKey;
  label: string;
  from?: string; // YYYY-MM-DD (IST)
  to?: string;   // YYYY-MM-DD (IST)
  startMs: number | null;
  endMs: number | null;
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function istDayStartMs(dateStr: string): number | null {
  if (!DATE_ONLY_RE.test(dateStr)) return null;
  const ms = Date.parse(`${dateStr}T00:00:00.000+05:30`);
  return Number.isNaN(ms) ? null : ms;
}

function istDayEndMs(dateStr: string): number | null {
  if (!DATE_ONLY_RE.test(dateStr)) return null;
  const ms = Date.parse(`${dateStr}T23:59:59.999+05:30`);
  return Number.isNaN(ms) ? null : ms;
}

function parseDateRange(
  rawRange: unknown,
  rawFrom?: unknown,
  rawTo?: unknown
): ParsedDateRange {
  const keyCandidate = cleanString(rawRange, 24) as DateRangeKey;
  const validKeys: DateRangeKey[] = ['all', 'last-30', 'last-90', 'this-quarter', 'ytd', 'custom'];
  const key: DateRangeKey = validKeys.includes(keyCandidate) ? keyCandidate : 'all';

  const now = Date.now();
  const todayIST = getISTDayKey(new Date(now));
  const [curYear, curMonth] = todayIST.split('-').map(Number);

  if (key === 'last-30') {
    const startDate = getISTDayKey(new Date(now - 29 * 86400000));
    return {
      key,
      label: 'Last 30 Days',
      from: startDate,
      to: todayIST,
      startMs: istDayStartMs(startDate),
      endMs: istDayEndMs(todayIST),
    };
  }
  if (key === 'last-90') {
    const startDate = getISTDayKey(new Date(now - 89 * 86400000));
    return {
      key,
      label: 'Last 90 Days',
      from: startDate,
      to: todayIST,
      startMs: istDayStartMs(startDate),
      endMs: istDayEndMs(todayIST),
    };
  }
  if (key === 'this-quarter') {
    const qStartMonth = Math.floor((curMonth - 1) / 3) * 3 + 1;
    const startDate = `${curYear}-${String(qStartMonth).padStart(2, '0')}-01`;
    const qNum = Math.floor((curMonth - 1) / 3) + 1;
    return {
      key,
      label: `This Quarter (Q${qNum} ${curYear})`,
      from: startDate,
      to: todayIST,
      startMs: istDayStartMs(startDate),
      endMs: istDayEndMs(todayIST),
    };
  }
  if (key === 'ytd') {
    const startDate = `${curYear}-01-01`;
    return {
      key,
      label: `Year to Date (${curYear})`,
      from: startDate,
      to: todayIST,
      startMs: istDayStartMs(startDate),
      endMs: istDayEndMs(todayIST),
    };
  }
  if (key === 'custom') {
    const fromStr = cleanString(rawFrom, 20);
    const toStr = cleanString(rawTo, 20);
    const startMs = fromStr ? istDayStartMs(fromStr) : null;
    const endMs = toStr ? istDayEndMs(toStr) : null;
    if (startMs !== null && endMs !== null && startMs > endMs) {
      return {
        key: 'custom',
        label: `${toStr} to ${fromStr}`,
        from: toStr,
        to: fromStr,
        startMs: istDayStartMs(toStr),
        endMs: istDayEndMs(fromStr),
      };
    }
    const label =
      fromStr && toStr
        ? `${fromStr} to ${toStr}`
        : fromStr
        ? `From ${fromStr}`
        : toStr
        ? `Through ${toStr}`
        : 'All Time';
    return {
      key: startMs !== null || endMs !== null ? 'custom' : 'all',
      label,
      from: startMs !== null ? fromStr : undefined,
      to: endMs !== null ? toStr : undefined,
      startMs,
      endMs,
    };
  }

  return {
    key: 'all',
    label: 'All Time',
    startMs: null,
    endMs: null,
  };
}

function isDateInRange(value: string | undefined | null, range: ParsedDateRange): boolean {
  if (range.startMs === null && range.endMs === null) return true;
  if (!value) return false;
  const trimmed = value.trim();
  let ms: number;
  if (DATE_ONLY_RE.test(trimmed)) {
    ms = Date.parse(`${trimmed}T12:00:00.000+05:30`);
  } else {
    ms = new Date(trimmed).getTime();
  }
  if (Number.isNaN(ms)) return false;
  if (range.startMs !== null && ms < range.startMs) return false;
  if (range.endMs !== null && ms > range.endMs) return false;
  return true;
}

function getMonthsForRange(range: ParsedDateRange): string[] {
  const now = new Date();
  const currentMonthKey = getISTMonthKey(now);
  const [curYear, curMonth] = currentMonthKey.split('-').map(Number);

  let startYm: string;
  let endYm = currentMonthKey;

  if (range.key === 'ytd') {
    startYm = `${curYear}-01`;
  } else if (range.key === 'this-quarter') {
    const qStartMonth = Math.floor((curMonth - 1) / 3) * 3 + 1;
    startYm = `${curYear}-${String(qStartMonth).padStart(2, '0')}`;
  } else if (range.key === 'custom' && range.from) {
    startYm = range.from.slice(0, 7);
    if (range.to) endYm = range.to.slice(0, 7);
  } else if (range.key === 'last-30') {
    return getRecentMonths(2);
  } else if (range.key === 'last-90') {
    return getRecentMonths(4);
  } else {
    return getRecentMonths(6);
  }

  const [sy, sm] = startYm.split('-').map(Number);
  const [ey, em] = endYm.split('-').map(Number);
  if (!sy || !sm || !ey || !em) return getRecentMonths(6);

  const months: string[] = [];
  let y = sy;
  let m = sm;
  let guard = 0;
  while ((y < ey || (y === ey && m <= em)) && guard < 24) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    guard += 1;
  }
  if (months.length === 0) return getRecentMonths(6);
  return months.length > 12 ? months.slice(months.length - 12) : months;
}

function isInReportRange(iso: string, range: string): boolean {
  return isDateInRange(iso, parseDateRange(range));
}

// ── ExcelJS Formatting & Formula-Injection Protection Helpers ───────────────
function isFormulaLike(text: string): boolean {
  return /^[=+\-@\t\r]/.test(text);
}

function setSafeTextCell(
  cell: ExcelJS.Cell,
  value: string | undefined | null,
  forceTextFormat = false
): void {
  const str = value === undefined || value === null ? '' : String(value);
  cell.value = str;
  if (forceTextFormat || isFormulaLike(str)) {
    cell.numFmt = '@';
  }
  cell.alignment = { vertical: 'middle', wrapText: false };
}

function setInrCurrencyCell(cell: ExcelJS.Cell, value: number | undefined | null): void {
  if (value === undefined || value === null || !Number.isFinite(Number(value))) {
    cell.value = '';
    return;
  }
  cell.value = Number(value);
  cell.numFmt = '"₹"#,##,##0';
  cell.alignment = { vertical: 'middle', horizontal: 'right' };
}

function toExcelISTDate(input: string | undefined | null, dateOnly = false): Date | null {
  if (!input) return null;
  const trimmed = String(input).trim();
  if (!trimmed) return null;
  if (DATE_ONLY_RE.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return null;
  const shifted = new Date(dt.getTime() + IST_OFFSET_MS);
  if (dateOnly) {
    return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
  }
  return new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
      shifted.getUTCHours(),
      shifted.getUTCMinutes()
    )
  );
}

function setISTDateCell(cell: ExcelJS.Cell, input: string | undefined | null, includeTime = false): void {
  const d = toExcelISTDate(input, !includeTime);
  if (!d) {
    cell.value = '';
    return;
  }
  cell.value = d;
  cell.numFmt = includeTime ? 'dd-mmm-yyyy hh:mm' : 'dd-mmm-yyyy';
  cell.alignment = { vertical: 'middle', horizontal: 'left' };
}

function styleSheetHeaderRow(sheet: ExcelJS.Worksheet, columnCount: number): void {
  const headerRow = sheet.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell({ includeEmpty: false }, (cell) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0037B0' },
    };
    cell.font = {
      name: 'Calibri',
      size: 11,
      bold: true,
      color: { argb: 'FFFFFFFF' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF002D90' } },
      bottom: { style: 'thin', color: { argb: 'FF002D90' } },
      left: { style: 'thin', color: { argb: 'FF1D4ED8' } },
      right: { style: 'thin', color: { argb: 'FF1D4ED8' } },
    };
  });

  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  if (columnCount > 0) {
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: columnCount },
    };
  }
}

function styleDataRowBorders(row: ExcelJS.Row, rowIndex: number): void {
  const isEven = rowIndex % 2 === 0;
  row.height = 20;
  row.eachCell({ includeEmpty: true }, (cell) => {
    if (isEven) {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF8F9FC' },
      };
    }
    cell.font = {
      name: 'Calibri',
      size: 10,
      color: { argb: 'FF191B23' },
    };
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FFE2E1ED' } },
    };
  });
}

function getConvertedLeadIds(): Set<string> {
  const set = new Set<string>();
  for (const act of db.activities) {
    if (act.relatedType === 'lead' && act.title.startsWith('Lead converted')) {
      set.add(act.relatedId);
    }
  }
  return set;
}

function buildLeadsSheet(
  wb: ExcelJS.Workbook,
  rows: LeadRecord[],
  ownerNames: Record<string, string>,
  convertedIds: Set<string>
): void {
  const sheet = wb.addWorksheet('Leads');
  const headers = [
    'Lead ID',
    'External ID',
    'Name',
    'Company',
    'Role',
    'Phone',
    'Email',
    'Location',
    'Source',
    'Status',
    'Converted',
    'Estimated Value (INR)',
    'Owner',
    'Notes',
    'Created (IST)',
    'Updated (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((l, idx) => {
    const row = sheet.addRow([]);
    const isConverted = Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedIds.has(l.id);
    setSafeTextCell(row.getCell(1), l.id, true);
    setSafeTextCell(row.getCell(2), l.externalId || '', true);
    setSafeTextCell(row.getCell(3), l.name);
    setSafeTextCell(row.getCell(4), l.company);
    setSafeTextCell(row.getCell(5), l.role);
    setSafeTextCell(row.getCell(6), l.phone, true);
    setSafeTextCell(row.getCell(7), l.email);
    setSafeTextCell(row.getCell(8), l.location);
    setSafeTextCell(row.getCell(9), l.sourceLabel || l.source);
    setSafeTextCell(row.getCell(10), l.status);
    setSafeTextCell(row.getCell(11), isConverted ? 'Yes' : 'No');
    setInrCurrencyCell(row.getCell(12), l.value);
    setSafeTextCell(row.getCell(13), ownerNames[l.ownerId] || l.ownerId);
    setSafeTextCell(row.getCell(14), l.notes || '');
    setISTDateCell(row.getCell(15), l.createdAt, true);
    setISTDateCell(row.getCell(16), l.updatedAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  const widths = [16, 18, 22, 24, 18, 18, 26, 18, 18, 14, 12, 20, 20, 32, 20, 20];
  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

function buildContactsSheet(
  wb: ExcelJS.Workbook,
  rows: ContactRecord[],
  ownerNames: Record<string, string>
): void {
  const sheet = wb.addWorksheet('Contacts');
  const headers = [
    'Contact ID',
    'Name',
    'Company',
    'Title / Role',
    'Email',
    'Phone',
    'Location',
    'Source',
    'Status',
    'Owner',
    'Created (IST)',
    'Updated (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((c, idx) => {
    const row = sheet.addRow([]);
    setSafeTextCell(row.getCell(1), c.id, true);
    setSafeTextCell(row.getCell(2), c.name);
    setSafeTextCell(row.getCell(3), c.companyName);
    setSafeTextCell(row.getCell(4), c.role);
    setSafeTextCell(row.getCell(5), c.email);
    setSafeTextCell(row.getCell(6), c.phone, true);
    setSafeTextCell(row.getCell(7), c.location);
    setSafeTextCell(row.getCell(8), c.source);
    setSafeTextCell(row.getCell(9), c.status);
    setSafeTextCell(row.getCell(10), ownerNames[c.ownerId] || c.ownerId);
    setISTDateCell(row.getCell(11), c.createdAt, true);
    setISTDateCell(row.getCell(12), c.updatedAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  const widths = [16, 22, 24, 20, 26, 18, 18, 18, 14, 20, 20, 20];
  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

function buildCompaniesSheet(
  wb: ExcelJS.Workbook,
  rows: CompanyRecord[],
  ownerNames: Record<string, string>
): void {
  const sheet = wb.addWorksheet('Companies');
  const headers = [
    'Company ID',
    'Name',
    'Industry',
    'Tier',
    'Employees',
    'Annual Revenue (INR)',
    'Location',
    'Website',
    'Owner',
    'Created (IST)',
    'Updated (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((co, idx) => {
    const row = sheet.addRow([]);
    setSafeTextCell(row.getCell(1), co.id, true);
    setSafeTextCell(row.getCell(2), co.name);
    setSafeTextCell(row.getCell(3), co.industry);
    setSafeTextCell(row.getCell(4), co.tier);
    const empCell = row.getCell(5);
    empCell.value = Number.isFinite(co.employees) ? co.employees : 0;
    empCell.numFmt = '#,##0';
    empCell.alignment = { vertical: 'middle', horizontal: 'right' };
    setInrCurrencyCell(row.getCell(6), co.annualRevenue);
    setSafeTextCell(row.getCell(7), co.location);
    setSafeTextCell(row.getCell(8), co.website);
    setSafeTextCell(row.getCell(9), ownerNames[co.ownerId] || co.ownerId);
    setISTDateCell(row.getCell(10), co.createdAt, true);
    setISTDateCell(row.getCell(11), co.updatedAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  const widths = [16, 26, 18, 14, 12, 22, 18, 28, 20, 20, 20];
  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

function buildDealsSheet(
  wb: ExcelJS.Workbook,
  rows: DealRecord[],
  ownerNames: Record<string, string>
): void {
  const sheet = wb.addWorksheet('Deals');
  const headers = [
    'Deal ID',
    'Title',
    'Company',
    'Stage',
    'Value (INR)',
    'Close Date (IST)',
    'Owner',
    'Created (IST)',
    'Updated (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((d, idx) => {
    const row = sheet.addRow([]);
    setSafeTextCell(row.getCell(1), d.id, true);
    setSafeTextCell(row.getCell(2), d.title);
    setSafeTextCell(row.getCell(3), d.companyName);
    setSafeTextCell(row.getCell(4), d.stage);
    setInrCurrencyCell(row.getCell(5), d.value);
    setISTDateCell(row.getCell(6), d.closeDate, false);
    setSafeTextCell(row.getCell(7), ownerNames[d.ownerId] || d.ownerId);
    setISTDateCell(row.getCell(8), d.createdAt, true);
    setISTDateCell(row.getCell(9), d.updatedAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  const widths = [16, 28, 24, 14, 20, 16, 20, 20, 20];
  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

function buildTasksSheet(
  wb: ExcelJS.Workbook,
  rows: TaskRecord[],
  ownerNames: Record<string, string>
): void {
  const sheet = wb.addWorksheet('Tasks');
  const headers = [
    'Task ID',
    'Title',
    'Status',
    'Due Date & Time (IST)',
    'Related To',
    'Owner',
    'Created (IST)',
    'Updated (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((t, idx) => {
    const row = sheet.addRow([]);
    setSafeTextCell(row.getCell(1), t.id, true);
    setSafeTextCell(row.getCell(2), t.title);
    setSafeTextCell(row.getCell(3), t.status === 'completed' ? 'Completed' : 'Open');
    setISTDateCell(row.getCell(4), t.dueAt, true);
    setSafeTextCell(row.getCell(5), t.relatedLabel || '');
    setSafeTextCell(row.getCell(6), ownerNames[t.ownerId] || t.ownerId);
    setISTDateCell(row.getCell(7), t.createdAt, true);
    setISTDateCell(row.getCell(8), t.updatedAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  const widths = [16, 34, 14, 22, 24, 20, 20, 20];
  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

function buildActivitiesSheet(
  wb: ExcelJS.Workbook,
  rows: ActivityRecord[],
  ownerNames: Record<string, string>
): void {
  const sheet = wb.addWorksheet('Activities');
  const headers = [
    'Activity ID',
    'Type',
    'Title',
    'Details',
    'Related Type',
    'Related Record',
    'Owner',
    'Occurred (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((a, idx) => {
    const row = sheet.addRow([]);
    setSafeTextCell(row.getCell(1), a.id, true);
    setSafeTextCell(row.getCell(2), a.type);
    setSafeTextCell(row.getCell(3), a.title);
    setSafeTextCell(row.getCell(4), a.body);
    setSafeTextCell(row.getCell(5), a.relatedType);
    setSafeTextCell(row.getCell(6), a.relatedLabel || a.relatedId);
    setSafeTextCell(row.getCell(7), ownerNames[a.ownerId] || a.ownerId);
    setISTDateCell(row.getCell(8), a.occurredAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  const widths = [16, 14, 28, 40, 14, 24, 20, 20];
  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

function buildSummarySheet(
  wb: ExcelJS.Workbook,
  params: {
    user: StoredUser;
    range: ParsedDateRange;
    leads: LeadRecord[];
    contacts: ContactRecord[];
    companies: CompanyRecord[];
    deals: DealRecord[];
    tasks: TaskRecord[];
    activities: ActivityRecord[];
    convertedIds: Set<string>;
  }
): void {
  const { user, range, leads, contacts, companies, deals, tasks, activities, convertedIds } = params;
  const sheet = wb.addWorksheet('Summary');
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  // Title banner
  sheet.mergeCells('A1:D1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = 'Meridian CRM — Executive Summary Report';
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0037B0' },
  };
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  sheet.getRow(1).height = 28;

  const metaRows: Array<[string, string | Date, boolean?]> = [
    ['Generated At (IST)', toExcelISTDate(nowIso(), false) || nowIso(), true],
    ['Generated By', `${user.name} (${user.role})`, false],
    ['Access Scope', user.role === 'Sales' ? 'Owned Records Only' : 'All Workspace Records', false],
    ['Date Range', range.label, false],
    ['Currency / Timezone', 'INR (₹) / Asia/Kolkata (IST)', false],
  ];

  metaRows.forEach(([label, val], idx) => {
    const r = sheet.getRow(idx + 2);
    setSafeTextCell(r.getCell(1), label);
    r.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF434655' } };
    if (val instanceof Date) {
      r.getCell(2).value = val;
      r.getCell(2).numFmt = 'dd-mmm-yyyy hh:mm';
    } else {
      setSafeTextCell(r.getCell(2), val);
    }
    r.height = 19;
  });

  // KPI Table
  const kpiHeaderRowIdx = 8;
  const kpiHeader = sheet.getRow(kpiHeaderRowIdx);
  ['Metric', 'Value', 'Definition / Notes', 'Module'].forEach((h, i) => {
    const c = kpiHeader.getCell(i + 1);
    c.value = h;
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0037B0' } };
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    c.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  kpiHeader.height = 22;

  const convertedLeads = leads.filter(
    (l) => Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedIds.has(l.id)
  ).length;
  const conversionRate = leads.length > 0 ? convertedLeads / leads.length : 0;
  const openDeals = deals.filter((d) => d.stage !== 'Won' && d.stage !== 'Lost');
  const wonDeals = deals.filter((d) => d.stage === 'Won');
  const lostDeals = deals.filter((d) => d.stage === 'Lost');
  const pipelineValue = openDeals.reduce((sum, d) => sum + d.value, 0);
  const wonRevenue = wonDeals.reduce((sum, d) => sum + d.value, 0);
  const openTasksCount = tasks.filter((t) => t.status === 'open').length;

  const kpiRows: Array<{ label: string; value: number; format: 'int' | 'inr' | 'pct'; note: string; mod: string }> = [
    { label: 'Total Leads', value: leads.length, format: 'int', note: 'Leads matching selected date range', mod: 'Leads' },
    { label: 'Converted Leads', value: convertedLeads, format: 'int', note: 'Leads converted via Convert Lead workflow', mod: 'Leads' },
    { label: 'Conversion Rate', value: conversionRate, format: 'pct', note: 'Converted leads / total leads', mod: 'Leads' },
    { label: 'Open Deals', value: openDeals.length, format: 'int', note: 'Deals not in Won or Lost stage', mod: 'Deals' },
    { label: 'Pipeline Value (INR)', value: pipelineValue, format: 'inr', note: 'Total value of deals not Won or Lost', mod: 'Deals' },
    { label: 'Won Deals', value: wonDeals.length, format: 'int', note: 'Closed-won deals', mod: 'Deals' },
    { label: 'Won Revenue (INR)', value: wonRevenue, format: 'inr', note: 'Total value of Won deals', mod: 'Deals' },
    { label: 'Lost Deals', value: lostDeals.length, format: 'int', note: 'Closed-lost deals', mod: 'Deals' },
    { label: 'Contacts', value: contacts.length, format: 'int', note: 'Active CRM contacts', mod: 'Contacts' },
    { label: 'Companies', value: companies.length, format: 'int', note: 'Account records', mod: 'Companies' },
    { label: 'Open Tasks', value: openTasksCount, format: 'int', note: `${tasks.length} total tasks`, mod: 'Tasks' },
    { label: 'Activities Logged', value: activities.length, format: 'int', note: 'Calls, emails, meetings, notes & stage changes', mod: 'Activities' },
  ];

  kpiRows.forEach((k, idx) => {
    const r = sheet.getRow(kpiHeaderRowIdx + 1 + idx);
    setSafeTextCell(r.getCell(1), k.label);
    const valCell = r.getCell(2);
    if (k.format === 'inr') {
      setInrCurrencyCell(valCell, k.value);
    } else if (k.format === 'pct') {
      valCell.value = k.value;
      valCell.numFmt = '0.0%';
      valCell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else {
      valCell.value = k.value;
      valCell.numFmt = '#,##0';
      valCell.alignment = { vertical: 'middle', horizontal: 'right' };
    }
    setSafeTextCell(r.getCell(3), k.note);
    setSafeTextCell(r.getCell(4), k.mod);
    styleDataRowBorders(r, idx + 2);
  });

  // Deals by Stage breakdown
  const stageHeaderIdx = kpiHeaderRowIdx + kpiRows.length + 2;
  const stageHeader = sheet.getRow(stageHeaderIdx);
  ['Deal Stage', 'Deal Count', 'Stage Value (INR)', 'Share of Deals'].forEach((h, i) => {
    const c = stageHeader.getCell(i + 1);
    c.value = h;
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0037B0' } };
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    c.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  stageHeader.height = 22;

  const stagesList: DealStage[] = ['New', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost'];
  stagesList.forEach((stage, idx) => {
    const stageDeals = deals.filter((d) => d.stage === stage);
    const totalVal = stageDeals.reduce((s, d) => s + d.value, 0);
    const r = sheet.getRow(stageHeaderIdx + 1 + idx);
    setSafeTextCell(r.getCell(1), stage);
    r.getCell(2).value = stageDeals.length;
    r.getCell(2).numFmt = '#,##0';
    r.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };
    setInrCurrencyCell(r.getCell(3), totalVal);
    r.getCell(4).value = deals.length > 0 ? stageDeals.length / deals.length : 0;
    r.getCell(4).numFmt = '0.0%';
    r.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };
    styleDataRowBorders(r, idx + 2);
  });

  // Leads by Source breakdown
  const sourceHeaderIdx = stageHeaderIdx + stagesList.length + 2;
  const sourceHeader = sheet.getRow(sourceHeaderIdx);
  ['Lead Source', 'Lead Count', 'Converted', 'Conversion Rate'].forEach((h, i) => {
    const c = sourceHeader.getCell(i + 1);
    c.value = h;
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0037B0' } };
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    c.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  sourceHeader.height = 22;

  const sourceList: LeadSource[] = [
    'Inbound Web',
    'Outbound SDR',
    'Partner Referral',
    'Events & Webinars',
  ];
  sourceList.forEach((source, idx) => {
    const srcLeads = leads.filter((l) => l.source === source);
    const srcConv = srcLeads.filter(
      (l) => Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedIds.has(l.id)
    ).length;
    const r = sheet.getRow(sourceHeaderIdx + 1 + idx);
    setSafeTextCell(r.getCell(1), source);
    r.getCell(2).value = srcLeads.length;
    r.getCell(2).numFmt = '#,##0';
    r.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };
    r.getCell(3).value = srcConv;
    r.getCell(3).numFmt = '#,##0';
    r.getCell(3).alignment = { vertical: 'middle', horizontal: 'right' };
    r.getCell(4).value = srcLeads.length > 0 ? srcConv / srcLeads.length : 0;
    r.getCell(4).numFmt = '0.0%';
    r.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };
    styleDataRowBorders(r, idx + 2);
  });

  sheet.getColumn(1).width = 26;
  sheet.getColumn(2).width = 22;
  sheet.getColumn(3).width = 38;
  sheet.getColumn(4).width = 18;
}

async function sendWorkbook(
  res: Response,
  wb: ExcelJS.Workbook,
  filename: string
): Promise<void> {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const buffer = await wb.xlsx.writeBuffer();
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(Buffer.from(buffer));
}

function pushApiLog(entry: Omit<ApiLogEntry, 'id' | 'timestamp'>): void {
  db.apiLogs.unshift({
    id: makeId('log'),
    timestamp: nowIso(),
    ...entry,
  });
  if (db.apiLogs.length > MAX_STORED_API_LOGS) {
    db.apiLogs.length = MAX_STORED_API_LOGS;
  }
  try {
    saveDb(db);
  } catch (err) {
    console.error('Failed to persist API log:', err);
  }
}

function buildOwnerNameMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const u of db.users) {
    map[u.id] = u.name;
  }
  return map;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  if (!USE_NEON && !SESSION_SECRET) {
    SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  }

  // Load fresh data from Neon before each API request and make sure writes made
  // while handling it are committed before the response is sent.
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    if (!USE_NEON) return next();
    const originalEnd = res.end.bind(res) as (...args: unknown[]) => Response;
    (res as unknown as { end: (...args: unknown[]) => Response }).end = (...args: unknown[]) => {
      pendingWrite
        .catch(() => undefined)
        .finally(() => originalEnd(...args));
      return res;
    };
    hydrateDbFromNeon()
      .then(() => next())
      .catch((err) => {
        console.error('Failed to load CRM data from Neon:', err);
        res.status(503).json({ error: 'Database unavailable. Please try again shortly.' });
      });
  });

  // Allow larger JSON payloads specifically for batch lead ingestion (up to 500 leads)
  app.use('/api/v1/leads', express.json({ limit: '2mb' }));
  app.use(express.json({ limit: '256kb' }));

  // Basic request security headers (avoid X-Frame-Options because AI Studio runs in iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Record real API request logs persisted for the Admin API Log page
  app.use('/api', (req: AuthedRequest, res: Response, next: NextFunction) => {
    const start = Date.now();
    const rawPath = (req.originalUrl || `${req.baseUrl}${req.path}`).split('?')[0];
    const reqPath = req.path;
    res.on('finish', () => {
      const isV1 = rawPath.startsWith('/api/v1/');
      if (
        !isV1 &&
        (reqPath === '/health' ||
          reqPath === '/api-logs' ||
          reqPath === '/auth/bootstrap-status' ||
          reqPath === '/dashboard')
      ) {
        return;
      }
      pushApiLog({
        method: req.method,
        endpoint: rawPath,
        status: res.statusCode,
        latencyMs: Date.now() - start,
        actor: req.authActorLabel || (isV1 ? 'Unauthenticated' : 'Anonymous'),
        channel: isV1 ? 'v1-api' : req.apiLogMeta?.channel || 'internal',
        totalCount: req.apiLogMeta?.totalCount,
        createdCount: req.apiLogMeta?.createdCount,
        updatedCount: req.apiLogMeta?.updatedCount,
        rejectedCount: req.apiLogMeta?.rejectedCount,
        errorSummary: req.apiLogMeta?.errorSummary,
      });
    });
    next();
  });

  // Handle malformed JSON bodies cleanly as 400
  app.use((err: Error & { status?: number; type?: string }, req: AuthedRequest, res: Response, next: NextFunction) => {
    if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'status' in err && err.status === 400)) {
      req.apiLogMeta = { errorSummary: 'Invalid JSON request body.' };
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    if (err?.type === 'entity.too.large') {
      req.apiLogMeta = { errorSummary: 'Payload exceeds maximum size limit.' };
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    next(err);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, currency: 'INR', timezone: 'Asia/Kolkata' });
  });

  // ── Public Auth Bootstrap & Sign-In Routes ────────────────────────────────
  app.get('/api/auth/bootstrap-status', (_req, res) => {
    const admin = db.users.find((u) => u.email === FIRST_ADMIN_EMAIL);
    res.json({
      adminEmail: FIRST_ADMIN_EMAIL,
      adminClaimed: Boolean(admin?.passwordHash) || Boolean(ENV_ADMIN_PASSCODE),
      envPasscodeConfigured: Boolean(ENV_ADMIN_PASSCODE),
      authMode: 'local-email-password',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    });
  });

  app.post('/api/auth/claim-account', (req, res) => {
    const rate = checkRateLimit(`auth-claim:${getClientIp(req)}`, 20, 60 * 1000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(Math.ceil(rate.resetMs / 1000)));
      res.status(429).json({ error: 'Too many activation attempts. Please wait a minute.' });
      return;
    }
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = cleanString(req.body?.name, 80);

    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }

    const user = db.users.find((u) => u.email === email);
    if (!user || !user.approved) {
      res.status(403).json({
        error: 'Only emails approved by an Admin can activate an account.',
      });
      return;
    }
    if (user.email === FIRST_ADMIN_EMAIL && ENV_ADMIN_PASSCODE) {
      res.status(409).json({
        error: 'Admin passcode is configured by the environment. Please sign in directly.',
      });
      return;
    }
    if (user.passwordHash) {
      res.status(409).json({
        error: 'This account has already been activated. Please sign in.',
      });
      return;
    }

    user.passwordHash = hashPassword(password);
    if (name) user.name = name;
    user.updatedAt = nowIso();
    saveDb(db);

    const token = signToken(user.id);
    res.status(200).json({ token, user: sanitizeUser(user) });
  });

  app.post('/api/auth/login', (req, res) => {
    const rate = checkRateLimit(`auth-login:${getClientIp(req)}`, 30, 60 * 1000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(Math.ceil(rate.resetMs / 1000)));
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute.' });
      return;
    }
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!EMAIL_RE.test(email) || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = db.users.find((u) => u.email === email);
    if (!user || !user.approved) {
      res.status(403).json({
        error: 'Access denied. Only emails approved by an Admin can enter.',
      });
      return;
    }

    if (user.email === FIRST_ADMIN_EMAIL && ENV_ADMIN_PASSCODE) {
      if (!constantTimeStringEqual(password, ENV_ADMIN_PASSCODE)) {
        res.status(401).json({ error: 'Invalid credentials.' });
        return;
      }
    } else {
      if (!user.passwordHash) {
        res.status(409).json({
          error: 'Account not activated yet. Use Activate Account to set your password.',
          needsActivation: true,
        });
        return;
      }
      if (!verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
    }

    const token = signToken(user.id);
    res.json({ token, user: sanitizeUser(user) });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: sanitizeUser(req.authUser!) });
  });

  // ── Directory of team owners (Admin & Manager full list; Sales gets only self) ──
  app.get('/api/owners', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const list =
      user.role === 'Admin' || user.role === 'Manager'
        ? db.users.filter((u) => u.approved).map((u) => ({ id: u.id, name: u.name, role: u.role }))
        : [{ id: user.id, name: user.name, role: user.role }];
    res.json({ owners: list });
  });

  // ── Dashboard (Role-scoped KPIs, Monthly Revenue, Funnel, Sources, Today Tasks) ──
  app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const range = parseDateRange(req.query.range, req.query.from, req.query.to);

    const allLeads = scopeRecords(user, db.leads);
    const allDeals = scopeRecords(user, db.deals);
    const allContacts = scopeRecords(user, db.contacts);
    const allCompanies = scopeRecords(user, db.companies);
    const allTasks = scopeRecords(user, db.tasks);

    const leads = allLeads.filter((l) => isDateInRange(l.createdAt, range));
    const deals = allDeals.filter((d) => isDateInRange(d.createdAt, range));
    const contacts = allContacts.filter((c) => isDateInRange(c.createdAt, range));
    const companies = allCompanies.filter((c) => isDateInRange(c.createdAt, range));

    const openDealsList = deals.filter((d) => d.stage !== 'Won' && d.stage !== 'Lost');
    const wonDealsInRange = allDeals.filter(
      (d) => d.stage === 'Won' && isDateInRange(d.closeDate || d.updatedAt, range)
    );
    const lostDealsInRange = allDeals.filter(
      (d) => d.stage === 'Lost' && isDateInRange(d.closeDate || d.updatedAt, range)
    );

    const pipelineValue = openDealsList.reduce((acc, d) => acc + d.value, 0);
    const wonRevenue = wonDealsInRange.reduce((acc, d) => acc + d.value, 0);

    // Conversion Rate = converted leads / total leads (within selected date range)
    const convertedLeadIds = getConvertedLeadIds();
    const convertedLeads = leads.filter(
      (l) => Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedLeadIds.has(l.id)
    ).length;
    const conversionRate =
      leads.length > 0 ? Math.round((convertedLeads / leads.length) * 1000) / 10 : 0;

    // Secondary deal win rate
    const closedTotal = wonDealsInRange.length + lostDealsInRange.length;
    const winRate =
      closedTotal > 0 ? Math.round((wonDealsInRange.length / closedTotal) * 1000) / 10 : 0;

    const months = getMonthsForRange(range);
    const monthlyMap = new Map<string, number>();
    months.forEach((m) => monthlyMap.set(m, 0));
    wonDealsInRange.forEach((d) => {
      const key = getISTMonthKey(d.closeDate || d.updatedAt);
      if (monthlyMap.has(key)) {
        monthlyMap.set(key, (monthlyMap.get(key) || 0) + d.value);
      }
    });
    const monthlyRevenue = months.map((m) => ({
      month: m,
      label: formatISTMonthLabel(m),
      value: monthlyMap.get(m) || 0,
    }));

    const stageOrder: Array<{ stage: string; count: number }> = [
      { stage: 'New', count: deals.filter((d) => d.stage === 'New').length },
      { stage: 'Qualified', count: deals.filter((d) => d.stage === 'Qualified').length },
      { stage: 'Proposal', count: deals.filter((d) => d.stage === 'Proposal').length },
      { stage: 'Negotiation', count: deals.filter((d) => d.stage === 'Negotiation').length },
      { stage: 'Won', count: deals.filter((d) => d.stage === 'Won').length },
      { stage: 'Lost', count: deals.filter((d) => d.stage === 'Lost').length },
    ];
    const maxStageCount = Math.max(1, ...stageOrder.map((s) => s.count));
    const funnel = stageOrder.map((s) => ({
      stage: s.stage,
      count: s.count,
      percent: deals.length > 0 ? Math.round((s.count / maxStageCount) * 100) : 0,
    }));

    const sourceList: LeadSource[] = [
      'Inbound Web',
      'Outbound SDR',
      'Partner Referral',
      'Events & Webinars',
    ];
    const leadsBySource = sourceList.map((source) => {
      const count = leads.filter((l) => l.source === source).length;
      const percent = leads.length > 0 ? Math.round((count / leads.length) * 100) : 0;
      return { source, count, percent };
    });

    const todayKey = getISTDayKey(new Date());
    const tasksDueToday = allTasks
      .filter((t) => getISTDayKey(t.dueAt) === todayKey)
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
      .slice(0, 8);
    const openTasks = allTasks.filter((t) => t.status === 'open').length;

    res.json({
      range: {
        key: range.key,
        label: range.label,
        from: range.from,
        to: range.to,
      },
      metrics: {
        totalLeads: leads.length,
        convertedLeads,
        openDeals: openDealsList.length,
        lostDeals: lostDealsInRange.length,
        pipelineValue,
        wonRevenue,
        conversionRate,
        winRate,
        openTasks,
        totalContacts: contacts.length,
        totalCompanies: companies.length,
      },
      monthlyRevenue,
      funnel,
      leadsBySource,
      tasksDueToday,
      ownerNames: buildOwnerNameMap(),
    });
  });

  // ── Global Search (Role-scoped) ───────────────────────────────────────────
  app.get('/api/search', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const q = cleanString(req.query.q, 100).toLowerCase();
    if (!q) {
      res.json({ results: [] });
      return;
    }

    const results: Array<{ type: string; id: string; title: string; sub: string }> = [];

    for (const c of scopeRecords(user, db.contacts)) {
      if (
        c.name.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
      ) {
        results.push({ type: 'Contact', id: c.id, title: c.name, sub: `${c.companyName} · ${c.status}` });
      }
    }
    for (const l of scopeRecords(user, db.leads)) {
      if (
        l.name.toLowerCase().includes(q) ||
        l.company.toLowerCase().includes(q) ||
        l.email.toLowerCase().includes(q)
      ) {
        results.push({ type: 'Lead', id: l.id, title: l.name, sub: `${l.company} · ${l.status}` });
      }
    }
    for (const d of scopeRecords(user, db.deals)) {
      if (d.title.toLowerCase().includes(q) || d.companyName.toLowerCase().includes(q)) {
        results.push({
          type: 'Deal',
          id: d.id,
          title: d.title,
          sub: `${d.companyName} · ${formatINRServer(d.value)} · ${d.stage}`,
        });
      }
    }
    for (const co of scopeRecords(user, db.companies)) {
      if (co.name.toLowerCase().includes(q) || co.industry.toLowerCase().includes(q)) {
        results.push({ type: 'Company', id: co.id, title: co.name, sub: `${co.industry} · ${co.tier}` });
      }
    }

    res.json({ results: results.slice(0, 8) });
  });

  // ── Leads Collection ──────────────────────────────────────────────────────
  app.get('/api/leads', requireAuth, (req: AuthedRequest, res) => {
    const items = scopeRecords(req.authUser!, db.leads).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    res.json({ items, ownerNames: buildOwnerNameMap() });
  });

  app.post('/api/leads', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const name = cleanString(req.body?.name, 100);
    const company = cleanString(req.body?.company, 120);
    const email = normalizeEmail(req.body?.email);
    const phone = cleanString(req.body?.phone, 40);
    const role = cleanString(req.body?.role, 80) || 'Key Contact';
    const location = cleanString(req.body?.location, 100) || 'India';
    const externalId = cleanScalarString(req.body?.externalId, 100) || undefined;
    const notes = cleanString(req.body?.notes, 2000) || undefined;
    const valueRaw =
      req.body?.value !== undefined && req.body?.value !== '' ? Number(req.body.value) : undefined;
    const source = LEAD_SOURCES.has(req.body?.source) ? (req.body.source as LeadSource) : 'Inbound Web';
    const status = LEAD_STATUSES.has(req.body?.status) ? (req.body.status as LeadStatus) : 'New';

    if (!name || !company || !EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Name, company, and a valid email are required.' });
      return;
    }
    if (valueRaw !== undefined && (!Number.isFinite(valueRaw) || valueRaw < 0 || valueRaw > 1e12)) {
      res.status(400).json({ error: 'Lead value must be a non-negative INR amount.' });
      return;
    }

    const ts = nowIso();
    const record: LeadRecord = {
      id: makeId('lead'),
      ownerId: resolveOwnerId(user, req.body?.ownerId),
      externalId,
      name,
      company,
      email,
      phone,
      source,
      status,
      value: valueRaw !== undefined ? Math.round(valueRaw) : undefined,
      notes,
      location,
      role,
      createdAt: ts,
      updatedAt: ts,
    };
    db.leads.unshift(record);
    saveDb(db);
    res.status(201).json({ item: record });
  });

  app.patch('/api/leads/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const record = db.leads.find((l) => l.id === id);
    if (!record) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    const user = req.authUser!;
    if (!canWriteRecord(user, record)) {
      res.status(403).json({ error: 'You can only update leads you own.' });
      return;
    }

    const prevStatus = record.status;
    if (req.body?.name !== undefined) {
      const val = cleanString(req.body.name, 100);
      if (!val) {
        res.status(400).json({ error: 'Lead name cannot be empty.' });
        return;
      }
      record.name = val;
    }
    if (req.body?.company !== undefined) record.company = cleanString(req.body.company, 120) || record.company;
    if (req.body?.email !== undefined) {
      const val = normalizeEmail(req.body.email);
      if (val && !EMAIL_RE.test(val)) {
        res.status(400).json({ error: 'Invalid email address.' });
        return;
      }
      record.email = val;
    }
    if (req.body?.phone !== undefined) record.phone = cleanString(req.body.phone, 40);
    if (!record.email && !record.phone) {
      res.status(400).json({ error: 'Lead must have at least an email or phone number.' });
      return;
    }
    if (req.body?.externalId !== undefined) {
      record.externalId = cleanScalarString(req.body.externalId, 100) || undefined;
    }
    if (req.body?.value !== undefined) {
      if (req.body.value === '' || req.body.value === null) {
        record.value = undefined;
      } else {
        const num = Number(req.body.value);
        if (!Number.isFinite(num) || num < 0 || num > 1e12) {
          res.status(400).json({ error: 'Lead value must be a non-negative INR amount.' });
          return;
        }
        record.value = Math.round(num);
      }
    }
    if (req.body?.notes !== undefined) {
      record.notes = cleanString(req.body.notes, 2000) || undefined;
    }
    if (req.body?.location !== undefined) record.location = cleanString(req.body.location, 100);
    if (req.body?.role !== undefined) record.role = cleanString(req.body.role, 80);
    if (LEAD_SOURCES.has(req.body?.source)) record.source = req.body.source;
    if (LEAD_STATUSES.has(req.body?.status)) record.status = req.body.status;
    if (req.body?.ownerId !== undefined && (user.role === 'Admin' || user.role === 'Manager')) {
      record.ownerId = resolveOwnerId(user, req.body.ownerId);
    }
    record.updatedAt = nowIso();
    if (prevStatus !== record.status) {
      db.activities.unshift({
        id: makeId('act'),
        ownerId: user.id,
        type: 'stage_change',
        title: `Lead status changed from ${prevStatus} to ${record.status}`,
        body: `Updated for ${record.name} (${record.company}) by ${user.name}.`,
        relatedType: 'lead',
        relatedId: record.id,
        relatedLabel: record.name,
        occurredAt: record.updatedAt,
        createdAt: record.updatedAt,
        updatedAt: record.updatedAt,
      });
    }
    saveDb(db);
    res.json({ item: record });
  });

  app.get('/api/leads/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const user = req.authUser!;
    const lead = db.leads.find((l) => l.id === id);
    if (!lead) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    if (!canReadRecord(user, lead)) {
      res.status(403).json({ error: 'You do not have permission to view this lead.' });
      return;
    }
    const activities = scopeRecords(user, db.activities)
      .filter((a) => a.relatedType === 'lead' && a.relatedId === lead.id)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    res.json({ lead, activities, ownerNames: buildOwnerNameMap() });
  });

  app.delete('/api/leads/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const idx = db.leads.findIndex((l) => l.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    if (!canWriteRecord(req.authUser!, db.leads[idx])) {
      res.status(403).json({ error: 'You can only delete leads you own.' });
      return;
    }
    db.leads.splice(idx, 1);
    saveDb(db);
    res.json({ ok: true });
  });

  app.post('/api/leads/:id/convert', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const lead = db.leads.find((l) => l.id === id);
    if (!lead) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    const user = req.authUser!;
    if (!canWriteRecord(user, lead)) {
      res.status(403).json({ error: 'You can only convert leads you own.' });
      return;
    }
    const ts = nowIso();
    const companyName = cleanString(req.body?.companyName, 120) || lead.company || lead.name;
    const dealTitle = cleanString(req.body?.dealTitle, 120) || `${companyName} Opportunity`;
    const dealValueRaw = req.body?.dealValue !== undefined ? Number(req.body.dealValue) : 0;
    const dealStage: DealStage = DEAL_STAGES.has(req.body?.dealStage)
      ? (req.body.dealStage as DealStage)
      : 'Qualified';
    const rawCloseDate = cleanString(req.body?.closeDate, 20);
    const closeDate = DATE_ONLY_RE.test(rawCloseDate)
      ? rawCloseDate
      : getISTDayKey(new Date(Date.now() + 21 * 86400000));
    const createDealFlag = req.body?.createDeal !== false;

    if (!Number.isFinite(dealValueRaw) || dealValueRaw < 0 || dealValueRaw > 1e12) {
      res.status(400).json({ error: 'Deal value must be a non-negative INR amount.' });
      return;
    }

    // 1. Company (duplicate-free by normalized name within readable scope)
    let company = db.companies.find(
      (c) =>
        canReadRecord(user, c) &&
        c.name.trim().toLowerCase() === companyName.trim().toLowerCase()
    );
    let createdCompany = false;
    if (!company) {
      company = {
        id: makeId('cmp'),
        ownerId: lead.ownerId,
        name: companyName,
        industry: cleanString(req.body?.industry, 80) || 'General',
        employees: 0,
        annualRevenue: 0,
        tier: 'Growth',
        location: lead.location || 'India',
        website: '',
        createdAt: ts,
        updatedAt: ts,
      };
      db.companies.unshift(company);
      createdCompany = true;
    }

    // 2. Contact (duplicate-free by normalized email when present, otherwise by matching phone)
    const normalizedLeadEmail = lead.email.trim().toLowerCase();
    let contact = normalizedLeadEmail
      ? db.contacts.find(
          (c) =>
            canReadRecord(user, c) &&
            c.email.trim().toLowerCase() === normalizedLeadEmail
        )
      : lead.phone
      ? db.contacts.find(
          (c) => canReadRecord(user, c) && Boolean(c.phone) && phonesMatch(c.phone, lead.phone)
        )
      : undefined;
    let createdContact = false;
    if (!contact) {
      contact = {
        id: makeId('cnt'),
        ownerId: lead.ownerId,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        role: lead.role || 'Key Contact',
        location: lead.location || 'India',
        companyId: company.id,
        companyName: company.name,
        source: lead.source,
        status: 'Qualified',
        createdAt: ts,
        updatedAt: ts,
      };
      db.contacts.unshift(contact);
      createdContact = true;
    }

    // 3. Deal (duplicate-free by normalized title + companyId within readable scope)
    let deal: DealRecord | null = null;
    let createdDeal = false;
    if (createDealFlag) {
      const existingDeal = db.deals.find(
        (d) =>
          canReadRecord(user, d) &&
          d.companyId === company!.id &&
          d.title.trim().toLowerCase() === dealTitle.trim().toLowerCase()
      );
      if (existingDeal) {
        deal = existingDeal;
      } else {
        deal = {
          id: makeId('deal'),
          ownerId: lead.ownerId,
          title: dealTitle,
          companyId: company.id,
          companyName: company.name,
          contactId: contact.id,
          value: Math.round(dealValueRaw),
          stage: dealStage,
          closeDate,
          createdAt: ts,
          updatedAt: ts,
        };
        db.deals.unshift(deal);
        createdDeal = true;
      }
    }

    const prevLeadStatus = lead.status;
    lead.status = 'Qualified';
    lead.companyId = company.id;
    lead.convertedAt = lead.convertedAt || ts;
    lead.convertedContactId = contact.id;
    lead.updatedAt = ts;

    const summaryParts = [
      `Company: ${company.name} (${createdCompany ? 'created' : 'existing reused'})`,
      `Contact: ${contact.name} (${createdContact ? 'created' : 'existing reused'})`,
    ];
    if (deal) {
      summaryParts.push(
        `Deal: ${deal.title} — ${formatINRServer(deal.value)} (${createdDeal ? 'created' : 'existing reused'})`
      );
    }
    const summaryText = summaryParts.join(' · ');

    // Timeline logs across Lead, Contact, and Deal
    db.activities.unshift({
      id: makeId('act'),
      ownerId: user.id,
      type: 'stage_change',
      title: `Lead converted (${prevLeadStatus} → Qualified)`,
      body: summaryText,
      relatedType: 'lead',
      relatedId: lead.id,
      relatedLabel: lead.name,
      occurredAt: ts,
      createdAt: ts,
      updatedAt: ts,
    });
    db.activities.unshift({
      id: makeId('act'),
      ownerId: user.id,
      type: 'stage_change',
      title: createdContact
        ? `Contact created from lead: ${lead.name}`
        : `Linked converted lead: ${lead.name}`,
      body: summaryText,
      relatedType: 'contact',
      relatedId: contact.id,
      relatedLabel: contact.name,
      occurredAt: ts,
      createdAt: ts,
      updatedAt: ts,
    });
    if (deal && createdDeal) {
      db.activities.unshift({
        id: makeId('act'),
        ownerId: user.id,
        type: 'stage_change',
        title: `Deal created in ${deal.stage} from lead conversion`,
        body: summaryText,
        relatedType: 'deal',
        relatedId: deal.id,
        relatedLabel: deal.title,
        occurredAt: ts,
        createdAt: ts,
        updatedAt: ts,
      });
    }

    saveDb(db);

    res.status(201).json({
      company,
      contact,
      deal,
      lead,
      created: {
        company: createdCompany,
        contact: createdContact,
        deal: createdDeal,
      },
    });
  });

  // ── Companies Collection ──────────────────────────────────────────────────
  app.get('/api/companies', requireAuth, (req: AuthedRequest, res) => {
    const items = scopeRecords(req.authUser!, db.companies).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    res.json({ items, ownerNames: buildOwnerNameMap() });
  });

  app.get('/api/companies/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const user = req.authUser!;
    const company = db.companies.find((c) => c.id === id);
    if (!company) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }
    if (!canReadRecord(user, company)) {
      res.status(403).json({ error: 'You do not have permission to view this company.' });
      return;
    }
    const contacts = scopeRecords(user, db.contacts).filter((c) => c.companyId === company.id);
    const deals = scopeRecords(user, db.deals).filter((d) => d.companyId === company.id);
    const activities = scopeRecords(user, db.activities)
      .filter((a) => a.relatedType === 'company' && a.relatedId === company.id)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    res.json({ company, contacts, deals, activities, ownerNames: buildOwnerNameMap() });
  });

  app.post('/api/companies', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const name = cleanString(req.body?.name, 120);
    const industry = cleanString(req.body?.industry, 80) || 'General';
    const employees = Math.max(0, Math.min(10000000, Math.floor(Number(req.body?.employees) || 0)));
    const annualRevenue = Math.max(0, Math.min(1e13, Number(req.body?.annualRevenue) || 0));
    const tier = COMPANY_TIERS.has(req.body?.tier) ? (req.body.tier as CompanyTier) : 'Growth';
    const location = cleanString(req.body?.location, 100);
    const website = cleanString(req.body?.website, 160);

    if (!name) {
      res.status(400).json({ error: 'Company name is required.' });
      return;
    }
    if (!isValidUrl(website)) {
      res.status(400).json({ error: 'Enter a valid http(s) website URL.' });
      return;
    }

    const ts = nowIso();
    const record: CompanyRecord = {
      id: makeId('cmp'),
      ownerId: resolveOwnerId(user, req.body?.ownerId),
      name,
      industry,
      employees,
      annualRevenue,
      tier,
      location,
      website,
      createdAt: ts,
      updatedAt: ts,
    };
    db.companies.unshift(record);
    saveDb(db);
    res.status(201).json({ item: record });
  });

  app.patch('/api/companies/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const record = db.companies.find((c) => c.id === id);
    if (!record) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }
    const user = req.authUser!;
    if (!canWriteRecord(user, record)) {
      res.status(403).json({ error: 'You can only update companies you own.' });
      return;
    }

    if (req.body?.name !== undefined) {
      const val = cleanString(req.body.name, 120);
      if (!val) {
        res.status(400).json({ error: 'Company name cannot be empty.' });
        return;
      }
      record.name = val;
    }
    if (req.body?.industry !== undefined) record.industry = cleanString(req.body.industry, 80);
    if (req.body?.employees !== undefined) {
      record.employees = Math.max(0, Math.min(10000000, Math.floor(Number(req.body.employees) || 0)));
    }
    if (req.body?.annualRevenue !== undefined) {
      record.annualRevenue = Math.max(0, Math.min(1e13, Number(req.body.annualRevenue) || 0));
    }
    if (COMPANY_TIERS.has(req.body?.tier)) record.tier = req.body.tier;
    if (req.body?.location !== undefined) record.location = cleanString(req.body.location, 100);
    if (req.body?.website !== undefined) {
      const w = cleanString(req.body.website, 160);
      if (!isValidUrl(w)) {
        res.status(400).json({ error: 'Invalid website URL.' });
        return;
      }
      record.website = w;
    }
    if (req.body?.ownerId !== undefined && (user.role === 'Admin' || user.role === 'Manager')) {
      record.ownerId = resolveOwnerId(user, req.body.ownerId);
    }
    record.updatedAt = nowIso();
    saveDb(db);
    res.json({ item: record });
  });

  app.delete('/api/companies/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const idx = db.companies.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }
    if (!canWriteRecord(req.authUser!, db.companies[idx])) {
      res.status(403).json({ error: 'You can only delete companies you own.' });
      return;
    }
    db.companies.splice(idx, 1);
    saveDb(db);
    res.json({ ok: true });
  });

  // ── Contacts Collection ───────────────────────────────────────────────────
  app.get('/api/contacts', requireAuth, (req: AuthedRequest, res) => {
    const items = scopeRecords(req.authUser!, db.contacts).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    res.json({ items, ownerNames: buildOwnerNameMap() });
  });

  app.get('/api/contacts/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const user = req.authUser!;
    const contact = db.contacts.find((c) => c.id === id);
    if (!contact) {
      res.status(404).json({ error: 'Contact not found.' });
      return;
    }
    if (!canReadRecord(user, contact)) {
      res.status(403).json({ error: 'You do not have permission to view this contact.' });
      return;
    }
    const company = db.companies.find((c) => c.id === contact.companyId && canReadRecord(user, c)) || null;
    const deals = scopeRecords(user, db.deals).filter(
      (d) => d.contactId === contact.id || (contact.companyId && d.companyId === contact.companyId)
    );
    const activities = scopeRecords(user, db.activities)
      .filter((a) => a.relatedType === 'contact' && a.relatedId === contact.id)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    const tasks = scopeRecords(user, db.tasks)
      .filter((t) => t.relatedType === 'contact' && t.relatedId === contact.id)
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt));

    res.json({
      contact,
      company,
      deals,
      activities,
      tasks,
      ownerNames: buildOwnerNameMap(),
    });
  });

  app.post('/api/contacts', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const name = cleanString(req.body?.name, 100);
    const email = normalizeEmail(req.body?.email);
    const phone = cleanString(req.body?.phone, 40);
    const role = cleanString(req.body?.role, 80);
    const location = cleanString(req.body?.location, 100);
    const source = LEAD_SOURCES.has(req.body?.source) ? (req.body.source as LeadSource) : 'Inbound Web';
    const status = LEAD_STATUSES.has(req.body?.status) ? (req.body.status as LeadStatus) : 'New';
    const requestedCompanyId = cleanString(req.body?.companyId, 80);
    const requestedCompanyName = cleanString(req.body?.companyName, 120);

    if (!name || !EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Name and a valid email are required.' });
      return;
    }

    const ts = nowIso();
    let company = requestedCompanyId
      ? db.companies.find((c) => c.id === requestedCompanyId && canReadRecord(user, c))
      : undefined;
    if (!company && requestedCompanyName) {
      company = db.companies.find(
        (c) => c.name.toLowerCase() === requestedCompanyName.toLowerCase() && canReadRecord(user, c)
      );
      if (!company) {
        company = {
          id: makeId('cmp'),
          ownerId: resolveOwnerId(user, req.body?.ownerId),
          name: requestedCompanyName,
          industry: 'General',
          employees: 0,
          annualRevenue: 0,
          tier: 'Growth',
          location: location || 'India',
          website: '',
          createdAt: ts,
          updatedAt: ts,
        };
        db.companies.unshift(company);
      }
    }

    const record: ContactRecord = {
      id: makeId('cnt'),
      ownerId: resolveOwnerId(user, req.body?.ownerId),
      name,
      email,
      phone,
      role: role || 'Contact',
      location: location || 'India',
      companyId: company?.id || '',
      companyName: company?.name || requestedCompanyName || 'Independent',
      source,
      status,
      createdAt: ts,
      updatedAt: ts,
    };
    db.contacts.unshift(record);
    saveDb(db);
    res.status(201).json({ item: record });
  });

  app.patch('/api/contacts/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const record = db.contacts.find((c) => c.id === id);
    if (!record) {
      res.status(404).json({ error: 'Contact not found.' });
      return;
    }
    const user = req.authUser!;
    if (!canWriteRecord(user, record)) {
      res.status(403).json({ error: 'You can only update contacts you own.' });
      return;
    }

    if (req.body?.name !== undefined) {
      const val = cleanString(req.body.name, 100);
      if (!val) {
        res.status(400).json({ error: 'Name cannot be empty.' });
        return;
      }
      record.name = val;
    }
    if (req.body?.email !== undefined) {
      const val = normalizeEmail(req.body.email);
      if (!EMAIL_RE.test(val)) {
        res.status(400).json({ error: 'Invalid email address.' });
        return;
      }
      record.email = val;
    }
    if (req.body?.phone !== undefined) record.phone = cleanString(req.body.phone, 40);
    if (req.body?.role !== undefined) record.role = cleanString(req.body.role, 80);
    if (req.body?.location !== undefined) record.location = cleanString(req.body.location, 100);
    if (LEAD_SOURCES.has(req.body?.source)) record.source = req.body.source;
    if (LEAD_STATUSES.has(req.body?.status)) record.status = req.body.status;
    if (req.body?.ownerId !== undefined && (user.role === 'Admin' || user.role === 'Manager')) {
      record.ownerId = resolveOwnerId(user, req.body.ownerId);
    }
    record.updatedAt = nowIso();
    saveDb(db);
    res.json({ item: record });
  });

  app.delete('/api/contacts/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const idx = db.contacts.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Contact not found.' });
      return;
    }
    if (!canWriteRecord(req.authUser!, db.contacts[idx])) {
      res.status(403).json({ error: 'You can only delete contacts you own.' });
      return;
    }
    db.contacts.splice(idx, 1);
    saveDb(db);
    res.json({ ok: true });
  });

  // ── Deals Collection ──────────────────────────────────────────────────────
  app.get('/api/deals', requireAuth, (req: AuthedRequest, res) => {
    const items = scopeRecords(req.authUser!, db.deals).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    res.json({ items, ownerNames: buildOwnerNameMap() });
  });

  app.get('/api/deals/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const user = req.authUser!;
    const deal = db.deals.find((d) => d.id === id);
    if (!deal) {
      res.status(404).json({ error: 'Deal not found.' });
      return;
    }
    if (!canReadRecord(user, deal)) {
      res.status(403).json({ error: 'You do not have permission to view this deal.' });
      return;
    }
    const activities = scopeRecords(user, db.activities)
      .filter((a) => a.relatedType === 'deal' && a.relatedId === deal.id)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    const contact = deal.contactId
      ? db.contacts.find((c) => c.id === deal.contactId && canReadRecord(user, c)) || null
      : null;
    res.json({ deal, contact, activities, ownerNames: buildOwnerNameMap() });
  });

  app.post('/api/deals', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const title = cleanString(req.body?.title, 120);
    const companyNameInput = cleanString(req.body?.companyName, 120);
    const companyIdInput = cleanString(req.body?.companyId, 80);
    const contactIdInput = cleanString(req.body?.contactId, 80);
    const value = Number(req.body?.value);
    const stage = DEAL_STAGES.has(req.body?.stage) ? (req.body.stage as DealStage) : 'New';
    const rawCloseDate = cleanString(req.body?.closeDate, 20);
    const closeDate = DATE_ONLY_RE.test(rawCloseDate)
      ? rawCloseDate
      : getISTDayKey(new Date(Date.now() + 14 * 86400000));

    if (!title || (!companyNameInput && !companyIdInput)) {
      res.status(400).json({ error: 'Deal title and company are required.' });
      return;
    }
    if (!Number.isFinite(value) || value < 0 || value > 1e12) {
      res.status(400).json({ error: 'Deal value must be a non-negative INR amount.' });
      return;
    }

    const ts = nowIso();
    let company = companyIdInput
      ? db.companies.find((c) => c.id === companyIdInput && canReadRecord(user, c))
      : undefined;
    if (!company && companyNameInput) {
      company = db.companies.find(
        (c) => c.name.toLowerCase() === companyNameInput.toLowerCase() && canReadRecord(user, c)
      );
      if (!company) {
        company = {
          id: makeId('cmp'),
          ownerId: resolveOwnerId(user, req.body?.ownerId),
          name: companyNameInput,
          industry: 'General',
          employees: 0,
          annualRevenue: 0,
          tier: 'Growth',
          location: 'India',
          website: '',
          createdAt: ts,
          updatedAt: ts,
        };
        db.companies.unshift(company);
      }
    }

    const validContact = contactIdInput
      ? db.contacts.find((c) => c.id === contactIdInput && canReadRecord(user, c))
      : undefined;

    const record: DealRecord = {
      id: makeId('deal'),
      ownerId: resolveOwnerId(user, req.body?.ownerId),
      title,
      companyId: company?.id || '',
      companyName: company?.name || companyNameInput,
      contactId: validContact?.id,
      value: Math.round(value),
      stage,
      closeDate,
      createdAt: ts,
      updatedAt: ts,
    };
    db.deals.unshift(record);
    saveDb(db);
    res.status(201).json({ item: record });
  });

  app.patch('/api/deals/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const record = db.deals.find((d) => d.id === id);
    if (!record) {
      res.status(404).json({ error: 'Deal not found.' });
      return;
    }
    const user = req.authUser!;
    if (!canWriteRecord(user, record)) {
      res.status(403).json({ error: 'You can only update deals you own.' });
      return;
    }

    const prevStage = record.stage;
    if (req.body?.title !== undefined) {
      const val = cleanString(req.body.title, 120);
      if (!val) {
        res.status(400).json({ error: 'Deal title cannot be empty.' });
        return;
      }
      record.title = val;
    }
    if (req.body?.value !== undefined) {
      const v = Number(req.body.value);
      if (!Number.isFinite(v) || v < 0 || v > 1e12) {
        res.status(400).json({ error: 'Invalid INR deal value.' });
        return;
      }
      record.value = Math.round(v);
    }
    if (DEAL_STAGES.has(req.body?.stage)) record.stage = req.body.stage;
    if (req.body?.closeDate !== undefined) record.closeDate = cleanString(req.body.closeDate, 20) || record.closeDate;
    if (req.body?.ownerId !== undefined && (user.role === 'Admin' || user.role === 'Manager')) {
      record.ownerId = resolveOwnerId(user, req.body.ownerId);
    }
    record.updatedAt = nowIso();

    if (prevStage !== record.stage) {
      db.activities.unshift({
        id: makeId('act'),
        ownerId: user.id,
        type: 'stage_change',
        title: `Deal stage moved from ${prevStage} to ${record.stage}`,
        body: `${record.title} (${formatINRServer(record.value)}) updated by ${user.name}.`,
        relatedType: 'deal',
        relatedId: record.id,
        relatedLabel: record.title,
        occurredAt: record.updatedAt,
        createdAt: record.updatedAt,
        updatedAt: record.updatedAt,
      });
      if (record.contactId) {
        db.activities.unshift({
          id: makeId('act'),
          ownerId: user.id,
          type: 'stage_change',
          title: `Deal stage moved from ${prevStage} to ${record.stage}`,
          body: `${record.title} (${formatINRServer(record.value)}) updated by ${user.name}.`,
          relatedType: 'contact',
          relatedId: record.contactId,
          relatedLabel: record.title,
          occurredAt: record.updatedAt,
          createdAt: record.updatedAt,
          updatedAt: record.updatedAt,
        });
      }
    }

    saveDb(db);
    res.json({ item: record });
  });

  app.delete('/api/deals/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const idx = db.deals.findIndex((d) => d.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Deal not found.' });
      return;
    }
    if (!canWriteRecord(req.authUser!, db.deals[idx])) {
      res.status(403).json({ error: 'You can only delete deals you own.' });
      return;
    }
    db.deals.splice(idx, 1);
    saveDb(db);
    res.json({ ok: true });
  });

  // ── Tasks Collection ──────────────────────────────────────────────────────
  app.get('/api/tasks', requireAuth, (req: AuthedRequest, res) => {
    const items = scopeRecords(req.authUser!, db.tasks).sort((a, b) =>
      a.dueAt.localeCompare(b.dueAt)
    );
    res.json({ items, ownerNames: buildOwnerNameMap() });
  });

  app.post('/api/tasks', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const title = cleanString(req.body?.title, 180);
    const dueAt = cleanString(req.body?.dueAt, 40) || nowIso();
    const relatedType = RELATED_TYPES.has(req.body?.relatedType)
      ? (req.body.relatedType as RelatedType)
      : undefined;
    const relatedId = cleanString(req.body?.relatedId, 80) || undefined;
    const relatedLabel = cleanString(req.body?.relatedLabel, 120) || undefined;

    if (!title) {
      res.status(400).json({ error: 'Task title is required.' });
      return;
    }
    if (Number.isNaN(new Date(dueAt).getTime())) {
      res.status(400).json({ error: 'Invalid task due date.' });
      return;
    }
    if (relatedType && relatedId) {
      const collectionMap: Record<RelatedType, BaseRecord[]> = {
        lead: db.leads,
        contact: db.contacts,
        deal: db.deals,
        company: db.companies,
      };
      const target = collectionMap[relatedType].find((item) => item.id === relatedId);
      if (!target) {
        res.status(404).json({ error: 'Related record not found.' });
        return;
      }
      if (!canReadRecord(user, target)) {
        res.status(403).json({ error: 'You do not have permission to link tasks to this record.' });
        return;
      }
    }

    const ts = nowIso();
    const record: TaskRecord = {
      id: makeId('tsk'),
      ownerId: resolveOwnerId(user, req.body?.ownerId),
      title,
      dueAt,
      status: 'open',
      relatedType,
      relatedId,
      relatedLabel,
      createdAt: ts,
      updatedAt: ts,
    };
    db.tasks.unshift(record);
    saveDb(db);
    res.status(201).json({ item: record });
  });

  app.patch('/api/tasks/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const record = db.tasks.find((t) => t.id === id);
    if (!record) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const user = req.authUser!;
    if (!canWriteRecord(user, record)) {
      res.status(403).json({ error: 'You can only update tasks you own.' });
      return;
    }

    if (req.body?.title !== undefined) {
      const val = cleanString(req.body.title, 180);
      if (!val) {
        res.status(400).json({ error: 'Task title cannot be empty.' });
        return;
      }
      record.title = val;
    }
    if (req.body?.dueAt !== undefined) {
      const val = cleanString(req.body.dueAt, 40);
      if (val) record.dueAt = val;
    }
    if (req.body?.relatedLabel !== undefined) {
      const val = cleanString(req.body.relatedLabel, 120);
      record.relatedLabel = val || undefined;
    }
    if (req.body?.ownerId !== undefined && (user.role === 'Admin' || user.role === 'Manager')) {
      record.ownerId = resolveOwnerId(user, req.body.ownerId);
    }
    if (req.body?.status === 'open' || req.body?.status === 'completed') {
      record.status = req.body.status;
    }
    record.updatedAt = nowIso();
    saveDb(db);
    res.json({ item: record });
  });

  app.delete('/api/tasks/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const idx = db.tasks.findIndex((t) => t.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (!canWriteRecord(req.authUser!, db.tasks[idx])) {
      res.status(403).json({ error: 'You can only delete tasks you own.' });
      return;
    }
    db.tasks.splice(idx, 1);
    saveDb(db);
    res.json({ ok: true });
  });

  // ── Activities Collection ─────────────────────────────────────────────────
  app.get('/api/activities', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const relatedType = cleanString(req.query.relatedType, 20);
    const relatedId = cleanString(req.query.relatedId, 80);
    let items = scopeRecords(user, db.activities);
    if (relatedType && relatedId) {
      items = items.filter((a) => a.relatedType === relatedType && a.relatedId === relatedId);
    }
    items.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    res.json({ items, ownerNames: buildOwnerNameMap() });
  });

  app.post('/api/activities', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const type = ACTIVITY_TYPES.has(req.body?.type) ? (req.body.type as ActivityType) : 'note';
    const title = cleanString(req.body?.title, 180);
    const body = cleanString(req.body?.body, 2000);
    const relatedType = RELATED_TYPES.has(req.body?.relatedType)
      ? (req.body.relatedType as RelatedType)
      : 'contact';
    const relatedId = cleanString(req.body?.relatedId, 80);
    const relatedLabel = cleanString(req.body?.relatedLabel, 120) || undefined;

    if (!title || !relatedId) {
      res.status(400).json({ error: 'Activity title and related record are required.' });
      return;
    }

    const collectionMap: Record<RelatedType, BaseRecord[]> = {
      lead: db.leads,
      contact: db.contacts,
      deal: db.deals,
      company: db.companies,
    };
    const targetRecord = collectionMap[relatedType].find((item) => item.id === relatedId);
    if (!targetRecord) {
      res.status(404).json({ error: 'Related record not found.' });
      return;
    }
    if (!canReadRecord(user, targetRecord)) {
      res.status(403).json({ error: 'You do not have permission to log activity on this record.' });
      return;
    }

    const ts = nowIso();
    const record: ActivityRecord = {
      id: makeId('act'),
      ownerId: user.id,
      type,
      title,
      body,
      relatedType,
      relatedId,
      relatedLabel,
      occurredAt: cleanString(req.body?.occurredAt, 40) || ts,
      createdAt: ts,
      updatedAt: ts,
    };
    db.activities.unshift(record);
    saveDb(db);
    res.status(201).json({ item: record });
  });

  // ── Reports (Admin & Manager only) ────────────────────────────────────────
  app.get('/api/reports', requireAuth, requireRoles('Admin', 'Manager'), (req: AuthedRequest, res) => {
    const type = cleanString(req.query.type, 40) || 'revenue-by-owner';
    const range = cleanString(req.query.range, 30) || 'this-quarter';

    const deals = db.deals.filter((d) => isInReportRange(d.createdAt, range));
    const leads = db.leads.filter((l) => isInReportRange(l.createdAt, range));

    if (type === 'pipeline-velocity') {
      const stages: DealStage[] = ['New', 'Qualified', 'Proposal', 'Negotiation'];
      const rows = stages.map((stage) => {
        const list = deals.filter((d) => d.stage === stage);
        const total = list.reduce((sum, d) => sum + d.value, 0);
        const share = deals.length > 0 ? `${Math.round((list.length / deals.length) * 1000) / 10}%` : '0%';
        return {
          cells: [stage, String(list.length), formatINRServer(total), share],
          highlightIndex: 2,
        };
      });
      res.json({
        headers: ['Stage', 'Active Deals', 'Stage Value (INR)', 'Pipeline Share'],
        rows,
      });
      return;
    }

    if (type === 'lead-source') {
      const sources: LeadSource[] = [
        'Inbound Web',
        'Outbound SDR',
        'Partner Referral',
        'Events & Webinars',
      ];
      const rows = sources.map((source) => {
        const srcLeads = leads.filter((l) => l.source === source);
        const qualified = srcLeads.filter((l) => l.status === 'Qualified').length;
        const rate = srcLeads.length > 0 ? `${Math.round((qualified / srcLeads.length) * 1000) / 10}%` : '0%';
        return {
          cells: [source, String(srcLeads.length), String(qualified), rate],
          highlightIndex: 3,
        };
      });
      res.json({
        headers: ['Source', 'Leads Created', 'Qualified', 'Qualification Rate'],
        rows,
      });
      return;
    }

    // Default: revenue-by-owner
    const owners = db.users.filter((u) => u.approved);
    const rows = owners.map((owner) => {
      const oDeals = deals.filter((d) => d.ownerId === owner.id);
      const won = oDeals.filter((d) => d.stage === 'Won');
      const lost = oDeals.filter((d) => d.stage === 'Lost');
      const wonVal = won.reduce((s, d) => s + d.value, 0);
      const openVal = oDeals
        .filter((d) => d.stage !== 'Won' && d.stage !== 'Lost')
        .reduce((s, d) => s + d.value, 0);
      const closed = won.length + lost.length;
      const winRate = closed > 0 ? `${Math.round((won.length / closed) * 1000) / 10}%` : '0%';
      return {
        cells: [owner.name, owner.role, String(won.length), winRate, formatINRServer(wonVal), formatINRServer(openVal)],
        highlightIndex: 3,
      };
    });

    res.json({
      headers: ['Owner', 'Role', 'Deals Won', 'Win Rate', 'Won Revenue (INR)', 'Open Pipeline (INR)'],
      rows,
    });
  });

  // ── Excel (.xlsx) Exports — Role-scoped & Filter-respecting ──────────────
  app.get('/api/export/leads.xlsx', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const q = cleanString(req.query.q, 100).toLowerCase();
      const status = cleanString(req.query.status, 30);
      const source = cleanString(req.query.source, 40);
      const ownerId = cleanString(req.query.ownerId, 60);
      const sortKey = cleanString(req.query.sortKey, 24) || 'createdAt';
      const sortDir = cleanString(req.query.sortDir, 8) === 'asc' ? 1 : -1;

      const list = scopeRecords(user, db.leads).filter((lead) => {
        const matchQ =
          !q ||
          lead.name.toLowerCase().includes(q) ||
          lead.company.toLowerCase().includes(q) ||
          lead.email.toLowerCase().includes(q) ||
          lead.phone.toLowerCase().includes(q) ||
          lead.role.toLowerCase().includes(q) ||
          (lead.externalId || '').toLowerCase().includes(q);
        const matchStatus = !status || status === 'all' || lead.status === status;
        const matchSource = !source || source === 'all' || lead.source === source;
        const matchOwner =
          user.role === 'Sales' || !ownerId || ownerId === 'all' || lead.ownerId === ownerId;
        return matchQ && matchStatus && matchSource && matchOwner;
      });

      list.sort((a, b) => {
        let av = '';
        let bv = '';
        if (sortKey === 'name') {
          av = a.name.toLowerCase();
          bv = b.name.toLowerCase();
        } else if (sortKey === 'company') {
          av = a.company.toLowerCase();
          bv = b.company.toLowerCase();
        } else if (sortKey === 'source') {
          av = (a.sourceLabel || a.source).toLowerCase();
          bv = (b.sourceLabel || b.source).toLowerCase();
        } else if (sortKey === 'status') {
          av = a.status.toLowerCase();
          bv = b.status.toLowerCase();
        } else {
          av = a.createdAt;
          bv = b.createdAt;
        }
        return av.localeCompare(bv) * sortDir;
      });

      const wb = new ExcelJS.Workbook();
      wb.creator = 'Meridian CRM';
      wb.created = new Date();
      buildLeadsSheet(wb, list, buildOwnerNameMap(), getConvertedLeadIds());
      await sendWorkbook(res, wb, `meridian-leads-${getISTDayKey(new Date())}.xlsx`);
    } catch (err) {
      console.error('Export leads error:', err);
      res.status(500).json({ error: 'Could not generate leads Excel export.' });
    }
  });

  app.get('/api/export/contacts.xlsx', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const q = cleanString(req.query.q, 100).toLowerCase();
      const status = cleanString(req.query.status, 30);
      const source = cleanString(req.query.source, 40);
      const ownerId = cleanString(req.query.ownerId, 60);
      const sortKey = cleanString(req.query.sortKey, 24) || 'updatedAt';
      const sortDir = cleanString(req.query.sortDir, 8) === 'asc' ? 1 : -1;

      const list = scopeRecords(user, db.contacts).filter((c) => {
        const matchQ =
          !q ||
          c.name.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          c.companyName.toLowerCase().includes(q) ||
          c.role.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q);
        const matchStatus = !status || status === 'all' || c.status === status;
        const matchSource = !source || source === 'all' || c.source === source;
        const matchOwner =
          user.role === 'Sales' || !ownerId || ownerId === 'all' || c.ownerId === ownerId;
        return matchQ && matchStatus && matchSource && matchOwner;
      });

      list.sort((a, b) => {
        const av =
          sortKey === 'name'
            ? a.name.toLowerCase()
            : sortKey === 'companyName'
            ? a.companyName.toLowerCase()
            : sortKey === 'status'
            ? a.status.toLowerCase()
            : a.updatedAt;
        const bv =
          sortKey === 'name'
            ? b.name.toLowerCase()
            : sortKey === 'companyName'
            ? b.companyName.toLowerCase()
            : sortKey === 'status'
            ? b.status.toLowerCase()
            : b.updatedAt;
        return av.localeCompare(bv) * sortDir;
      });

      const wb = new ExcelJS.Workbook();
      wb.creator = 'Meridian CRM';
      wb.created = new Date();
      buildContactsSheet(wb, list, buildOwnerNameMap());
      await sendWorkbook(res, wb, `meridian-contacts-${getISTDayKey(new Date())}.xlsx`);
    } catch (err) {
      console.error('Export contacts error:', err);
      res.status(500).json({ error: 'Could not generate contacts Excel export.' });
    }
  });

  app.get('/api/export/deals.xlsx', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const q = cleanString(req.query.q, 100).toLowerCase();
      const stage = cleanString(req.query.stage, 30);
      const ownerId = cleanString(req.query.ownerId, 60);
      const sortBy = cleanString(req.query.sortBy, 24) || 'updatedAt';

      const list = scopeRecords(user, db.deals).filter((d) => {
        const matchQ =
          !q ||
          d.title.toLowerCase().includes(q) ||
          d.companyName.toLowerCase().includes(q);
        const matchStage = !stage || stage === 'all' || d.stage === stage;
        const matchOwner =
          user.role === 'Sales' || !ownerId || ownerId === 'all' || d.ownerId === ownerId;
        return matchQ && matchStage && matchOwner;
      });

      list.sort((a, b) => {
        if (sortBy === 'value-desc') return b.value - a.value;
        if (sortBy === 'value-asc') return a.value - b.value;
        if (sortBy === 'closeDate') return a.closeDate.localeCompare(b.closeDate);
        return b.updatedAt.localeCompare(a.updatedAt);
      });

      const wb = new ExcelJS.Workbook();
      wb.creator = 'Meridian CRM';
      wb.created = new Date();
      buildDealsSheet(wb, list, buildOwnerNameMap());
      await sendWorkbook(res, wb, `meridian-deals-${getISTDayKey(new Date())}.xlsx`);
    } catch (err) {
      console.error('Export deals error:', err);
      res.status(500).json({ error: 'Could not generate deals Excel export.' });
    }
  });

  app.get('/api/export/tasks.xlsx', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const q = cleanString(req.query.q, 100).toLowerCase();
      const tab = cleanString(req.query.tab, 20) || 'all';
      const ownerId = cleanString(req.query.ownerId, 60);
      const sortBy = cleanString(req.query.sortBy, 24) || 'dueAt-asc';

      const list = scopeRecords(user, db.tasks).filter((t) => {
        const matchTab = tab === 'all' || t.status === tab;
        const matchQ =
          !q ||
          t.title.toLowerCase().includes(q) ||
          (t.relatedLabel || '').toLowerCase().includes(q);
        const matchOwner =
          user.role === 'Sales' || !ownerId || ownerId === 'all' || t.ownerId === ownerId;
        return matchTab && matchQ && matchOwner;
      });

      list.sort((a, b) => {
        if (sortBy === 'dueAt-desc') return b.dueAt.localeCompare(a.dueAt);
        if (sortBy === 'title') return a.title.toLowerCase().localeCompare(b.title.toLowerCase());
        if (sortBy === 'status') return a.status.localeCompare(b.status);
        return a.dueAt.localeCompare(b.dueAt);
      });

      const wb = new ExcelJS.Workbook();
      wb.creator = 'Meridian CRM';
      wb.created = new Date();
      buildTasksSheet(wb, list, buildOwnerNameMap());
      await sendWorkbook(res, wb, `meridian-tasks-${getISTDayKey(new Date())}.xlsx`);
    } catch (err) {
      console.error('Export tasks error:', err);
      res.status(500).json({ error: 'Could not generate tasks Excel export.' });
    }
  });

  app.get('/api/export/full-report.xlsx', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const range = parseDateRange(req.query.range, req.query.from, req.query.to);
      const ownerNames = buildOwnerNameMap();
      const convertedIds = getConvertedLeadIds();

      const leads = scopeRecords(user, db.leads).filter((l) => isDateInRange(l.createdAt, range));
      const contacts = scopeRecords(user, db.contacts).filter((c) => isDateInRange(c.createdAt, range));
      const companies = scopeRecords(user, db.companies).filter((co) => isDateInRange(co.createdAt, range));
      const deals = scopeRecords(user, db.deals).filter((d) => isDateInRange(d.createdAt, range));
      const tasks = scopeRecords(user, db.tasks).filter((t) => isDateInRange(t.createdAt, range));
      const activities = scopeRecords(user, db.activities).filter((a) =>
        isDateInRange(a.occurredAt || a.createdAt, range)
      );

      const wb = new ExcelJS.Workbook();
      wb.creator = 'Meridian CRM';
      wb.created = new Date();

      buildSummarySheet(wb, {
        user,
        range,
        leads,
        contacts,
        companies,
        deals,
        tasks,
        activities,
        convertedIds,
      });
      buildLeadsSheet(wb, leads, ownerNames, convertedIds);
      buildContactsSheet(wb, contacts, ownerNames);
      buildCompaniesSheet(wb, companies, ownerNames);
      buildDealsSheet(wb, deals, ownerNames);
      buildTasksSheet(wb, tasks, ownerNames);
      buildActivitiesSheet(wb, activities, ownerNames);

      await sendWorkbook(
        res,
        wb,
        `meridian-crm-report-${range.key}-${getISTDayKey(new Date())}.xlsx`
      );
    } catch (err) {
      console.error('Export full report error:', err);
      res.status(500).json({ error: 'Could not generate full CRM Excel report.' });
    }
  });

  // ── Users & Role Management (Admin writes; Admin + Manager read) ──────────
  app.get('/api/users', requireAuth, requireRoles('Admin', 'Manager'), (_req, res) => {
    res.json({ items: db.users.map(sanitizeUser) });
  });

  app.post('/api/users', requireAuth, requireRoles('Admin'), (req: AuthedRequest, res) => {
    const email = normalizeEmail(req.body?.email);
    const name = cleanString(req.body?.name, 80);
    const title = cleanString(req.body?.title, 80) || 'Team Member';
    const role = USER_ROLES.has(req.body?.role) ? (req.body.role as UserRole) : 'Sales';

    if (!EMAIL_RE.test(email) || !name) {
      res.status(400).json({ error: 'Valid email and name are required.' });
      return;
    }
    if (db.users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }

    const ts = nowIso();
    const record: StoredUser = {
      id: makeId('usr'),
      ownerId: req.authUser!.id,
      email,
      name,
      role,
      approved: true,
      title,
      passwordHash: null,
      createdAt: ts,
      updatedAt: ts,
    };
    db.users.push(record);
    saveDb(db);
    res.status(201).json({ item: sanitizeUser(record) });
  });

  app.patch('/api/users/:id', requireAuth, requireRoles('Admin'), (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const target = db.users.find((u) => u.id === id);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const nextRole = USER_ROLES.has(req.body?.role) ? (req.body.role as UserRole) : target.role;
    const nextApproved = typeof req.body?.approved === 'boolean' ? req.body.approved : target.approved;

    // Prevent locking out the last approved Admin
    if (target.role === 'Admin' && target.approved && (!nextApproved || nextRole !== 'Admin')) {
      const otherAdmins = db.users.filter(
        (u) => u.id !== target.id && u.role === 'Admin' && u.approved
      );
      if (otherAdmins.length === 0) {
        res.status(400).json({ error: 'At least one approved Admin must remain active.' });
        return;
      }
    }

    target.role = nextRole;
    target.approved = nextApproved;
    if (req.body?.title !== undefined) target.title = cleanString(req.body.title, 80);
    if (req.body?.name !== undefined) {
      const n = cleanString(req.body.name, 80);
      if (n) target.name = n;
    }
    target.updatedAt = nowIso();
    saveDb(db);
    res.json({ item: sanitizeUser(target) });
  });

  // ── API Keys & Live Request Log (Admin only) ──────────────────────────────
  app.get('/api/api-keys', requireAuth, requireRoles('Admin'), (_req, res) => {
    res.json({
      items: db.apiKeys.map(({ keyHash: _omit, createdBy: _cb, ...rest }) => rest),
    });
  });

  app.post('/api/api-keys', requireAuth, requireRoles('Admin'), (req: AuthedRequest, res) => {
    const name = cleanString(req.body?.name, 80);
    const scope = req.body?.scope === 'Read Only' ? 'Read Only' : 'Read/Write';
    if (!name) {
      res.status(400).json({ error: 'API key name is required.' });
      return;
    }

    const rawSuffix = crypto.randomBytes(16).toString('hex');
    const rawKey = `mk_live_${rawSuffix}`;
    const maskedKey = `mk_live_${rawSuffix.slice(0, 4)}••••••••${rawSuffix.slice(-4)}`;
    const record: StoredApiKey = {
      id: makeId('key'),
      name,
      scope,
      maskedKey,
      keyHash: hashApiKey(rawKey),
      revoked: false,
      createdAt: nowIso(),
      lastUsedAt: null,
      createdBy: req.authUser!.id,
    };
    db.apiKeys.unshift(record);
    saveDb(db);

    const { keyHash: _omit, createdBy: _cb, ...summary } = record;
    res.status(201).json({ item: summary, secretOnce: rawKey });
  });

  app.patch('/api/api-keys/:id/revoke', requireAuth, requireRoles('Admin'), (req: AuthedRequest, res) => {
    const id = validateIdParam(req, res);
    if (!id) return;
    const record = db.apiKeys.find((k) => k.id === id);
    if (!record) {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    record.revoked = true;
    saveDb(db);
    const { keyHash: _omit, createdBy: _cb, ...summary } = record;
    res.json({ item: summary });
  });

  app.get('/api/api-logs', requireAuth, requireRoles('Admin'), (_req, res) => {
    res.json({
      items: db.apiLogs,
      config: {
        endpoint: '/api/v1/leads',
        rateLimitPerMinute: V1_LEADS_RATE_LIMIT_MAX,
        maxBatchSize: V1_LEADS_MAX_BATCH,
        envSecretConfigured: Boolean(ENV_LEADS_API_KEY),
        activeApiKeys: db.apiKeys.filter((k) => !k.revoked && k.scope === 'Read/Write').length,
      },
    });
  });

  // ── Public External Ingestion API: POST /api/v1/leads ────────────────────
  app.post('/api/v1/leads', (req: AuthedRequest, res: Response) => {
    const clientIp = getClientIp(req);
    const rawHeader = req.headers['x-api-key'];
    const providedKey = typeof rawHeader === 'string' ? rawHeader.trim() : '';

    // 1. Authenticate via x-api-key against LEADS_API_KEY env secret or active Admin-generated Read/Write API key
    let authenticated = false;
    let matchedKeyRecord: StoredApiKey | null = null;
    let actorLabel = 'Missing API key';
    let rateBucket = `ip:${clientIp}`;

    if (providedKey) {
      const envMatch =
        Boolean(ENV_LEADS_API_KEY) && constantTimeStringEqual(providedKey, ENV_LEADS_API_KEY);
      if (envMatch) {
        authenticated = true;
        actorLabel = 'Server Secret (LEADS_API_KEY)';
        rateBucket = 'key:env_leads_api_key';
      } else {
        const providedHash = hashApiKey(providedKey);
        const dbMatch = db.apiKeys.find(
          (k) => !k.revoked && constantTimeStringEqual(providedHash, k.keyHash)
        );
        if (dbMatch) {
          if (dbMatch.scope !== 'Read/Write') {
            req.authActorLabel = `API Key: ${dbMatch.name} (Read Only)`;
            req.apiLogMeta = {
              channel: 'v1-api',
              errorSummary: 'API key does not have Read/Write scope.',
            };
            res.status(403).json({ error: 'API key requires Read/Write scope.' });
            return;
          }
          authenticated = true;
          matchedKeyRecord = dbMatch;
          actorLabel = `API Key: ${dbMatch.name}`;
          rateBucket = `key:${dbMatch.id}`;
        } else {
          actorLabel = `Invalid API key (${clientIp})`;
        }
      }
    } else {
      actorLabel = `Missing API key (${clientIp})`;
    }

    req.authActorLabel = actorLabel;

    // 2. Enforce rate limiting even on unauthenticated attempts (by IP) to resist brute-force
    const rate = checkRateLimit(
      authenticated ? rateBucket : `unauth:${clientIp}`,
      V1_LEADS_RATE_LIMIT_MAX,
      V1_LEADS_RATE_LIMIT_WINDOW_MS
    );
    const resetSeconds = Math.ceil(rate.resetMs / 1000);
    res.setHeader('X-RateLimit-Limit', String(V1_LEADS_RATE_LIMIT_MAX));
    res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.floor(Date.now() / 1000) + resetSeconds));

    if (!rate.allowed) {
      res.setHeader('Retry-After', String(resetSeconds));
      req.apiLogMeta = {
        channel: 'v1-api',
        errorSummary: `Rate limit exceeded (${V1_LEADS_RATE_LIMIT_MAX}/min).`,
      };
      res.status(429).json({
        error: `Rate limit exceeded. Maximum ${V1_LEADS_RATE_LIMIT_MAX} requests per minute.`,
        retryAfterSeconds: resetSeconds,
      });
      return;
    }

    if (!authenticated) {
      req.apiLogMeta = {
        channel: 'v1-api',
        errorSummary: providedKey ? 'Invalid or revoked x-api-key header.' : 'Missing x-api-key header.',
      };
      res.status(401).json({
        error: providedKey
          ? 'Invalid or revoked x-api-key header.'
          : 'Missing x-api-key header.',
      });
      return;
    }

    // 3. Accept either a single lead object or an array of up to 500 lead objects
    const isArrayPayload = Array.isArray(req.body);
    let items: unknown[];
    if (isArrayPayload) {
      items = req.body;
    } else if (req.body && typeof req.body === 'object') {
      items = [req.body];
    } else {
      req.apiLogMeta = {
        channel: 'v1-api',
        errorSummary: 'Body must be a lead object or an array of leads.',
      };
      res.status(400).json({
        error: 'Request body must be a single lead object or an array of up to 500 lead objects.',
      });
      return;
    }

    if (items.length === 0) {
      req.apiLogMeta = { channel: 'v1-api', errorSummary: 'Empty leads array.' };
      res.status(400).json({ error: 'Provide at least 1 lead record.' });
      return;
    }

    if (items.length > V1_LEADS_MAX_BATCH) {
      req.apiLogMeta = {
        channel: 'v1-api',
        totalCount: items.length,
        errorSummary: `Batch size ${items.length} exceeds max ${V1_LEADS_MAX_BATCH}.`,
      };
      res.status(400).json({
        error: `Batch limit exceeded. Maximum ${V1_LEADS_MAX_BATCH} leads per request.`,
      });
      return;
    }

    // 4. Upsert records in order, matching externalId → email → phone
    const adminUser = findDefaultAdminUser();
    const ts = nowIso();
    let created = 0;
    let updated = 0;
    const rejectedRecords: Array<{
      index: number;
      externalId?: string;
      name?: string;
      reason: string;
    }> = [];

    for (let i = 0; i < items.length; i++) {
      const raw = items[i];
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        rejectedRecords.push({ index: i, reason: 'Record must be a JSON object.' });
        continue;
      }
      const obj = raw as Record<string, unknown>;
      const externalId = cleanScalarString(obj.externalId, 100);
      const name = cleanString(obj.name, 100);
      const phone = cleanScalarString(obj.phone, 40);
      const email = normalizeEmail(obj.email);
      const company = cleanString(obj.company, 120);
      const rawSource = cleanString(obj.source, 80);
      const notes = cleanString(obj.notes, 2000);
      const hasValue = obj.value !== undefined && obj.value !== null && String(obj.value).trim() !== '';
      let parsedValue: number | undefined;

      if (!name) {
        rejectedRecords.push({
          index: i,
          externalId: externalId || undefined,
          reason: 'Missing required field: name.',
        });
        continue;
      }

      if (!phone && !email) {
        rejectedRecords.push({
          index: i,
          externalId: externalId || undefined,
          name,
          reason: 'At least one of phone or email is required.',
        });
        continue;
      }

      if (email && !EMAIL_RE.test(email)) {
        rejectedRecords.push({
          index: i,
          externalId: externalId || undefined,
          name,
          reason: 'Invalid email format.',
        });
        continue;
      }

      if (phone && normalizePhoneDigits(phone).length < 7) {
        rejectedRecords.push({
          index: i,
          externalId: externalId || undefined,
          name,
          reason: 'Phone number must contain at least 7 digits.',
        });
        continue;
      }

      if (hasValue) {
        const num = Number(obj.value);
        if (!Number.isFinite(num) || num < 0 || num > 1e12) {
          rejectedRecords.push({
            index: i,
            externalId: externalId || undefined,
            name,
            reason: 'Field value must be a non-negative INR number.',
          });
          continue;
        }
        parsedValue = Math.round(num);
      }

      // Priority match: externalId -> email -> phone
      let existing: LeadRecord | undefined;
      if (externalId) {
        const extLower = externalId.toLowerCase();
        existing = db.leads.find(
          (l) => l.externalId && l.externalId.trim().toLowerCase() === extLower
        );
      }
      if (!existing && email) {
        existing = db.leads.find((l) => l.email && l.email.trim().toLowerCase() === email);
      }
      if (!existing && phone) {
        existing = db.leads.find((l) => l.phone && phonesMatch(l.phone, phone));
      }

      const mappedSource = rawSource ? mapExternalLeadSource(rawSource) : null;

      if (existing) {
        const prevNotes = existing.notes || '';
        if (externalId) existing.externalId = externalId;
        existing.name = name;
        if (phone) existing.phone = phone;
        if (email) existing.email = email;
        if (company) existing.company = company;
        if (mappedSource) {
          existing.source = mappedSource.source;
          existing.sourceLabel = mappedSource.sourceLabel;
        }
        if (parsedValue !== undefined) existing.value = parsedValue;
        if (notes) existing.notes = notes;
        existing.updatedAt = ts;

        if (notes && notes !== prevNotes) {
          db.activities.unshift({
            id: makeId('act'),
            ownerId: adminUser.id,
            type: 'note',
            title: 'API update note',
            body: notes,
            relatedType: 'lead',
            relatedId: existing.id,
            relatedLabel: existing.name,
            occurredAt: ts,
            createdAt: ts,
            updatedAt: ts,
          });
        }
        updated += 1;
      } else {
        const lead: LeadRecord = {
          id: makeId('lead'),
          ownerId: adminUser.id,
          externalId: externalId || undefined,
          name,
          company: company || 'Independent',
          phone,
          email,
          source: mappedSource ? mappedSource.source : 'Inbound Web',
          sourceLabel: mappedSource?.sourceLabel,
          status: 'New',
          value: parsedValue,
          notes: notes || undefined,
          location: 'India',
          role: 'Key Contact',
          createdAt: ts,
          updatedAt: ts,
        };
        db.leads.unshift(lead);
        if (notes) {
          db.activities.unshift({
            id: makeId('act'),
            ownerId: adminUser.id,
            type: 'note',
            title: `Lead received via API${lead.sourceLabel ? ` (${lead.sourceLabel})` : ''}`,
            body: notes,
            relatedType: 'lead',
            relatedId: lead.id,
            relatedLabel: lead.name,
            occurredAt: ts,
            createdAt: ts,
            updatedAt: ts,
          });
        }
        created += 1;
      }
    }

    if (matchedKeyRecord) {
      matchedKeyRecord.lastUsedAt = ts;
    }

    if (created > 0 || updated > 0 || matchedKeyRecord) {
      saveDb(db);
    }

    const rejected = rejectedRecords.length;
    req.apiLogMeta = {
      channel: 'v1-api',
      totalCount: items.length,
      createdCount: created,
      updatedCount: updated,
      rejectedCount: rejected,
      errorSummary:
        rejected > 0
          ? rejectedRecords
              .slice(0, 2)
              .map((r) => `[#${r.index}] ${r.reason}`)
              .join('; ')
          : undefined,
    };

    const statusCode =
      created === 0 && updated === 0 && rejected > 0
        ? 422
        : created > 0 && updated === 0 && rejected === 0 && !isArrayPayload
        ? 201
        : 200;

    res.status(statusCode).json({
      total: items.length,
      created,
      updated,
      rejected,
      assignedToAdmin: adminUser.email,
      rejectedRecords,
    });
  });

  // Unknown API routes return JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Server error:', err.message);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}

// Local/standalone server. On Vercel the app is served by api/index.ts and the
// static build in dist/ is served by the platform, so this does not run.
async function startServer() {
  const app = createApp();

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian CRM server running on http://localhost:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start Meridian CRM server:', err);
    process.exit(1);
  });
}
