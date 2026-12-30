import { getStore } from '@netlify/blobs';
import type {
  ActivityRecord,
  ApiLogEntry,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  LeadRecord,
  TaskRecord,
  UserRecord,
} from '../../../src/types/crm.js';

export const STORE_NAME = 'meridian-crm';

export const PREFIXES = {
  leads: 'leads/',
  contacts: 'contacts/',
  companies: 'companies/',
  deals: 'deals/',
  tasks: 'tasks/',
  activities: 'activities/',
  logs: 'logs/',
} as const;

export const ADMIN_USER: UserRecord = {
  id: 'usr_admin',
  ownerId: 'usr_admin',
  email: 'admin@meridian.local',
  name: 'Workspace Admin',
  role: 'Admin',
  approved: true,
  title: 'Administrator',
  activated: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export interface BlobListResult {
  blobs: Array<{ key: string }>;
  cursor?: string;
}

export interface BlobStoreLike {
  get(key: string, options: { type: 'json'; consistency?: 'strong' | 'eventual' }): Promise<unknown>;
  setJSON(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string }): Promise<BlobListResult>;
  listAll?(prefix: string): Promise<unknown[]>;
}

let customStoreOverride: BlobStoreLike | null = null;

/**
 * Used strictly by local verification scripts when running outside Netlify runtime.
 * Never called in production.
 */
export function setStoreOverrideForTest(store: BlobStoreLike | null): void {
  customStoreOverride = store;
}

export function getCrmStore(): BlobStoreLike {
  if (customStoreOverride) {
    return customStoreOverride;
  }
  return getStore({
    name: STORE_NAME,
    consistency: 'strong',
  }) as unknown as BlobStoreLike;
}

export async function getRecord<T>(prefix: string, id: string): Promise<T | null> {
  if (!id || typeof id !== 'string') return null;
  const store = getCrmStore();
  const data = await store.get(`${prefix}${id}`, { type: 'json', consistency: 'strong' });
  return (data as T | null) ?? null;
}

export async function putRecord<T>(prefix: string, id: string, record: T): Promise<void> {
  const store = getCrmStore();
  await store.setJSON(`${prefix}${id}`, record);
}

export async function deleteRecord(prefix: string, id: string): Promise<void> {
  const store = getCrmStore();
  await store.delete(`${prefix}${id}`);
}

export async function listKeys(prefix: string): Promise<string[]> {
  const store = getCrmStore();
  const keys: string[] = [];
  let cursor: string | undefined;
  let guard = 0;
  do {
    const page = await store.list({ prefix, cursor });
    for (const item of page.blobs || []) {
      if (item?.key) keys.push(item.key);
    }
    cursor = page.cursor;
    guard += 1;
  } while (cursor && guard < 100);
  return keys;
}

export async function listRecords<T>(prefix: string): Promise<T[]> {
  const store = getCrmStore();
  if (typeof store.listAll === 'function') {
    const items = await store.listAll(prefix);
    return items.filter((item): item is T => Boolean(item && typeof item === 'object'));
  }
  const keys = await listKeys(prefix);
  if (keys.length === 0) return [];

  const results: T[] = [];
  const BATCH_SIZE = 40;
  for (let i = 0; i < keys.length; i += BATCH_SIZE) {
    const chunk = keys.slice(i, i + BATCH_SIZE);
    const items = await Promise.all(
      chunk.map((key) =>
        store
          .get(key, { type: 'json', consistency: 'strong' })
          .then((v) => v as T | null)
          .catch(() => null)
      )
    );
    for (const item of items) {
      if (item && typeof item === 'object') {
        results.push(item);
      }
    }
  }
  return results;
}

export function buildOwnerNames(): Record<string, string> {
  return { [ADMIN_USER.id]: ADMIN_USER.name };
}

export async function appendApiLog(entry: Omit<ApiLogEntry, 'id' | 'timestamp'>): Promise<void> {
  try {
    const id = `${String(Date.now()).padStart(14, '0')}_${Math.random().toString(36).slice(2, 8)}`;
    const record: ApiLogEntry = {
      id,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    await putRecord(PREFIXES.logs, id, record);
  } catch {
    // Logging must never break API requests
  }
}

export async function getAllLeads(): Promise<LeadRecord[]> {
  return listRecords<LeadRecord>(PREFIXES.leads);
}
export async function getAllContacts(): Promise<ContactRecord[]> {
  return listRecords<ContactRecord>(PREFIXES.contacts);
}
export async function getAllCompanies(): Promise<CompanyRecord[]> {
  return listRecords<CompanyRecord>(PREFIXES.companies);
}
export async function getAllDeals(): Promise<DealRecord[]> {
  return listRecords<DealRecord>(PREFIXES.deals);
}
export async function getAllTasks(): Promise<TaskRecord[]> {
  return listRecords<TaskRecord>(PREFIXES.tasks);
}
export async function getAllActivities(): Promise<ActivityRecord[]> {
  return listRecords<ActivityRecord>(PREFIXES.activities);
}
export async function getAllLogs(): Promise<ApiLogEntry[]> {
  const logs = await listRecords<ApiLogEntry>(PREFIXES.logs);
  return logs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}
