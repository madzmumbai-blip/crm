import crypto from 'crypto';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import ExcelJS from 'exceljs';
import {
  DATE_ONLY_RE,
  buildActivitiesSheet,
  buildCompaniesSheet,
  buildContactsSheet,
  buildDealsSheet,
  buildLeadsSheet,
  buildSummarySheet,
  buildTasksSheet,
  formatISTMonthLabel,
  getConvertedLeadIds,
  getISTDayKey,
  getISTMonthKey,
  getMonthsForRange,
  isDateInRange,
  isInReportRange,
  parseDateRange,
  sendWorkbook,
} from './excel';
import {
  FIRST_ADMIN_EMAIL,
  StoreConfigError,
  createStore,
  hashToken,
  type CrmStore,
} from './store';
import type {
  ActivityRecord,
  ActivityType,
  BaseRecord,
  BatchWriteOp,
  CompanyRecord,
  CompanyTier,
  CrmCollectionName,
  DealRecord,
  DealStage,
  LeadRecord,
  LeadSource,
  LeadStatus,
  RelatedType,
  StoredApiKey,
  StoredUser,
  TaskRecord,
  UserRole,
} from './types';

const V1_LEADS_RATE_LIMIT_MAX = 60;
const V1_LEADS_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const V1_LEADS_MAX_BATCH = 500;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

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

function getEnvAdminPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

function getEnvLeadsApiKey(): string {
  return (process.env.LEADS_API_KEY || '').trim();
}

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
  if (
    lower.includes('event') ||
    lower.includes('webinar') ||
    lower.includes('expo') ||
    lower.includes('conference')
  ) {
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
    activated:
      Boolean(user.passwordHash) ||
      (user.email === FIRST_ADMIN_EMAIL && Boolean(getEnvAdminPasscode())),
  };
}

function buildOwnerNameMap(users: StoredUser[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const u of users) {
    map[u.id] = u.name;
  }
  return map;
}

function findDefaultAdminUser(users: StoredUser[]): StoredUser {
  const rootAdmin = users.find(
    (u) => u.email === FIRST_ADMIN_EMAIL && u.role === 'Admin' && u.approved
  );
  if (rootAdmin) return rootAdmin;
  const anyAdmin = users.find((u) => u.role === 'Admin' && u.approved);
  if (anyAdmin) return anyAdmin;
  return users[0];
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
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

function validateIdParam(req: Request, res: Response): string | null {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!raw || !ID_RE.test(raw)) {
    res.status(400).json({ error: 'Invalid record identifier.' });
    return null;
  }
  return raw;
}

function relatedTypeToCollection(relatedType: RelatedType): CrmCollectionName {
  if (relatedType === 'lead') return 'leads';
  if (relatedType === 'contact') return 'contacts';
  if (relatedType === 'deal') return 'deals';
  return 'companies';
}

interface AuthedRequest extends Request {
  authUser?: StoredUser;
  authToken?: string;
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

function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as AuthedRequest, res, next)).catch(next);
  };
}

function parseAllowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  const raw = (process.env.ALLOWED_ORIGINS || '').split(',');
  for (const entry of raw) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        allowed.add(parsed.origin);
      } else {
        console.warn(`Ignoring ALLOWED_ORIGINS entry with unsupported protocol: ${trimmed}`);
      }
    } catch {
      console.warn(`Ignoring invalid ALLOWED_ORIGINS entry: ${trimmed}`);
    }
  }
  return allowed;
}

function getKnownSelfOrigins(): Set<string> {
  const origins = new Set<string>();
  if (process.env.APP_URL) {
    try {
      const parsed = new URL(process.env.APP_URL);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }
  if (process.env.VERCEL_URL) {
    origins.add(`https://${process.env.VERCEL_URL.trim()}`);
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    origins.add(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`);
  }
  return origins;
}

export function createApiApp(providedStore?: CrmStore): express.Express {
  const store = providedStore || createStore();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Allow larger JSON payloads specifically for batch lead ingestion (up to 500 leads)
  app.use('/api/v1/leads', express.json({ limit: '2mb' }));
  app.use(express.json({ limit: '256kb' }));

  // Basic request security headers (avoid X-Frame-Options because AI Studio runs in iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // CORS: never block same-origin requests; allow explicit cross-origin domains from ALLOWED_ORIGINS
  const allowedOrigins = parseAllowedOrigins();
  const selfOrigins = getKnownSelfOrigins();

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const isCrossOriginAllowed = typeof origin === 'string' && allowedOrigins.has(origin);
    const reqHost = (req.headers['x-forwarded-host'] || req.headers.host || '')
      .toString()
      .split(',')[0]
      .trim()
      .toLowerCase();
    const reqProto = (req.headers['x-forwarded-proto'] || req.protocol || 'http')
      .toString()
      .split(',')[0]
      .trim()
      .toLowerCase();
    const isSameOrigin =
      !origin ||
      origin.toLowerCase() === `${reqProto}://${reqHost}` ||
      selfOrigins.has(origin);

    res.setHeader('Vary', 'Origin');
    if (isCrossOriginAllowed && origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, x-api-key');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    }
    if (req.method === 'OPTIONS') {
      res.status(isSameOrigin || isCrossOriginAllowed ? 204 : 403).end();
      return;
    }
    next();
  });

  // Persist real API request logs to Firestore (awaited by Vercel Function wrapper via res.locals._logPromise)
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
      const logPromise = store
        .pushApiLog({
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
        })
        .catch((err) => {
          console.error('Failed to persist API log:', err);
        });
      res.locals._logPromise = logPromise;
    });
    next();
  });

  // Handle malformed JSON bodies cleanly as 400
  app.use(
    (
      err: Error & { status?: number; type?: string },
      req: AuthedRequest,
      res: Response,
      next: NextFunction
    ) => {
      if (
        err?.type === 'entity.parse.failed' ||
        (err instanceof SyntaxError && 'status' in err && err.status === 400)
      ) {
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
    }
  );

  // ── Helper: server-side authentication against persistent sessions collection ──
  const requireAuth: RequestHandler = asyncHandler(async (req, res, next) => {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const token = header.slice(7).trim();
    const session = await store.getSession(token);
    if (!session) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }
    const user = await store.getUserById(session.userId);
    if (!user || !user.approved) {
      await store.deleteSession(token);
      res.status(403).json({ error: 'Account access is not approved.' });
      return;
    }
    req.authUser = user;
    req.authToken = token;
    req.authActorLabel = user.email;
    next();
  });

  function requireRoles(...roles: UserRole[]): RequestHandler {
    return (req, res, next) => {
      const user = (req as AuthedRequest).authUser;
      if (!user || !roles.includes(user.role)) {
        res.status(403).json({ error: 'Insufficient role permissions for this action.' });
        return;
      }
      next();
    };
  }

  async function resolveOwnerId(user: StoredUser, requestedOwnerId: unknown): Promise<string> {
    if ((user.role === 'Admin' || user.role === 'Manager') && typeof requestedOwnerId === 'string') {
      const found = await store.getUserById(requestedOwnerId);
      if (found && found.approved) return found.id;
    }
    return user.id;
  }

  // ── Health check ──────────────────────────────────────────────────────────
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storage: store.mode,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    });
  });

  // ── Public Auth Bootstrap, Claim, Sign-In & Sign-Out ─────────────────────
  app.get(
    '/api/auth/bootstrap-status',
    asyncHandler(async (_req, res) => {
      const admin = await store.getUserByEmail(FIRST_ADMIN_EMAIL);
      const envPasscodeSet = Boolean(getEnvAdminPasscode());
      res.json({
        adminEmail: FIRST_ADMIN_EMAIL,
        adminClaimed: Boolean(admin?.passwordHash) || envPasscodeSet,
        envPasscodeConfigured: envPasscodeSet,
        authMode: 'local-email-password',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
      });
    })
  );

  app.post(
    '/api/auth/claim-account',
    asyncHandler(async (req, res) => {
      const rate = await store.checkRateLimit(`auth-claim:${getClientIp(req)}`, 20, 60 * 1000);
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

      const existing = await store.getUserByEmail(email);
      if (!existing || !existing.approved) {
        res.status(403).json({
          error: 'Only emails approved by an Admin can activate an account.',
        });
        return;
      }
      if (existing.email === FIRST_ADMIN_EMAIL && getEnvAdminPasscode()) {
        res.status(409).json({
          error: 'Admin passcode is configured by the environment. Please sign in directly.',
        });
        return;
      }

      const claimed = await store.claimUserPassword(
        existing.id,
        hashPassword(password),
        name || null,
        nowIso()
      );
      if (!claimed.claimed) {
        if (claimed.reason === 'already_claimed') {
          res.status(409).json({
            error: 'This account has already been activated. Please sign in.',
          });
        } else {
          res.status(403).json({
            error: 'Only emails approved by an Admin can activate an account.',
          });
        }
        return;
      }

      const token = await store.createSession(claimed.user.id, claimed.user.email, SESSION_TTL_MS);
      req.authActorLabel = claimed.user.email;
      res.status(200).json({ token, user: sanitizeUser(claimed.user) });
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const rate = await store.checkRateLimit(`auth-login:${getClientIp(req)}`, 30, 60 * 1000);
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

      const user = await store.getUserByEmail(email);
      if (!user || !user.approved) {
        res.status(403).json({
          error: 'Access denied. Only emails approved by an Admin can enter.',
        });
        return;
      }

      const envPasscode = getEnvAdminPasscode();
      if (user.email === FIRST_ADMIN_EMAIL && envPasscode) {
        if (!constantTimeStringEqual(password, envPasscode)) {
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

      const token = await store.createSession(user.id, user.email, SESSION_TTL_MS);
      req.authActorLabel = user.email;
      res.json({ token, user: sanitizeUser(user) });
    })
  );

  app.post(
    '/api/auth/logout',
    asyncHandler(async (req, res) => {
      const header = req.headers.authorization || '';
      if (header.startsWith('Bearer ')) {
        const token = header.slice(7).trim();
        await store.deleteSession(token);
      }
      res.json({ ok: true });
    })
  );

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: sanitizeUser(req.authUser!) });
  });

  // ── Directory of team owners ─────────────────────────────────────────────
  app.get(
    '/api/owners',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      if (user.role === 'Admin' || user.role === 'Manager') {
        const users = await store.listUsers();
        res.json({
          owners: users
            .filter((u) => u.approved)
            .map((u) => ({ id: u.id, name: u.name, role: u.role })),
        });
        return;
      }
      res.json({ owners: [{ id: user.id, name: user.name, role: user.role }] });
    })
  );

  // ── Dashboard ─────────────────────────────────────────────────────────────
  app.get(
    '/api/dashboard',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      const range = parseDateRange(req.query.range, req.query.from, req.query.to);
      const snap = await store.loadSnapshot();

      const allLeads = scopeRecords(user, snap.leads);
      const allDeals = scopeRecords(user, snap.deals);
      const allContacts = scopeRecords(user, snap.contacts);
      const allCompanies = scopeRecords(user, snap.companies);
      const allTasks = scopeRecords(user, snap.tasks);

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

      const convertedLeadIds = getConvertedLeadIds(snap.activities);
      const convertedLeads = leads.filter(
        (l) => Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedLeadIds.has(l.id)
      ).length;
      const conversionRate =
        leads.length > 0 ? Math.round((convertedLeads / leads.length) * 1000) / 10 : 0;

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
        ownerNames: buildOwnerNameMap(snap.users),
      });
    })
  );

  // ── Global Search ─────────────────────────────────────────────────────────
  app.get(
    '/api/search',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      const q = cleanString(req.query.q, 100).toLowerCase();
      if (!q) {
        res.json({ results: [] });
        return;
      }

      const snap = await store.loadSnapshot(['contacts', 'leads', 'deals', 'companies']);
      const results: Array<{ type: string; id: string; title: string; sub: string }> = [];

      for (const c of scopeRecords(user, snap.contacts)) {
        if (
          c.name.toLowerCase().includes(q) ||
          c.companyName.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q)
        ) {
          results.push({ type: 'Contact', id: c.id, title: c.name, sub: `${c.companyName} · ${c.status}` });
        }
      }
      for (const l of scopeRecords(user, snap.leads)) {
        if (
          l.name.toLowerCase().includes(q) ||
          l.company.toLowerCase().includes(q) ||
          l.email.toLowerCase().includes(q)
        ) {
          results.push({ type: 'Lead', id: l.id, title: l.name, sub: `${l.company} · ${l.status}` });
        }
      }
      for (const d of scopeRecords(user, snap.deals)) {
        if (d.title.toLowerCase().includes(q) || d.companyName.toLowerCase().includes(q)) {
          results.push({
            type: 'Deal',
            id: d.id,
            title: d.title,
            sub: `${d.companyName} · ${formatINRServer(d.value)} · ${d.stage}`,
          });
        }
      }
      for (const co of scopeRecords(user, snap.companies)) {
        if (co.name.toLowerCase().includes(q) || co.industry.toLowerCase().includes(q)) {
          results.push({ type: 'Company', id: co.id, title: co.name, sub: `${co.industry} · ${co.tier}` });
        }
      }

      res.json({ results: results.slice(0, 8) });
    })
  );

  // ── Leads Collection ──────────────────────────────────────────────────────
  app.get(
    '/api/leads',
    requireAuth,
    asyncHandler(async (req, res) => {
      const [leads, users] = await Promise.all([
        store.listCollection<LeadRecord>('leads'),
        store.listUsers(),
      ]);
      const items = scopeRecords(req.authUser!, leads).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
      res.json({ items, ownerNames: buildOwnerNameMap(users) });
    })
  );

  app.post(
    '/api/leads',
    requireAuth,
    asyncHandler(async (req, res) => {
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
      const source = LEAD_SOURCES.has(req.body?.source)
        ? (req.body.source as LeadSource)
        : 'Inbound Web';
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
        ownerId: await resolveOwnerId(user, req.body?.ownerId),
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
      await store.saveRecord('leads', record);
      res.status(201).json({ item: record });
    })
  );

  app.patch(
    '/api/leads/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const record = await store.getRecord<LeadRecord>('leads', id);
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
      if (req.body?.company !== undefined) {
        record.company = cleanString(req.body.company, 120) || record.company;
      }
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
          delete record.value;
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
        const n = cleanString(req.body.notes, 2000);
        if (n) record.notes = n;
        else delete record.notes;
      }
      if (req.body?.location !== undefined) record.location = cleanString(req.body.location, 100);
      if (req.body?.role !== undefined) record.role = cleanString(req.body.role, 80);
      if (LEAD_SOURCES.has(req.body?.source)) record.source = req.body.source;
      if (LEAD_STATUSES.has(req.body?.status)) record.status = req.body.status;
      if (req.body?.ownerId !== undefined && (user.role === 'Admin' || user.role === 'Manager')) {
        record.ownerId = await resolveOwnerId(user, req.body.ownerId);
      }
      record.updatedAt = nowIso();

      const ops: BatchWriteOp[] = [
        { type: 'set', collection: 'leads', id: record.id, data: record as unknown as Record<string, unknown> },
      ];
      if (prevStatus !== record.status) {
        const act: ActivityRecord = {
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
        };
        ops.push({ type: 'set', collection: 'activities', id: act.id, data: act as unknown as Record<string, unknown> });
      }
      await store.commitBatch(ops);
      res.json({ item: record });
    })
  );

  app.get(
    '/api/leads/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const user = req.authUser!;
      const [lead, allActivities, users] = await Promise.all([
        store.getRecord<LeadRecord>('leads', id),
        store.listCollection<ActivityRecord>('activities'),
        store.listUsers(),
      ]);
      if (!lead) {
        res.status(404).json({ error: 'Lead not found.' });
        return;
      }
      if (!canReadRecord(user, lead)) {
        res.status(403).json({ error: 'You do not have permission to view this lead.' });
        return;
      }
      const activities = scopeRecords(user, allActivities)
        .filter((a) => a.relatedType === 'lead' && a.relatedId === lead.id)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      res.json({ lead, activities, ownerNames: buildOwnerNameMap(users) });
    })
  );

  app.delete(
    '/api/leads/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const existing = await store.getRecord<LeadRecord>('leads', id);
      if (!existing) {
        res.status(404).json({ error: 'Lead not found.' });
        return;
      }
      if (!canWriteRecord(req.authUser!, existing)) {
        res.status(403).json({ error: 'You can only delete leads you own.' });
        return;
      }
      await store.deleteRecord('leads', id);
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/leads/:id/convert',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const snap = await store.loadSnapshot(['leads', 'companies', 'contacts', 'deals']);
      const lead = snap.leads.find((l) => l.id === id);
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

      const ops: BatchWriteOp[] = [];

      // 1. Company (duplicate-free by normalized name within readable scope)
      let company = snap.companies.find(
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
        ops.push({ type: 'set', collection: 'companies', id: company.id, data: company as unknown as Record<string, unknown> });
        createdCompany = true;
      }

      // 2. Contact (duplicate-free by email or phone)
      const normalizedLeadEmail = lead.email.trim().toLowerCase();
      let contact = normalizedLeadEmail
        ? snap.contacts.find(
            (c) =>
              canReadRecord(user, c) &&
              c.email.trim().toLowerCase() === normalizedLeadEmail
          )
        : lead.phone
        ? snap.contacts.find(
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
        ops.push({ type: 'set', collection: 'contacts', id: contact.id, data: contact as unknown as Record<string, unknown> });
        createdContact = true;
      }

      // 3. Deal (duplicate-free by title + companyId)
      let deal: DealRecord | null = null;
      let createdDeal = false;
      if (createDealFlag) {
        const existingDeal = snap.deals.find(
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
          ops.push({ type: 'set', collection: 'deals', id: deal.id, data: deal as unknown as Record<string, unknown> });
          createdDeal = true;
        }
      }

      const prevLeadStatus = lead.status;
      lead.status = 'Qualified';
      lead.companyId = company.id;
      lead.convertedAt = lead.convertedAt || ts;
      lead.convertedContactId = contact.id;
      lead.updatedAt = ts;
      ops.push({ type: 'set', collection: 'leads', id: lead.id, data: lead as unknown as Record<string, unknown> });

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

      const leadAct: ActivityRecord = {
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
      };
      const contactAct: ActivityRecord = {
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
      };
      ops.push({ type: 'set', collection: 'activities', id: leadAct.id, data: leadAct as unknown as Record<string, unknown> });
      ops.push({ type: 'set', collection: 'activities', id: contactAct.id, data: contactAct as unknown as Record<string, unknown> });

      if (deal && createdDeal) {
        const dealAct: ActivityRecord = {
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
        };
        ops.push({ type: 'set', collection: 'activities', id: dealAct.id, data: dealAct as unknown as Record<string, unknown> });
      }

      await store.commitBatch(ops);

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
    })
  );

  // ── Companies Collection ──────────────────────────────────────────────────
  app.get(
    '/api/companies',
    requireAuth,
    asyncHandler(async (req, res) => {
      const [companies, users] = await Promise.all([
        store.listCollection<CompanyRecord>('companies'),
        store.listUsers(),
      ]);
      const items = scopeRecords(req.authUser!, companies).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
      res.json({ items, ownerNames: buildOwnerNameMap(users) });
    })
  );

  app.get(
    '/api/companies/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const user = req.authUser!;
      const [company, snap] = await Promise.all([
        store.getRecord<CompanyRecord>('companies', id),
        store.loadSnapshot(['users', 'contacts', 'deals', 'activities']),
      ]);
      if (!company) {
        res.status(404).json({ error: 'Company not found.' });
        return;
      }
      if (!canReadRecord(user, company)) {
        res.status(403).json({ error: 'You do not have permission to view this company.' });
        return;
      }
      const contacts = scopeRecords(user, snap.contacts).filter((c) => c.companyId === company.id);
      const deals = scopeRecords(user, snap.deals).filter((d) => d.companyId === company.id);
      const activities = scopeRecords(user, snap.activities)
        .filter((a) => a.relatedType === 'company' && a.relatedId === company.id)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      res.json({ company, contacts, deals, activities, ownerNames: buildOwnerNameMap(snap.users) });
    })
  );

  app.post(
    '/api/companies',
    requireAuth,
    asyncHandler(async (req, res) => {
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
        ownerId: await resolveOwnerId(user, req.body?.ownerId),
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
      await store.saveRecord('companies', record);
      res.status(201).json({ item: record });
    })
  );

  app.patch(
    '/api/companies/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const record = await store.getRecord<CompanyRecord>('companies', id);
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
        record.ownerId = await resolveOwnerId(user, req.body.ownerId);
      }
      record.updatedAt = nowIso();
      await store.saveRecord('companies', record);
      res.json({ item: record });
    })
  );

  app.delete(
    '/api/companies/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const existing = await store.getRecord<CompanyRecord>('companies', id);
      if (!existing) {
        res.status(404).json({ error: 'Company not found.' });
        return;
      }
      if (!canWriteRecord(req.authUser!, existing)) {
        res.status(403).json({ error: 'You can only delete companies you own.' });
        return;
      }
      await store.deleteRecord('companies', id);
      res.json({ ok: true });
    })
  );

  // ── Contacts Collection ───────────────────────────────────────────────────
  app.get(
    '/api/contacts',
    requireAuth,
    asyncHandler(async (req, res) => {
      const [contacts, users] = await Promise.all([
        store.listCollection<any>('contacts'),
        store.listUsers(),
      ]);
      const items = scopeRecords(req.authUser!, contacts).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
      res.json({ items, ownerNames: buildOwnerNameMap(users) });
    })
  );

  app.get(
    '/api/contacts/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const user = req.authUser!;
      const [contact, snap] = await Promise.all([
        store.getRecord<any>('contacts', id),
        store.loadSnapshot(['users', 'companies', 'deals', 'activities', 'tasks']),
      ]);
      if (!contact) {
        res.status(404).json({ error: 'Contact not found.' });
        return;
      }
      if (!canReadRecord(user, contact)) {
        res.status(403).json({ error: 'You do not have permission to view this contact.' });
        return;
      }
      const company =
        snap.companies.find((c) => c.id === contact.companyId && canReadRecord(user, c)) || null;
      const deals = scopeRecords(user, snap.deals).filter(
        (d) => d.contactId === contact.id || (contact.companyId && d.companyId === contact.companyId)
      );
      const activities = scopeRecords(user, snap.activities)
        .filter((a) => a.relatedType === 'contact' && a.relatedId === contact.id)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      const tasks = scopeRecords(user, snap.tasks)
        .filter((t) => t.relatedType === 'contact' && t.relatedId === contact.id)
        .sort((a, b) => a.dueAt.localeCompare(b.dueAt));

      res.json({
        contact,
        company,
        deals,
        activities,
        tasks,
        ownerNames: buildOwnerNameMap(snap.users),
      });
    })
  );

  app.post(
    '/api/contacts',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      const name = cleanString(req.body?.name, 100);
      const email = normalizeEmail(req.body?.email);
      const phone = cleanString(req.body?.phone, 40);
      const role = cleanString(req.body?.role, 80);
      const location = cleanString(req.body?.location, 100);
      const source = LEAD_SOURCES.has(req.body?.source)
        ? (req.body.source as LeadSource)
        : 'Inbound Web';
      const status = LEAD_STATUSES.has(req.body?.status) ? (req.body.status as LeadStatus) : 'New';
      const requestedCompanyId = cleanString(req.body?.companyId, 80);
      const requestedCompanyName = cleanString(req.body?.companyName, 120);

      if (!name || !EMAIL_RE.test(email)) {
        res.status(400).json({ error: 'Name and a valid email are required.' });
        return;
      }

      const ts = nowIso();
      const ownerId = await resolveOwnerId(user, req.body?.ownerId);
      const companies = await store.listCollection<CompanyRecord>('companies');
      const ops: BatchWriteOp[] = [];

      let company = requestedCompanyId
        ? companies.find((c) => c.id === requestedCompanyId && canReadRecord(user, c))
        : undefined;
      if (!company && requestedCompanyName) {
        company = companies.find(
          (c) => c.name.toLowerCase() === requestedCompanyName.toLowerCase() && canReadRecord(user, c)
        );
        if (!company) {
          company = {
            id: makeId('cmp'),
            ownerId,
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
          ops.push({ type: 'set', collection: 'companies', id: company.id, data: company as unknown as Record<string, unknown> });
        }
      }

      const record = {
        id: makeId('cnt'),
        ownerId,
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
      ops.push({ type: 'set', collection: 'contacts', id: record.id, data: record as unknown as Record<string, unknown> });
      await store.commitBatch(ops);
      res.status(201).json({ item: record });
    })
  );

  app.patch(
    '/api/contacts/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const record = await store.getRecord<any>('contacts', id);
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
        record.ownerId = await resolveOwnerId(user, req.body.ownerId);
      }
      record.updatedAt = nowIso();
      await store.saveRecord('contacts', record);
      res.json({ item: record });
    })
  );

  app.delete(
    '/api/contacts/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const existing = await store.getRecord<BaseRecord>('contacts', id);
      if (!existing) {
        res.status(404).json({ error: 'Contact not found.' });
        return;
      }
      if (!canWriteRecord(req.authUser!, existing)) {
        res.status(403).json({ error: 'You can only delete contacts you own.' });
        return;
      }
      await store.deleteRecord('contacts', id);
      res.json({ ok: true });
    })
  );

  // ── Deals Collection ──────────────────────────────────────────────────────
  app.get(
    '/api/deals',
    requireAuth,
    asyncHandler(async (req, res) => {
      const [deals, users] = await Promise.all([
        store.listCollection<DealRecord>('deals'),
        store.listUsers(),
      ]);
      const items = scopeRecords(req.authUser!, deals).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt)
      );
      res.json({ items, ownerNames: buildOwnerNameMap(users) });
    })
  );

  app.get(
    '/api/deals/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const user = req.authUser!;
      const [deal, allActivities, users] = await Promise.all([
        store.getRecord<DealRecord>('deals', id),
        store.listCollection<ActivityRecord>('activities'),
        store.listUsers(),
      ]);
      if (!deal) {
        res.status(404).json({ error: 'Deal not found.' });
        return;
      }
      if (!canReadRecord(user, deal)) {
        res.status(403).json({ error: 'You do not have permission to view this deal.' });
        return;
      }
      const activities = scopeRecords(user, allActivities)
        .filter((a) => a.relatedType === 'deal' && a.relatedId === deal.id)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      let contact: BaseRecord | null = null;
      if (deal.contactId) {
        const fetched = await store.getRecord<BaseRecord>('contacts', deal.contactId);
        if (fetched && canReadRecord(user, fetched)) contact = fetched;
      }
      res.json({ deal, contact, activities, ownerNames: buildOwnerNameMap(users) });
    })
  );

  app.post(
    '/api/deals',
    requireAuth,
    asyncHandler(async (req, res) => {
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
      const ownerId = await resolveOwnerId(user, req.body?.ownerId);
      const companies = await store.listCollection<CompanyRecord>('companies');
      const ops: BatchWriteOp[] = [];

      let company = companyIdInput
        ? companies.find((c) => c.id === companyIdInput && canReadRecord(user, c))
        : undefined;
      if (!company && companyNameInput) {
        company = companies.find(
          (c) => c.name.toLowerCase() === companyNameInput.toLowerCase() && canReadRecord(user, c)
        );
        if (!company) {
          company = {
            id: makeId('cmp'),
            ownerId,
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
          ops.push({ type: 'set', collection: 'companies', id: company.id, data: company as unknown as Record<string, unknown> });
        }
      }

      let validContactId: string | undefined;
      if (contactIdInput) {
        const fetched = await store.getRecord<BaseRecord>('contacts', contactIdInput);
        if (fetched && canReadRecord(user, fetched)) validContactId = fetched.id;
      }

      const record: DealRecord = {
        id: makeId('deal'),
        ownerId,
        title,
        companyId: company?.id || '',
        companyName: company?.name || companyNameInput,
        contactId: validContactId,
        value: Math.round(value),
        stage,
        closeDate,
        createdAt: ts,
        updatedAt: ts,
      };
      ops.push({ type: 'set', collection: 'deals', id: record.id, data: record as unknown as Record<string, unknown> });
      await store.commitBatch(ops);
      res.status(201).json({ item: record });
    })
  );

  app.patch(
    '/api/deals/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const record = await store.getRecord<DealRecord>('deals', id);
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
      if (req.body?.closeDate !== undefined) {
        record.closeDate = cleanString(req.body.closeDate, 20) || record.closeDate;
      }
      if (req.body?.ownerId !== undefined && (user.role === 'Admin' || user.role === 'Manager')) {
        record.ownerId = await resolveOwnerId(user, req.body.ownerId);
      }
      record.updatedAt = nowIso();

      const ops: BatchWriteOp[] = [
        { type: 'set', collection: 'deals', id: record.id, data: record as unknown as Record<string, unknown> },
      ];
      if (prevStage !== record.stage) {
        const dealAct: ActivityRecord = {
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
        };
        ops.push({ type: 'set', collection: 'activities', id: dealAct.id, data: dealAct as unknown as Record<string, unknown> });

        if (record.contactId) {
          const contactAct: ActivityRecord = {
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
          };
          ops.push({ type: 'set', collection: 'activities', id: contactAct.id, data: contactAct as unknown as Record<string, unknown> });
        }
      }
      await store.commitBatch(ops);
      res.json({ item: record });
    })
  );

  app.delete(
    '/api/deals/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const existing = await store.getRecord<DealRecord>('deals', id);
      if (!existing) {
        res.status(404).json({ error: 'Deal not found.' });
        return;
      }
      if (!canWriteRecord(req.authUser!, existing)) {
        res.status(403).json({ error: 'You can only delete deals you own.' });
        return;
      }
      await store.deleteRecord('deals', id);
      res.json({ ok: true });
    })
  );

  // ── Tasks Collection ──────────────────────────────────────────────────────
  app.get(
    '/api/tasks',
    requireAuth,
    asyncHandler(async (req, res) => {
      const [tasks, users] = await Promise.all([
        store.listCollection<TaskRecord>('tasks'),
        store.listUsers(),
      ]);
      const items = scopeRecords(req.authUser!, tasks).sort((a, b) =>
        a.dueAt.localeCompare(b.dueAt)
      );
      res.json({ items, ownerNames: buildOwnerNameMap(users) });
    })
  );

  app.post(
    '/api/tasks',
    requireAuth,
    asyncHandler(async (req, res) => {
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
        const target = await store.getRecord<BaseRecord>(relatedTypeToCollection(relatedType), relatedId);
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
        ownerId: await resolveOwnerId(user, req.body?.ownerId),
        title,
        dueAt,
        status: 'open',
        relatedType,
        relatedId,
        relatedLabel,
        createdAt: ts,
        updatedAt: ts,
      };
      await store.saveRecord('tasks', record);
      res.status(201).json({ item: record });
    })
  );

  app.patch(
    '/api/tasks/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const record = await store.getRecord<TaskRecord>('tasks', id);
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
        if (val) record.relatedLabel = val;
        else delete record.relatedLabel;
      }
      if (req.body?.ownerId !== undefined && (user.role === 'Admin' || user.role === 'Manager')) {
        record.ownerId = await resolveOwnerId(user, req.body.ownerId);
      }
      if (req.body?.status === 'open' || req.body?.status === 'completed') {
        record.status = req.body.status;
      }
      record.updatedAt = nowIso();
      await store.saveRecord('tasks', record);
      res.json({ item: record });
    })
  );

  app.delete(
    '/api/tasks/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const existing = await store.getRecord<TaskRecord>('tasks', id);
      if (!existing) {
        res.status(404).json({ error: 'Task not found.' });
        return;
      }
      if (!canWriteRecord(req.authUser!, existing)) {
        res.status(403).json({ error: 'You can only delete tasks you own.' });
        return;
      }
      await store.deleteRecord('tasks', id);
      res.json({ ok: true });
    })
  );

  // ── Activities Collection ─────────────────────────────────────────────────
  app.get(
    '/api/activities',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      const relatedType = cleanString(req.query.relatedType, 20);
      const relatedId = cleanString(req.query.relatedId, 80);
      const [allActivities, users] = await Promise.all([
        store.listCollection<ActivityRecord>('activities'),
        store.listUsers(),
      ]);
      let items = scopeRecords(user, allActivities);
      if (relatedType && relatedId) {
        items = items.filter((a) => a.relatedType === relatedType && a.relatedId === relatedId);
      }
      items.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      res.json({ items, ownerNames: buildOwnerNameMap(users) });
    })
  );

  app.post(
    '/api/activities',
    requireAuth,
    asyncHandler(async (req, res) => {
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

      const targetRecord = await store.getRecord<BaseRecord>(
        relatedTypeToCollection(relatedType),
        relatedId
      );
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
      await store.saveRecord('activities', record);
      res.status(201).json({ item: record });
    })
  );

  // ── Reports (Admin & Manager only) ────────────────────────────────────────
  app.get(
    '/api/reports',
    requireAuth,
    requireRoles('Admin', 'Manager'),
    asyncHandler(async (req, res) => {
      const type = cleanString(req.query.type, 40) || 'revenue-by-owner';
      const range = cleanString(req.query.range, 30) || 'this-quarter';
      const snap = await store.loadSnapshot(['deals', 'leads', 'users']);

      const deals = snap.deals.filter((d) => isInReportRange(d.createdAt, range));
      const leads = snap.leads.filter((l) => isInReportRange(l.createdAt, range));

      if (type === 'pipeline-velocity') {
        const stages: DealStage[] = ['New', 'Qualified', 'Proposal', 'Negotiation'];
        const rows = stages.map((stage) => {
          const list = deals.filter((d) => d.stage === stage);
          const total = list.reduce((sum, d) => sum + d.value, 0);
          const share =
            deals.length > 0 ? `${Math.round((list.length / deals.length) * 1000) / 10}%` : '0%';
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
          const rate =
            srcLeads.length > 0 ? `${Math.round((qualified / srcLeads.length) * 1000) / 10}%` : '0%';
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

      const owners = snap.users.filter((u) => u.approved);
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
          cells: [
            owner.name,
            owner.role,
            String(won.length),
            winRate,
            formatINRServer(wonVal),
            formatINRServer(openVal),
          ],
          highlightIndex: 3,
        };
      });

      res.json({
        headers: ['Owner', 'Role', 'Deals Won', 'Win Rate', 'Won Revenue (INR)', 'Open Pipeline (INR)'],
        rows,
      });
    })
  );

  // ── Excel (.xlsx) Exports ─────────────────────────────────────────────────
  app.get(
    '/api/export/leads.xlsx',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      const q = cleanString(req.query.q, 100).toLowerCase();
      const status = cleanString(req.query.status, 30);
      const source = cleanString(req.query.source, 40);
      const ownerId = cleanString(req.query.ownerId, 60);
      const sortKey = cleanString(req.query.sortKey, 24) || 'createdAt';
      const sortDir = cleanString(req.query.sortDir, 8) === 'asc' ? 1 : -1;

      const snap = await store.loadSnapshot(['leads', 'users', 'activities']);
      const list = scopeRecords(user, snap.leads).filter((lead) => {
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
        const av =
          sortKey === 'name'
            ? a.name.toLowerCase()
            : sortKey === 'company'
            ? a.company.toLowerCase()
            : sortKey === 'source'
            ? (a.sourceLabel || a.source).toLowerCase()
            : sortKey === 'status'
            ? a.status.toLowerCase()
            : a.createdAt;
        const bv =
          sortKey === 'name'
            ? b.name.toLowerCase()
            : sortKey === 'company'
            ? b.company.toLowerCase()
            : sortKey === 'source'
            ? (b.sourceLabel || b.source).toLowerCase()
            : sortKey === 'status'
            ? b.status.toLowerCase()
            : b.createdAt;
        return av.localeCompare(bv) * sortDir;
      });

      const wb = new ExcelJS.Workbook();
      wb.creator = 'Meridian CRM';
      wb.created = new Date();
      buildLeadsSheet(wb, list, buildOwnerNameMap(snap.users), getConvertedLeadIds(snap.activities));
      await sendWorkbook(res, wb, `meridian-leads-${getISTDayKey(new Date())}.xlsx`);
    })
  );

  app.get(
    '/api/export/contacts.xlsx',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      const q = cleanString(req.query.q, 100).toLowerCase();
      const status = cleanString(req.query.status, 30);
      const source = cleanString(req.query.source, 40);
      const ownerId = cleanString(req.query.ownerId, 60);
      const sortKey = cleanString(req.query.sortKey, 24) || 'updatedAt';
      const sortDir = cleanString(req.query.sortDir, 8) === 'asc' ? 1 : -1;

      const snap = await store.loadSnapshot(['contacts', 'users']);
      const list = scopeRecords(user, snap.contacts).filter((c) => {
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
      buildContactsSheet(wb, list, buildOwnerNameMap(snap.users));
      await sendWorkbook(res, wb, `meridian-contacts-${getISTDayKey(new Date())}.xlsx`);
    })
  );

  app.get(
    '/api/export/deals.xlsx',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      const q = cleanString(req.query.q, 100).toLowerCase();
      const stage = cleanString(req.query.stage, 30);
      const ownerId = cleanString(req.query.ownerId, 60);
      const sortBy = cleanString(req.query.sortBy, 24) || 'updatedAt';

      const snap = await store.loadSnapshot(['deals', 'users']);
      const list = scopeRecords(user, snap.deals).filter((d) => {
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
      buildDealsSheet(wb, list, buildOwnerNameMap(snap.users));
      await sendWorkbook(res, wb, `meridian-deals-${getISTDayKey(new Date())}.xlsx`);
    })
  );

  app.get(
    '/api/export/tasks.xlsx',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      const q = cleanString(req.query.q, 100).toLowerCase();
      const tab = cleanString(req.query.tab, 20) || 'all';
      const ownerId = cleanString(req.query.ownerId, 60);
      const sortBy = cleanString(req.query.sortBy, 24) || 'dueAt-asc';

      const snap = await store.loadSnapshot(['tasks', 'users']);
      const list = scopeRecords(user, snap.tasks).filter((t) => {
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
      buildTasksSheet(wb, list, buildOwnerNameMap(snap.users));
      await sendWorkbook(res, wb, `meridian-tasks-${getISTDayKey(new Date())}.xlsx`);
    })
  );

  app.get(
    '/api/export/full-report.xlsx',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = req.authUser!;
      const range = parseDateRange(req.query.range, req.query.from, req.query.to);
      const snap = await store.loadSnapshot();
      const ownerNames = buildOwnerNameMap(snap.users);
      const convertedIds = getConvertedLeadIds(snap.activities);

      const leads = scopeRecords(user, snap.leads).filter((l) => isDateInRange(l.createdAt, range));
      const contacts = scopeRecords(user, snap.contacts).filter((c) => isDateInRange(c.createdAt, range));
      const companies = scopeRecords(user, snap.companies).filter((co) => isDateInRange(co.createdAt, range));
      const deals = scopeRecords(user, snap.deals).filter((d) => isDateInRange(d.createdAt, range));
      const tasks = scopeRecords(user, snap.tasks).filter((t) => isDateInRange(t.createdAt, range));
      const activities = scopeRecords(user, snap.activities).filter((a) =>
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
    })
  );

  // ── Users & Role Management ───────────────────────────────────────────────
  app.get(
    '/api/users',
    requireAuth,
    requireRoles('Admin', 'Manager'),
    asyncHandler(async (_req, res) => {
      const users = await store.listUsers();
      res.json({ items: users.map(sanitizeUser) });
    })
  );

  app.post(
    '/api/users',
    requireAuth,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
      const email = normalizeEmail(req.body?.email);
      const name = cleanString(req.body?.name, 80);
      const title = cleanString(req.body?.title, 80) || 'Team Member';
      const role = USER_ROLES.has(req.body?.role) ? (req.body.role as UserRole) : 'Sales';

      if (!EMAIL_RE.test(email) || !name) {
        res.status(400).json({ error: 'Valid email and name are required.' });
        return;
      }
      const existing = await store.getUserByEmail(email);
      if (existing) {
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
      await store.saveUser(record);
      res.status(201).json({ item: sanitizeUser(record) });
    })
  );

  app.patch(
    '/api/users/:id',
    requireAuth,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const users = await store.listUsers();
      const target = users.find((u) => u.id === id);
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const nextRole = USER_ROLES.has(req.body?.role) ? (req.body.role as UserRole) : target.role;
      const nextApproved =
        typeof req.body?.approved === 'boolean' ? req.body.approved : target.approved;

      if (target.role === 'Admin' && target.approved && (!nextApproved || nextRole !== 'Admin')) {
        const otherAdmins = users.filter(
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
      await store.saveUser(target);

      // Immediately revoke active sessions if access was removed
      if (!nextApproved) {
        await store.deleteUserSessions(target.id);
      }

      res.json({ item: sanitizeUser(target) });
    })
  );

  // ── API Keys & Persistent Request Logs (Admin only) ───────────────────────
  app.get(
    '/api/api-keys',
    requireAuth,
    requireRoles('Admin'),
    asyncHandler(async (_req, res) => {
      const keys = await store.listApiKeys();
      res.json({
        items: keys.map(({ keyHash: _omit, createdBy: _cb, ...rest }) => rest),
      });
    })
  );

  app.post(
    '/api/api-keys',
    requireAuth,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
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
        keyHash: hashToken(rawKey),
        revoked: false,
        createdAt: nowIso(),
        lastUsedAt: null,
        createdBy: req.authUser!.id,
      };
      await store.saveApiKey(record);

      const { keyHash: _omit, createdBy: _cb, ...summary } = record;
      res.status(201).json({ item: summary, secretOnce: rawKey });
    })
  );

  app.patch(
    '/api/api-keys/:id/revoke',
    requireAuth,
    requireRoles('Admin'),
    asyncHandler(async (req, res) => {
      const id = validateIdParam(req, res);
      if (!id) return;
      const record = await store.getApiKeyById(id);
      if (!record) {
        res.status(404).json({ error: 'API key not found.' });
        return;
      }
      record.revoked = true;
      await store.saveApiKey(record);
      const { keyHash: _omit, createdBy: _cb, ...summary } = record;
      res.json({ item: summary });
    })
  );

  app.get(
    '/api/api-logs',
    requireAuth,
    requireRoles('Admin'),
    asyncHandler(async (_req, res) => {
      const [logs, keys] = await Promise.all([store.listApiLogs(500), store.listApiKeys()]);
      res.json({
        items: logs,
        config: {
          endpoint: '/api/v1/leads',
          rateLimitPerMinute: V1_LEADS_RATE_LIMIT_MAX,
          maxBatchSize: V1_LEADS_MAX_BATCH,
          envSecretConfigured: Boolean(getEnvLeadsApiKey()),
          activeApiKeys: keys.filter((k) => !k.revoked && k.scope === 'Read/Write').length,
        },
      });
    })
  );

  // ── Public External Ingestion API: POST /api/v1/leads ────────────────────
  app.post(
    '/api/v1/leads',
    asyncHandler(async (req, res) => {
      const clientIp = getClientIp(req);
      const rawHeader = req.headers['x-api-key'];
      const providedKey = typeof rawHeader === 'string' ? rawHeader.trim() : '';
      const envLeadsKey = getEnvLeadsApiKey();

      let authenticated = false;
      let matchedKeyRecord: StoredApiKey | null = null;
      let actorLabel = `Missing API key (${clientIp})`;
      let rateBucket = `unauth:${clientIp}`;

      if (providedKey) {
        const envMatch =
          Boolean(envLeadsKey) && constantTimeStringEqual(providedKey, envLeadsKey);
        if (envMatch) {
          authenticated = true;
          actorLabel = 'Server Secret (LEADS_API_KEY)';
          rateBucket = 'key:env_leads_api_key';
        } else {
          const providedHash = hashToken(providedKey);
          const dbMatch = await store.findActiveApiKeyByHash(providedHash);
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
      }

      req.authActorLabel = actorLabel;

      const rate = await store.checkRateLimit(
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
          errorSummary: providedKey
            ? 'Invalid or revoked x-api-key header.'
            : 'Missing x-api-key header.',
        };
        res.status(401).json({
          error: providedKey
            ? 'Invalid or revoked x-api-key header.'
            : 'Missing x-api-key header.',
        });
        return;
      }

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

      const snap = await store.loadSnapshot(['leads', 'users']);
      const workingLeads = [...snap.leads];
      const adminUser = findDefaultAdminUser(snap.users);
      const ts = nowIso();
      let created = 0;
      let updated = 0;
      const rejectedRecords: Array<{
        index: number;
        externalId?: string;
        name?: string;
        reason: string;
      }> = [];
      const ops: BatchWriteOp[] = [];
      const dirtyLeadIds = new Set<string>();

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
        const hasValue =
          obj.value !== undefined && obj.value !== null && String(obj.value).trim() !== '';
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
          existing = workingLeads.find(
            (l) => l.externalId && l.externalId.trim().toLowerCase() === extLower
          );
        }
        if (!existing && email) {
          existing = workingLeads.find(
            (l) => l.email && l.email.trim().toLowerCase() === email
          );
        }
        if (!existing && phone) {
          existing = workingLeads.find((l) => l.phone && phonesMatch(l.phone, phone));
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
            if (mappedSource.sourceLabel) existing.sourceLabel = mappedSource.sourceLabel;
            else delete existing.sourceLabel;
          }
          if (parsedValue !== undefined) existing.value = parsedValue;
          if (notes) existing.notes = notes;
          existing.updatedAt = ts;
          dirtyLeadIds.add(existing.id);

          if (notes && notes !== prevNotes) {
            const act: ActivityRecord = {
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
            };
            ops.push({ type: 'set', collection: 'activities', id: act.id, data: act as unknown as Record<string, unknown> });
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
          workingLeads.unshift(lead);
          dirtyLeadIds.add(lead.id);

          if (notes) {
            const act: ActivityRecord = {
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
            };
            ops.push({ type: 'set', collection: 'activities', id: act.id, data: act as unknown as Record<string, unknown> });
          }
          created += 1;
        }
      }

      for (const lead of workingLeads) {
        if (dirtyLeadIds.has(lead.id)) {
          ops.push({ type: 'set', collection: 'leads', id: lead.id, data: lead as unknown as Record<string, unknown> });
        }
      }

      if (ops.length > 0) {
        await store.commitBatch(ops);
      }
      if (matchedKeyRecord) {
        await store.updateApiKeyLastUsed(matchedKeyRecord.id, ts).catch(() => {});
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
    })
  );

  // Unknown API routes return JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Error handler for API routes
  app.use('/api', (err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof StoreConfigError) {
      res.status(503).json({ error: err.message });
      return;
    }
    console.error('API error:', err.message);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
