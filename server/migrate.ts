import fs from 'fs';
import path from 'path';
import type { PoolClient } from 'pg';
import { isDatabaseConfigured, withTransaction } from './db.js';

export const EXPECTED_SCHEMA_TABLES = [
  'crm_users',
  'companies',
  'leads',
  'contacts',
  'deals',
  'tasks',
  'activities',
  'enquiries',
  'api_keys',
  'webhook_configs',
  'webhook_field_mappings',
  'webhook_delivery_logs',
  'api_request_logs',
  'idempotency_records',
  'integration_settings',
  'auth_rate_limits',
] as const;

export const REQUIRED_WEBHOOK_TABLES = [
  'crm_users',
  'leads',
  'contacts',
  'companies',
  'deals',
  'tasks',
  'enquiries',
  'api_keys',
  'webhook_configs',
  'webhook_field_mappings',
  'webhook_delivery_logs',
  'api_request_logs',
  'idempotency_records',
] as const;

export interface SchemaMigrationResult {
  ok: boolean;
  createdTables: string[];
  existingTables: string[];
  missingTables: string[];
  missingRequiredTables: string[];
  schemaReady: boolean;
  webhookReady: boolean;
}

function sanitizeDbError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_DATABASE_URL]');
}

function loadSchemaSql(): string {
  const schemaPath = path.resolve(process.cwd(), 'db', 'schema.sql');
  if (!fs.existsSync(schemaPath)) {
    throw new Error('Schema file db/schema.sql is not available in this server deployment.');
  }
  return fs.readFileSync(schemaPath, 'utf8');
}

async function listPublicTables(client: PoolClient): Promise<Set<string>> {
  const res = await client.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_type = 'BASE TABLE'
     ORDER BY table_name`
  );
  return new Set(res.rows.map((r) => r.table_name));
}

/**
 * Executes db/schema.sql inside a single PostgreSQL transaction.
 * Strictly idempotent: uses IF NOT EXISTS guards and never drops/truncates tables or data.
 */
export async function runSchemaMigration(): Promise<SchemaMigrationResult> {
  if (!isDatabaseConfigured()) {
    throw new Error('DATABASE_URL is not configured on the server.');
  }

  const sql = loadSchemaSql();

  try {
    return await withTransaction(async (client) => {
      const before = await listPublicTables(client);
      await client.query(sql);
      const after = await listPublicTables(client);

      const createdTables = EXPECTED_SCHEMA_TABLES.filter(
        (t) => after.has(t) && !before.has(t)
      );
      const existingTables = EXPECTED_SCHEMA_TABLES.filter((t) => before.has(t));
      const missingTables = EXPECTED_SCHEMA_TABLES.filter((t) => !after.has(t));
      const missingRequiredTables = REQUIRED_WEBHOOK_TABLES.filter((t) => !after.has(t));

      return {
        ok: missingRequiredTables.length === 0,
        createdTables,
        existingTables,
        missingTables,
        missingRequiredTables,
        schemaReady: missingTables.length === 0,
        webhookReady: missingRequiredTables.length === 0,
      };
    });
  } catch (err) {
    throw new Error(sanitizeDbError(err));
  }
}
