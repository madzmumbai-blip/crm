import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { cert, getApp, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type {
  ActivityRecord,
  ApiLogEntry,
  BatchWriteOp,
  CompanyRecord,
  ContactRecord,
  CrmCollectionName,
  CrmSnapshot,
  DealRecord,
  LeadRecord,
  StoredApiKey,
  StoredRateLimit,
  StoredSession,
  StoredUser,
  TaskRecord,
} from './types';

export const FIRST_ADMIN_EMAIL = 'madzmumbai@gmail.com';
export const ROOT_ADMIN_ID = 'usr_admin_root';
export const MAX_STORED_API_LOGS = 500;

export class StoreConfigError extends Error {
  status = 503;
  constructor(message: string) {
    super(message);
    this.name = 'StoreConfigError';
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetMs: number;
}

export interface CrmStore {
  readonly mode: 'firestore' | 'local-json';
  ensureReady(): Promise<void>;

  // Users
  listUsers(): Promise<StoredUser[]>;
  getUserById(id: string): Promise<StoredUser | null>;
  getUserByEmail(email: string): Promise<StoredUser | null>;
  saveUser(user: StoredUser): Promise<void>;
  claimUserPassword(
    userId: string,
    passwordHash: string,
    name: string | null,
    updatedAt: string
  ): Promise<{ claimed: true; user: StoredUser } | { claimed: false; reason: 'not_found' | 'not_approved' | 'already_claimed' }>;

  // Generic CRM records
  listCollection<T>(name: CrmCollectionName): Promise<T[]>;
  getRecord<T>(name: CrmCollectionName, id: string): Promise<T | null>;
  saveRecord<T extends { id: string }>(name: CrmCollectionName, record: T): Promise<void>;
  deleteRecord(name: CrmCollectionName, id: string): Promise<void>;
  commitBatch(ops: BatchWriteOp[]): Promise<void>;
  loadSnapshot(collections?: CrmCollectionName[]): Promise<CrmSnapshot>;

  // Sessions (stored hashed — zero server memory required)
  createSession(userId: string, email: string, ttlMs: number): Promise<string>;
  getSession(rawToken: string): Promise<StoredSession | null>;
  deleteSession(rawToken: string): Promise<void>;
  deleteUserSessions(userId: string): Promise<void>;

  // API keys
  listApiKeys(): Promise<StoredApiKey[]>;
  getApiKeyById(id: string): Promise<StoredApiKey | null>;
  findActiveApiKeyByHash(keyHash: string): Promise<StoredApiKey | null>;
  saveApiKey(key: StoredApiKey): Promise<void>;
  updateApiKeyLastUsed(id: string, lastUsedAt: string): Promise<void>;

  // API logs
  pushApiLog(entry: Omit<ApiLogEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: string }): Promise<void>;
  listApiLogs(limit?: number): Promise<ApiLogEntry[]>;

  // Rate limiting (atomic in Firestore across all serverless instances)
  checkRateLimit(bucketKey: string, limit: number, windowMs: number): Promise<RateLimitResult>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function constantTimeEqual(a: string, b: string): boolean {
  const ah = crypto.createHash('sha256').update(a).digest();
  const bh = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ah, bh);
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function createRootAdminUser(): StoredUser {
  const ts = nowIso();
  return {
    id: ROOT_ADMIN_ID,
    ownerId: ROOT_ADMIN_ID,
    email: FIRST_ADMIN_EMAIL,
    name: 'Workspace Admin',
    role: 'Admin',
    approved: true,
    title: 'Administrator',
    passwordHash: null,
    createdAt: ts,
    updatedAt: ts,
  };
}

function emptySnapshot(): CrmSnapshot {
  return {
    users: [],
    companies: [],
    leads: [],
    contacts: [],
    deals: [],
    tasks: [],
    activities: [],
  };
}

function parsePrivateKey(raw: string): string {
  let key = raw.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, '\n');
}

export function hasFirestoreEnvConfig(): boolean {
  const hasJson = Boolean((process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim());
  const hasParts =
    Boolean((process.env.FIREBASE_PROJECT_ID || '').trim()) &&
    Boolean((process.env.FIREBASE_CLIENT_EMAIL || '').trim()) &&
    Boolean((process.env.FIREBASE_PRIVATE_KEY || '').trim());
  return hasJson || hasParts;
}

function readServiceAccountFromEnv(): ServiceAccount {
  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawJson) {
    let decoded = rawJson;
    if (!decoded.startsWith('{')) {
      try {
        decoded = Buffer.from(rawJson, 'base64').toString('utf8');
      } catch {
        throw new StoreConfigError(
          'FIREBASE_SERVICE_ACCOUNT_JSON is neither valid JSON nor valid base64-encoded JSON.'
        );
      }
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(decoded) as Record<string, unknown>;
    } catch {
      throw new StoreConfigError('FIREBASE_SERVICE_ACCOUNT_JSON could not be parsed as JSON.');
    }
    const projectId = String(parsed.project_id || parsed.projectId || '').trim();
    const clientEmail = String(parsed.client_email || parsed.clientEmail || '').trim();
    const privateKeyRaw = String(parsed.private_key || parsed.privateKey || '');
    if (!projectId || !clientEmail || !privateKeyRaw) {
      throw new StoreConfigError(
        'FIREBASE_SERVICE_ACCOUNT_JSON must contain project_id, client_email, and private_key.'
      );
    }
    return {
      projectId,
      clientEmail,
      privateKey: parsePrivateKey(privateKeyRaw),
    };
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY || '';
  const missing: string[] = [];
  if (!projectId) missing.push('FIREBASE_PROJECT_ID');
  if (!clientEmail) missing.push('FIREBASE_CLIENT_EMAIL');
  if (!privateKeyRaw.trim()) missing.push('FIREBASE_PRIVATE_KEY');

  if (missing.length > 0) {
    throw new StoreConfigError(
      `Firestore is not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON, or set: ${missing.join(', ')}.`
    );
  }

  return {
    projectId,
    clientEmail,
    privateKey: parsePrivateKey(privateKeyRaw),
  };
}

let cachedFirestore: Firestore | null = null;

function getFirestoreInstance(): Firestore {
  if (cachedFirestore) return cachedFirestore;
  const serviceAccount = readServiceAccountFromEnv();
  const app = getApps().length
    ? getApp()
    : initializeApp({
        credential: cert(serviceAccount),
        projectId: serviceAccount.projectId,
      });
  const databaseId = (process.env.FIRESTORE_DATABASE_ID || '').trim();
  const db = databaseId && databaseId !== '(default)' ? getFirestore(app, databaseId) : getFirestore(app);
  try {
    db.settings({ ignoreUndefinedProperties: true });
  } catch {
    // Settings may already be locked on warm reuse
  }
  cachedFirestore = db;
  return db;
}

// ── Firestore Implementation (Zero local files, zero server memory state) ───
class FirestoreCrmStore implements CrmStore {
  readonly mode = 'firestore' as const;
  private readyPromise: Promise<void> | null = null;

  private get db(): Firestore {
    return getFirestoreInstance();
  }

  async ensureReady(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = this.bootstrapRootAdmin().catch((err) => {
        this.readyPromise = null;
        throw err;
      });
    }
    return this.readyPromise;
  }

  private async bootstrapRootAdmin(): Promise<void> {
    const db = this.db;
    const usersCol = db.collection('users');
    const existing = await usersCol.where('email', '==', FIRST_ADMIN_EMAIL).limit(1).get();
    if (!existing.empty) return;

    const adminRef = usersCol.doc(ROOT_ADMIN_ID);
    const rootDoc = createRootAdminUser();
    try {
      await adminRef.create(stripUndefined(rootDoc));
    } catch (err: unknown) {
      // Code 6 = ALREADY_EXISTS (safe race across concurrent serverless cold starts)
      const code = (err as { code?: number | string })?.code;
      if (code !== 6 && code !== 'already-exists') {
        throw err;
      }
    }
  }

  async listUsers(): Promise<StoredUser[]> {
    await this.ensureReady();
    const snap = await this.db.collection('users').get();
    return snap.docs.map((d) => ({ ...(d.data() as StoredUser), id: d.id }));
  }

  async getUserById(id: string): Promise<StoredUser | null> {
    await this.ensureReady();
    const doc = await this.db.collection('users').doc(id).get();
    if (!doc.exists) return null;
    return { ...(doc.data() as StoredUser), id: doc.id };
  }

  async getUserByEmail(email: string): Promise<StoredUser | null> {
    await this.ensureReady();
    const normalized = email.trim().toLowerCase();
    const snap = await this.db.collection('users').where('email', '==', normalized).limit(1).get();
    if (snap.empty) return null;
    const d = snap.docs[0];
    return { ...(d.data() as StoredUser), id: d.id };
  }

  async saveUser(user: StoredUser): Promise<void> {
    await this.ensureReady();
    await this.db.collection('users').doc(user.id).set(stripUndefined(user));
  }

  async claimUserPassword(
    userId: string,
    passwordHash: string,
    name: string | null,
    updatedAt: string
  ): Promise<
    | { claimed: true; user: StoredUser }
    | { claimed: false; reason: 'not_found' | 'not_approved' | 'already_claimed' }
  > {
    await this.ensureReady();
    const ref = this.db.collection('users').doc(userId);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { claimed: false, reason: 'not_found' as const };
      const current = { ...(snap.data() as StoredUser), id: snap.id };
      if (!current.approved) return { claimed: false, reason: 'not_approved' as const };
      if (current.passwordHash) return { claimed: false, reason: 'already_claimed' as const };

      const updated: StoredUser = {
        ...current,
        passwordHash,
        name: name || current.name,
        updatedAt,
      };
      tx.set(ref, stripUndefined(updated));
      return { claimed: true, user: updated };
    });
  }

  async listCollection<T>(name: CrmCollectionName): Promise<T[]> {
    await this.ensureReady();
    const snap = await this.db.collection(name).get();
    return snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
  }

  async getRecord<T>(name: CrmCollectionName, id: string): Promise<T | null> {
    await this.ensureReady();
    const doc = await this.db.collection(name).doc(id).get();
    if (!doc.exists) return null;
    return { ...(doc.data() as T), id: doc.id };
  }

  async saveRecord<T extends { id: string }>(name: CrmCollectionName, record: T): Promise<void> {
    await this.ensureReady();
    await this.db.collection(name).doc(record.id).set(stripUndefined(record));
  }

  async deleteRecord(name: CrmCollectionName, id: string): Promise<void> {
    await this.ensureReady();
    await this.db.collection(name).doc(id).delete();
  }

  async commitBatch(ops: BatchWriteOp[]): Promise<void> {
    if (ops.length === 0) return;
    await this.ensureReady();
    const chunkSize = 400; // Keep below Firestore's 500-operation WriteBatch limit
    for (let i = 0; i < ops.length; i += chunkSize) {
      const chunk = ops.slice(i, i + chunkSize);
      const batch = this.db.batch();
      for (const op of chunk) {
        const ref = this.db.collection(op.collection).doc(op.id);
        if (op.type === 'delete') {
          batch.delete(ref);
        } else if (op.data) {
          batch.set(ref, stripUndefined(op.data));
        }
      }
      await batch.commit();
    }
  }

  async loadSnapshot(collections?: CrmCollectionName[]): Promise<CrmSnapshot> {
    await this.ensureReady();
    const targets = new Set<CrmCollectionName>(
      collections || ['users', 'companies', 'leads', 'contacts', 'deals', 'tasks', 'activities']
    );
    const snap = emptySnapshot();
    const tasks: Array<Promise<void>> = [];

    if (targets.has('users')) {
      tasks.push(this.listUsers().then((rows) => { snap.users = rows; }));
    }
    if (targets.has('companies')) {
      tasks.push(this.listCollection<CompanyRecord>('companies').then((rows) => { snap.companies = rows; }));
    }
    if (targets.has('leads')) {
      tasks.push(this.listCollection<LeadRecord>('leads').then((rows) => { snap.leads = rows; }));
    }
    if (targets.has('contacts')) {
      tasks.push(this.listCollection<ContactRecord>('contacts').then((rows) => { snap.contacts = rows; }));
    }
    if (targets.has('deals')) {
      tasks.push(this.listCollection<DealRecord>('deals').then((rows) => { snap.deals = rows; }));
    }
    if (targets.has('tasks')) {
      tasks.push(this.listCollection<TaskRecord>('tasks').then((rows) => { snap.tasks = rows; }));
    }
    if (targets.has('activities')) {
      tasks.push(this.listCollection<ActivityRecord>('activities').then((rows) => { snap.activities = rows; }));
    }

    await Promise.all(tasks);
    return snap;
  }

  async createSession(userId: string, email: string, ttlMs: number): Promise<string> {
    await this.ensureReady();
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const createdMs = Date.now();
    const expiresAtMs = createdMs + ttlMs;
    const doc: StoredSession = {
      id: tokenHash,
      userId,
      email,
      createdAt: new Date(createdMs).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresAtMs,
    };
    await this.db.collection('sessions').doc(tokenHash).set(doc);
    return rawToken;
  }

  async getSession(rawToken: string): Promise<StoredSession | null> {
    if (!rawToken || rawToken.length < 16 || rawToken.length > 256) return null;
    await this.ensureReady();
    const tokenHash = hashToken(rawToken);
    const ref = this.db.collection('sessions').doc(tokenHash);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const session = snap.data() as StoredSession;
    if (typeof session.expiresAtMs !== 'number' || Date.now() > session.expiresAtMs) {
      await ref.delete().catch(() => {});
      return null;
    }
    return { ...session, id: snap.id };
  }

  async deleteSession(rawToken: string): Promise<void> {
    if (!rawToken || rawToken.length < 16 || rawToken.length > 256) return;
    await this.ensureReady();
    await this.db.collection('sessions').doc(hashToken(rawToken)).delete().catch(() => {});
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.ensureReady();
    const snap = await this.db.collection('sessions').where('userId', '==', userId).get();
    if (snap.empty) return;
    const ops: BatchWriteOp[] = snap.docs.map((d) => ({
      type: 'delete',
      collection: 'sessions',
      id: d.id,
    }));
    await this.commitBatch(ops);
  }

  async listApiKeys(): Promise<StoredApiKey[]> {
    await this.ensureReady();
    const snap = await this.db.collection('apiKeys').get();
    return snap.docs
      .map((d) => ({ ...(d.data() as StoredApiKey), id: d.id }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getApiKeyById(id: string): Promise<StoredApiKey | null> {
    await this.ensureReady();
    const doc = await this.db.collection('apiKeys').doc(id).get();
    if (!doc.exists) return null;
    return { ...(doc.data() as StoredApiKey), id: doc.id };
  }

  async findActiveApiKeyByHash(keyHash: string): Promise<StoredApiKey | null> {
    await this.ensureReady();
    const snap = await this.db
      .collection('apiKeys')
      .where('keyHash', '==', keyHash)
      .where('revoked', '==', false)
      .limit(1)
      .get();
    if (snap.empty) return null;
    const d = snap.docs[0];
    const data = { ...(d.data() as StoredApiKey), id: d.id };
    return constantTimeEqual(keyHash, data.keyHash) ? data : null;
  }

  async saveApiKey(key: StoredApiKey): Promise<void> {
    await this.ensureReady();
    await this.db.collection('apiKeys').doc(key.id).set(stripUndefined(key));
  }

  async updateApiKeyLastUsed(id: string, lastUsedAt: string): Promise<void> {
    await this.ensureReady();
    await this.db.collection('apiKeys').doc(id).update({ lastUsedAt });
  }

  async pushApiLog(
    entry: Omit<ApiLogEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: string }
  ): Promise<void> {
    await this.ensureReady();
    const id = entry.id || makeId('log');
    const logDoc: ApiLogEntry = {
      ...entry,
      id,
      timestamp: entry.timestamp || nowIso(),
    };
    await this.db.collection('apiLogs').doc(id).set(stripUndefined(logDoc));
  }

  async listApiLogs(limit = MAX_STORED_API_LOGS): Promise<ApiLogEntry[]> {
    await this.ensureReady();
    const capped = Math.max(1, Math.min(MAX_STORED_API_LOGS, limit));
    const snap = await this.db
      .collection('apiLogs')
      .orderBy('timestamp', 'desc')
      .limit(capped)
      .get();
    return snap.docs.map((d) => ({ ...(d.data() as ApiLogEntry), id: d.id }));
  }

  async checkRateLimit(bucketKey: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    await this.ensureReady();
    const bucketId = hashToken(bucketKey);
    const ref = this.db.collection('rateLimits').doc(bucketId);
    const now = Date.now();

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        const next: StoredRateLimit = {
          windowStartMs: now,
          count: 1,
          updatedAtMs: now,
        };
        tx.set(ref, next);
        return { allowed: true, remaining: Math.max(0, limit - 1), resetMs: windowMs };
      }

      const data = snap.data() as StoredRateLimit;
      const elapsed = now - (data.windowStartMs || 0);
      if (elapsed >= windowMs) {
        const resetDoc: StoredRateLimit = {
          windowStartMs: now,
          count: 1,
          updatedAtMs: now,
        };
        tx.set(ref, resetDoc);
        return { allowed: true, remaining: Math.max(0, limit - 1), resetMs: windowMs };
      }

      const resetMs = Math.max(1000, windowMs - elapsed);
      if ((data.count || 0) >= limit) {
        return { allowed: false, remaining: 0, resetMs };
      }

      const nextCount = (data.count || 0) + 1;
      tx.set(ref, {
        windowStartMs: data.windowStartMs,
        count: nextCount,
        updatedAtMs: now,
      });
      return {
        allowed: true,
        remaining: Math.max(0, limit - nextCount),
        resetMs,
      };
    });
  }
}

// ── Local JSON Fallback (ONLY for local dev / AI Studio preview when no Firestore creds are set) ─
interface LocalStoreFile extends CrmSnapshot {
  apiKeys: StoredApiKey[];
  apiLogs: ApiLogEntry[];
  sessions: StoredSession[];
  rateLimits: Record<string, StoredRateLimit>;
}

class LocalJsonCrmStore implements CrmStore {
  readonly mode = 'local-json' as const;
  private readonly dataDir: string;
  private readonly dataFile: string;
  private data: LocalStoreFile;

  constructor() {
    this.dataDir = path.resolve(process.env.CRM_DATA_DIR || path.join(process.cwd(), 'data'));
    this.dataFile = path.join(this.dataDir, 'crm-store.json');
    this.data = this.readFile();
  }

  private emptyFile(): LocalStoreFile {
    return {
      users: [createRootAdminUser()],
      companies: [],
      leads: [],
      contacts: [],
      deals: [],
      tasks: [],
      activities: [],
      apiKeys: [],
      apiLogs: [],
      sessions: [],
      rateLimits: {},
    };
  }

  private readFile(): LocalStoreFile {
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true });
      }
      if (!fs.existsSync(this.dataFile)) {
        const initial = this.emptyFile();
        this.writeFile(initial);
        return initial;
      }
      const raw = fs.readFileSync(this.dataFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<LocalStoreFile>;
      const fallback = this.emptyFile();
      const loaded: LocalStoreFile = {
        users: Array.isArray(parsed.users) && parsed.users.length > 0 ? parsed.users : fallback.users,
        companies: Array.isArray(parsed.companies) ? parsed.companies : [],
        leads: Array.isArray(parsed.leads) ? parsed.leads : [],
        contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
        deals: Array.isArray(parsed.deals) ? parsed.deals : [],
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        activities: Array.isArray(parsed.activities) ? parsed.activities : [],
        apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
        apiLogs: Array.isArray(parsed.apiLogs) ? parsed.apiLogs.slice(0, MAX_STORED_API_LOGS) : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        rateLimits:
          parsed.rateLimits && typeof parsed.rateLimits === 'object' ? parsed.rateLimits : {},
      };
      if (!loaded.users.some((u) => u.email === FIRST_ADMIN_EMAIL)) {
        loaded.users.unshift(createRootAdminUser());
        this.writeFile(loaded);
      }
      return loaded;
    } catch {
      return this.emptyFile();
    }
  }

  private writeFile(data: LocalStoreFile): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
    const tmpFile = `${this.dataFile}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpFile, this.dataFile);
  }

  private persist(): void {
    this.writeFile(this.data);
  }

  async ensureReady(): Promise<void> {
    if (!this.data.users.some((u) => u.email === FIRST_ADMIN_EMAIL)) {
      this.data.users.unshift(createRootAdminUser());
      this.persist();
    }
  }

  async listUsers(): Promise<StoredUser[]> {
    return this.data.users.map((u) => ({ ...u }));
  }

  async getUserById(id: string): Promise<StoredUser | null> {
    const found = this.data.users.find((u) => u.id === id);
    return found ? { ...found } : null;
  }

  async getUserByEmail(email: string): Promise<StoredUser | null> {
    const normalized = email.trim().toLowerCase();
    const found = this.data.users.find((u) => u.email === normalized);
    return found ? { ...found } : null;
  }

  async saveUser(user: StoredUser): Promise<void> {
    const idx = this.data.users.findIndex((u) => u.id === user.id);
    if (idx === -1) this.data.users.push({ ...user });
    else this.data.users[idx] = { ...user };
    this.persist();
  }

  async claimUserPassword(
    userId: string,
    passwordHash: string,
    name: string | null,
    updatedAt: string
  ): Promise<
    | { claimed: true; user: StoredUser }
    | { claimed: false; reason: 'not_found' | 'not_approved' | 'already_claimed' }
  > {
    const user = this.data.users.find((u) => u.id === userId);
    if (!user) return { claimed: false, reason: 'not_found' };
    if (!user.approved) return { claimed: false, reason: 'not_approved' };
    if (user.passwordHash) return { claimed: false, reason: 'already_claimed' };
    user.passwordHash = passwordHash;
    if (name) user.name = name;
    user.updatedAt = updatedAt;
    this.persist();
    return { claimed: true, user: { ...user } };
  }

  async listCollection<T>(name: CrmCollectionName): Promise<T[]> {
    return (this.data[name] as unknown as Array<Record<string, unknown>>).map((r) => ({ ...r })) as T[];
  }

  async getRecord<T>(name: CrmCollectionName, id: string): Promise<T | null> {
    const list = this.data[name] as unknown as Array<{ id: string }>;
    const found = list.find((r) => r.id === id);
    return found ? ({ ...found } as T) : null;
  }

  async saveRecord<T extends { id: string }>(name: CrmCollectionName, record: T): Promise<void> {
    const list = this.data[name] as unknown as Array<{ id: string }>;
    const idx = list.findIndex((r) => r.id === record.id);
    if (idx === -1) list.unshift(stripUndefined({ ...record }));
    else list[idx] = stripUndefined({ ...record });
    this.persist();
  }

  async deleteRecord(name: CrmCollectionName, id: string): Promise<void> {
    const list = this.data[name] as unknown as Array<{ id: string }>;
    const idx = list.findIndex((r) => r.id === id);
    if (idx !== -1) {
      list.splice(idx, 1);
      this.persist();
    }
  }

  async commitBatch(ops: BatchWriteOp[]): Promise<void> {
    if (ops.length === 0) return;
    for (const op of ops) {
      const target = this.data[op.collection] as unknown as Array<{ id: string }>;
      const idx = target.findIndex((r) => r.id === op.id);
      if (op.type === 'delete') {
        if (idx !== -1) target.splice(idx, 1);
      } else if (op.data) {
        const clean = stripUndefined({ ...op.data, id: op.id }) as { id: string };
        if (idx === -1) target.unshift(clean);
        else target[idx] = clean;
      }
    }
    this.persist();
  }

  async loadSnapshot(collections?: CrmCollectionName[]): Promise<CrmSnapshot> {
    const targets = new Set<CrmCollectionName>(
      collections || ['users', 'companies', 'leads', 'contacts', 'deals', 'tasks', 'activities']
    );
    const snap = emptySnapshot();
    if (targets.has('users')) snap.users = await this.listUsers();
    if (targets.has('companies')) snap.companies = await this.listCollection<CompanyRecord>('companies');
    if (targets.has('leads')) snap.leads = await this.listCollection<LeadRecord>('leads');
    if (targets.has('contacts')) snap.contacts = await this.listCollection<ContactRecord>('contacts');
    if (targets.has('deals')) snap.deals = await this.listCollection<DealRecord>('deals');
    if (targets.has('tasks')) snap.tasks = await this.listCollection<TaskRecord>('tasks');
    if (targets.has('activities')) snap.activities = await this.listCollection<ActivityRecord>('activities');
    return snap;
  }

  async createSession(userId: string, email: string, ttlMs: number): Promise<string> {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const now = Date.now();
    this.data.sessions = this.data.sessions.filter((s) => s.expiresAtMs > now);
    this.data.sessions.unshift({
      id: tokenHash,
      userId,
      email,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
      expiresAtMs: now + ttlMs,
    });
    this.persist();
    return rawToken;
  }

  async getSession(rawToken: string): Promise<StoredSession | null> {
    if (!rawToken || rawToken.length < 16 || rawToken.length > 256) return null;
    const tokenHash = hashToken(rawToken);
    const session = this.data.sessions.find((s) => s.id === tokenHash);
    if (!session) return null;
    if (Date.now() > session.expiresAtMs) {
      this.data.sessions = this.data.sessions.filter((s) => s.id !== tokenHash);
      this.persist();
      return null;
    }
    return { ...session };
  }

  async deleteSession(rawToken: string): Promise<void> {
    if (!rawToken) return;
    const tokenHash = hashToken(rawToken);
    const before = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((s) => s.id !== tokenHash);
    if (this.data.sessions.length !== before) this.persist();
  }

  async deleteUserSessions(userId: string): Promise<void> {
    const before = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((s) => s.userId !== userId);
    if (this.data.sessions.length !== before) this.persist();
  }

  async listApiKeys(): Promise<StoredApiKey[]> {
    return this.data.apiKeys
      .map((k) => ({ ...k }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getApiKeyById(id: string): Promise<StoredApiKey | null> {
    const found = this.data.apiKeys.find((k) => k.id === id);
    return found ? { ...found } : null;
  }

  async findActiveApiKeyByHash(keyHash: string): Promise<StoredApiKey | null> {
    const found = this.data.apiKeys.find(
      (k) => !k.revoked && constantTimeEqual(keyHash, k.keyHash)
    );
    return found ? { ...found } : null;
  }

  async saveApiKey(key: StoredApiKey): Promise<void> {
    const idx = this.data.apiKeys.findIndex((k) => k.id === key.id);
    if (idx === -1) this.data.apiKeys.unshift({ ...key });
    else this.data.apiKeys[idx] = { ...key };
    this.persist();
  }

  async updateApiKeyLastUsed(id: string, lastUsedAt: string): Promise<void> {
    const found = this.data.apiKeys.find((k) => k.id === id);
    if (found) {
      found.lastUsedAt = lastUsedAt;
      this.persist();
    }
  }

  async pushApiLog(
    entry: Omit<ApiLogEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: string }
  ): Promise<void> {
    this.data.apiLogs.unshift(
      stripUndefined({
        ...entry,
        id: entry.id || makeId('log'),
        timestamp: entry.timestamp || nowIso(),
      })
    );
    if (this.data.apiLogs.length > MAX_STORED_API_LOGS) {
      this.data.apiLogs.length = MAX_STORED_API_LOGS;
    }
    this.persist();
  }

  async listApiLogs(limit = MAX_STORED_API_LOGS): Promise<ApiLogEntry[]> {
    return this.data.apiLogs.slice(0, Math.max(1, Math.min(MAX_STORED_API_LOGS, limit)));
  }

  async checkRateLimit(bucketKey: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const bucketId = hashToken(bucketKey);
    const now = Date.now();
    const current = this.data.rateLimits[bucketId];
    if (!current || now - current.windowStartMs >= windowMs) {
      this.data.rateLimits[bucketId] = { windowStartMs: now, count: 1, updatedAtMs: now };
      return { allowed: true, remaining: Math.max(0, limit - 1), resetMs: windowMs };
    }
    const resetMs = Math.max(1000, windowMs - (now - current.windowStartMs));
    if (current.count >= limit) {
      return { allowed: false, remaining: 0, resetMs };
    }
    current.count += 1;
    current.updatedAtMs = now;
    return { allowed: true, remaining: Math.max(0, limit - current.count), resetMs };
  }
}

export function createStore(): CrmStore {
  const isVercel = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
  if (isVercel || hasFirestoreEnvConfig()) {
    return new FirestoreCrmStore();
  }
  return new LocalJsonCrmStore();
}
