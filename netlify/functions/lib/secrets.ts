import { getStore } from '@netlify/blobs';
import crypto from 'crypto';

export const SECRETS_STORE_NAME = 'meridian-crm-secrets';
const SESSION_SECRET_KEY = 'secrets/session_secret';
const LEADS_API_KEY_KEY = 'secrets/leads_api_key';

export type SecretSource = 'env' | 'blob';

export interface StoredSecretRecord {
  value: string;
  createdAt: string;
  updatedAt: string;
}

export interface SecretInfo {
  value: string;
  source: SecretSource;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface SecretBlobStoreLike {
  get(key: string, options: { type: 'json'; consistency?: 'strong' | 'eventual' }): Promise<unknown>;
  setJSON(
    key: string,
    value: unknown,
    options?: { onlyIfNew?: boolean }
  ): Promise<{ modified: boolean; etag?: string }>;
}

let testSecretStoreOverride: SecretBlobStoreLike | null = null;

/**
 * Used strictly by local verification scripts when running outside Netlify runtime.
 * Never called in production.
 */
export function setSecretStoreOverrideForTest(store: SecretBlobStoreLike | null): void {
  testSecretStoreOverride = store;
}

function getSecretStore(): SecretBlobStoreLike {
  if (testSecretStoreOverride) {
    return testSecretStoreOverride;
  }
  return getStore({
    name: SECRETS_STORE_NAME,
    consistency: 'strong',
  }) as unknown as SecretBlobStoreLike;
}

function generate32ByteSecret(format: 'hex' | 'base64url'): string {
  return crypto.randomBytes(32).toString(format);
}

async function readOrCreateSecret(
  key: string,
  envVarName: 'SESSION_SECRET' | 'LEADS_API_KEY',
  format: 'hex' | 'base64url'
): Promise<SecretInfo> {
  const envValue = (process.env[envVarName] || '').trim();
  if (envValue) {
    return {
      value: envValue,
      source: 'env',
      createdAt: null,
      updatedAt: null,
    };
  }

  const store = getSecretStore();
  const existing = (await store.get(key, {
    type: 'json',
    consistency: 'strong',
  })) as StoredSecretRecord | null;

  if (existing && typeof existing.value === 'string' && existing.value.trim()) {
    return {
      value: existing.value.trim(),
      source: 'blob',
      createdAt: existing.createdAt || null,
      updatedAt: existing.updatedAt || null,
    };
  }

  const now = new Date().toISOString();
  const candidate: StoredSecretRecord = {
    value: generate32ByteSecret(format),
    createdAt: now,
    updatedAt: now,
  };

  // Atomic conditional write ("create only if new") so concurrent instances agree on one value.
  const writeResult = await store.setJSON(key, candidate, { onlyIfNew: true });
  if (writeResult && writeResult.modified === false) {
    const winner = (await store.get(key, {
      type: 'json',
      consistency: 'strong',
    })) as StoredSecretRecord | null;
    if (winner && typeof winner.value === 'string' && winner.value.trim()) {
      return {
        value: winner.value.trim(),
        source: 'blob',
        createdAt: winner.createdAt || null,
        updatedAt: winner.updatedAt || null,
      };
    }
    throw new Error(`Failed to read existing ${envVarName} after concurrent write.`);
  }

  return {
    value: candidate.value,
    source: 'blob',
    createdAt: candidate.createdAt,
    updatedAt: candidate.updatedAt,
  };
}

export async function getSessionSecretInfo(): Promise<SecretInfo> {
  return readOrCreateSecret(SESSION_SECRET_KEY, 'SESSION_SECRET', 'hex');
}

export async function getLeadsApiKeyInfo(): Promise<SecretInfo> {
  return readOrCreateSecret(LEADS_API_KEY_KEY, 'LEADS_API_KEY', 'base64url');
}

export function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 8) return '•'.repeat(Math.max(8, value.length));
  return `${'•'.repeat(18)}${value.slice(-4)}`;
}

export async function regenerateLeadsApiKey(): Promise<
  | { ok: true; info: SecretInfo }
  | { ok: false; status: number; error: string }
> {
  const envValue = (process.env.LEADS_API_KEY || '').trim();
  if (envValue) {
    return {
      ok: false,
      status: 409,
      error: 'LEADS_API_KEY is set as an environment variable and cannot be regenerated from Settings.',
    };
  }

  const store = getSecretStore();
  const existing = (await store.get(LEADS_API_KEY_KEY, {
    type: 'json',
    consistency: 'strong',
  })) as StoredSecretRecord | null;

  const now = new Date().toISOString();
  const updated: StoredSecretRecord = {
    value: generate32ByteSecret('base64url'),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  await store.setJSON(LEADS_API_KEY_KEY, updated);
  return {
    ok: true,
    info: {
      value: updated.value,
      source: 'blob',
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    },
  };
}
