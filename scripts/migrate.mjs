import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SCHEMA_PATH = path.join(ROOT_DIR, 'db', 'schema.sql');
const ENV_PATH = path.join(ROOT_DIR, '.env');

const EXPECTED_SCHEMA_TABLES = [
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
];

const REQUIRED_WEBHOOK_TABLES = [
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

/**
 * Loads KEY=VALUE pairs from a local .env file without overriding existing
 * environment variables and without ever logging secret values.
 */
function loadDotEnvIfPresent() {
  if (!fs.existsSync(ENV_PATH)) return;
  const content = fs.readFileSync(ENV_PATH, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) continue;
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function resolveSsl(databaseUrl) {
  if (
    databaseUrl.includes('localhost') ||
    databaseUrl.includes('127.0.0.1') ||
    databaseUrl.includes('sslmode=disable')
  ) {
    return false;
  }
  return { rejectUnauthorized: true };
}

function isValidPostgresUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:';
  } catch {
    return false;
  }
}

async function listPublicTables(client) {
  const res = await client.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_type = 'BASE TABLE'
     ORDER BY table_name`
  );
  return new Set(res.rows.map((r) => r.table_name));
}

function sanitizeErrorMessage(err) {
  const msg = err instanceof Error ? err.message : String(err);
  // Ensure no connection string credentials ever slip into stderr output.
  return msg.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_DATABASE_URL]');
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  loadDotEnvIfPresent();

  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    console.error('ERROR: DATABASE_URL is not set.');
    console.error('Set DATABASE_URL in your environment or local .env file and re-run.');
    process.exit(1);
  }

  if (!isValidPostgresUrl(databaseUrl)) {
    console.error('ERROR: DATABASE_URL is not a valid postgres:// or postgresql:// URL.');
    process.exit(1);
  }

  if (!fs.existsSync(SCHEMA_PATH)) {
    console.error(`ERROR: Schema file not found at ${SCHEMA_PATH}`);
    process.exit(1);
  }

  const ssl = resolveSsl(databaseUrl);
  const client = new Client({
    connectionString: databaseUrl,
    ssl,
    connectionTimeoutMillis: 8_000,
    statement_timeout: 30_000,
  });

  let inTransaction = false;

  try {
    console.log(`Connecting to PostgreSQL (SSL: ${ssl ? 'enabled' : 'disabled'})...`);
    await client.connect();
    console.log('Connected successfully.');

    const beforeTables = await listPublicTables(client);
    const missingBefore = EXPECTED_SCHEMA_TABLES.filter((t) => !beforeTables.has(t));

    if (checkOnly) {
      const existingExpected = EXPECTED_SCHEMA_TABLES.filter((t) => beforeTables.has(t));
      const missingWebhook = REQUIRED_WEBHOOK_TABLES.filter((t) => !beforeTables.has(t));
      console.log(`Existing tables (${existingExpected.length}/${EXPECTED_SCHEMA_TABLES.length}): ${existingExpected.length ? existingExpected.join(', ') : 'none'}`);
      console.log(`Missing tables (${missingBefore.length}): ${missingBefore.length ? missingBefore.join(', ') : 'none'}`);
      if (missingWebhook.length === 0) {
        console.log('Verification PASSED: All webhook and integration tables exist.');
        process.exit(0);
      } else {
        console.log(`Verification FAILED: Missing required tables: ${missingWebhook.join(', ')}`);
        process.exit(1);
      }
    }

    const sql = fs.readFileSync(SCHEMA_PATH, 'utf8');
    console.log('Applying db/schema.sql inside a transaction...');
    await client.query('BEGIN');
    inTransaction = true;
    await client.query(sql);
    await client.query('COMMIT');
    inTransaction = false;
    console.log('Transaction committed.');

    const afterTables = await listPublicTables(client);
    const createdTables = EXPECTED_SCHEMA_TABLES.filter(
      (t) => afterTables.has(t) && !beforeTables.has(t)
    );
    const alreadyExistedTables = EXPECTED_SCHEMA_TABLES.filter((t) => beforeTables.has(t));
    const missingAfter = EXPECTED_SCHEMA_TABLES.filter((t) => !afterTables.has(t));
    const missingWebhook = REQUIRED_WEBHOOK_TABLES.filter((t) => !afterTables.has(t));

    console.log('');
    console.log('Migration Summary:');
    console.log(`  Created (${createdTables.length}): ${createdTables.length ? createdTables.join(', ') : 'none'}`);
    console.log(`  Already existed (${alreadyExistedTables.length}): ${alreadyExistedTables.length ? alreadyExistedTables.join(', ') : 'none'}`);
    console.log(`  Missing (${missingAfter.length}): ${missingAfter.length ? missingAfter.join(', ') : 'none'}`);

    if (missingWebhook.length > 0) {
      console.error(`ERROR: Required webhook tables still missing: ${missingWebhook.join(', ')}`);
      process.exit(1);
    }

    console.log('');
    console.log(
      `Verification PASSED: All ${REQUIRED_WEBHOOK_TABLES.length} required webhook/integration tables and ${EXPECTED_SCHEMA_TABLES.length} schema tables exist.`
    );
  } catch (err) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
        console.error('Transaction rolled back due to an error.');
      } catch {
        // Ignore rollback failure when connection dropped.
      }
    }
    console.error(`Migration failed: ${sanitizeErrorMessage(err)}`);
    process.exit(1);
  } finally {
    await client.end().catch(() => {});
  }
}

main();
