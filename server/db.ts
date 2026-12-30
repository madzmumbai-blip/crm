import { Pool, type PoolClient, type QueryResultRow } from 'pg';

let sharedPool: Pool | null = null;
let sharedPoolUrl: string | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean((process.env.DATABASE_URL || '').trim());
}

function resolveSsl(databaseUrl: string): false | { rejectUnauthorized: boolean } {
  if (
    databaseUrl.includes('localhost') ||
    databaseUrl.includes('127.0.0.1') ||
    databaseUrl.includes('sslmode=disable')
  ) {
    return false;
  }
  return { rejectUnauthorized: true };
}

export function getPool(): Pool {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not configured on the server.');
  }
  if (!sharedPool || sharedPoolUrl !== databaseUrl) {
    sharedPool = new Pool({
      connectionString: databaseUrl,
      ssl: resolveSsl(databaseUrl),
      max: 5,
      idleTimeoutMillis: 15_000,
      connectionTimeoutMillis: 4_000,
    });
    sharedPoolUrl = databaseUrl;
  }
  return sharedPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<{ rows: T[]; rowCount: number }> {
  const pool = getPool();
  const res = await pool.query<T>(text, params);
  return { rows: res.rows, rowCount: res.rowCount ?? 0 };
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export interface DatabaseHealth {
  configured: boolean;
  connected: boolean;
  schemaReady: boolean;
  missingTables: string[];
  error?: string;
}

const REQUIRED_INTEGRATION_TABLES = [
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
];

export async function checkDatabaseHealth(): Promise<DatabaseHealth> {
  if (!isDatabaseConfigured()) {
    return {
      configured: false,
      connected: false,
      schemaReady: false,
      missingTables: REQUIRED_INTEGRATION_TABLES,
    };
  }

  try {
    await query('SELECT 1 AS ok');
    const res = await query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])`,
      [REQUIRED_INTEGRATION_TABLES]
    );
    const present = new Set(res.rows.map((r) => r.table_name));
    const missingTables = REQUIRED_INTEGRATION_TABLES.filter((t) => !present.has(t));
    return {
      configured: true,
      connected: true,
      schemaReady: missingTables.length === 0,
      missingTables,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      schemaReady: false,
      missingTables: REQUIRED_INTEGRATION_TABLES,
      error: err instanceof Error ? err.message : 'Unable to connect to PostgreSQL.',
    };
  }
}
