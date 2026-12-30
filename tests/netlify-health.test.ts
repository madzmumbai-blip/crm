import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  getApiKeysHealthStatus,
  getWebhookHealthStatus,
} from '../src/lib/integrationHealth.ts';
import type { IntegrationHealthResponse } from '../src/types/integrations.ts';

function makeHealth(overrides: Partial<IntegrationHealthResponse> = {}): IntegrationHealthResponse {
  return {
    runtime: 'netlify',
    backendConnected: true,
    database: {
      configured: true,
      connected: true,
      schemaReady: true,
      missingTables: [],
    },
    encryption: {
      configured: true,
    },
    auth: {
      adminPasscodeConfigured: true,
      legacyApiKeyConfigured: true,
    },
    features: {
      apiKeysOperational: true,
      webhooksOperational: true,
      enquiriesOperational: true,
    },
    ...overrides,
  };
}

describe('Webhook health-check UI state classification', () => {
  it('returns loading state while health request is in flight', () => {
    const res = getWebhookHealthStatus(null, true, null);
    assert.equal(res.state, 'loading');
    assert.equal(res.isError, false);
    assert.equal(res.canInitializeSchema, false);
    assert.ok(res.message && !res.message.includes('DATABASE_URL'));
  });

  it('returns check_failed and never blames DATABASE_URL when health request errors', () => {
    const res = getWebhookHealthStatus(null, false, 'Server returned HTTP 500');
    assert.equal(res.state, 'check_failed');
    assert.equal(res.isError, true);
    assert.equal(res.canInitializeSchema, false);
    assert.equal(res.message, 'Server returned HTTP 500');
    assert.ok(!res.message?.includes('DATABASE_URL'));
    assert.ok(!res.message?.includes('APP_ENCRYPTION_KEY'));
  });

  it('returns check_failed with generic message when health is null without explicit error', () => {
    const res = getWebhookHealthStatus(null, false, null);
    assert.equal(res.state, 'check_failed');
    assert.equal(res.isError, true);
    assert.ok(res.message && !res.message.includes('DATABASE_URL'));
    assert.ok(res.message && !res.message.includes('APP_ENCRYPTION_KEY'));
  });

  it('reports both DATABASE_URL and APP_ENCRYPTION_KEY when both are missing', () => {
    const health = makeHealth({
      database: { configured: false, connected: false, schemaReady: false, missingTables: ['leads'] },
      encryption: { configured: false },
      features: { apiKeysOperational: false, webhooksOperational: false, enquiriesOperational: false },
    });
    const res = getWebhookHealthStatus(health, false, null);
    assert.equal(res.state, 'db_not_configured');
    assert.ok(res.message?.includes('DATABASE_URL'));
    assert.ok(res.message?.includes('APP_ENCRYPTION_KEY'));
    assert.equal(res.canInitializeSchema, false);
  });

  it('reports only DATABASE_URL when encryption key is already configured', () => {
    const health = makeHealth({
      database: { configured: false, connected: false, schemaReady: false, missingTables: ['leads'] },
      encryption: { configured: true },
      features: { apiKeysOperational: false, webhooksOperational: false, enquiriesOperational: false },
    });
    const res = getWebhookHealthStatus(health, false, null);
    assert.equal(res.state, 'db_not_configured');
    assert.ok(res.message?.includes('DATABASE_URL'));
    assert.ok(!res.message?.includes('APP_ENCRYPTION_KEY'));
  });

  it('reports db_disconnected when DATABASE_URL is set but PostgreSQL is unreachable', () => {
    const health = makeHealth({
      database: { configured: true, connected: false, schemaReady: false, missingTables: ['leads'] },
      features: { apiKeysOperational: false, webhooksOperational: false, enquiriesOperational: false },
    });
    const res = getWebhookHealthStatus(health, false, null);
    assert.equal(res.state, 'db_disconnected');
    assert.equal(res.isError, true);
    assert.equal(res.canInitializeSchema, false);
  });

  it('reports schema_missing with Initialize Database enabled when tables are missing', () => {
    const health = makeHealth({
      database: {
        configured: true,
        connected: true,
        schemaReady: false,
        missingTables: ['webhook_configs'],
      },
      features: { apiKeysOperational: false, webhooksOperational: false, enquiriesOperational: false },
    });
    const res = getWebhookHealthStatus(health, false, null);
    assert.equal(res.state, 'schema_missing');
    assert.equal(res.canInitializeSchema, true);
    assert.ok(res.message?.includes('db/schema.sql'));
  });

  it('reports encryption_missing when DB and schema are ready but APP_ENCRYPTION_KEY is missing', () => {
    const health = makeHealth({
      encryption: { configured: false },
      features: { apiKeysOperational: true, webhooksOperational: false, enquiriesOperational: true },
    });
    const res = getWebhookHealthStatus(health, false, null);
    assert.equal(res.state, 'encryption_missing');
    assert.ok(res.message?.includes('APP_ENCRYPTION_KEY'));
    assert.ok(!res.message?.includes('DATABASE_URL'));
    assert.equal(res.canInitializeSchema, false);
  });

  it('returns ready when database, schema, and encryption key are configured', () => {
    const res = getWebhookHealthStatus(makeHealth(), false, null);
    assert.equal(res.state, 'ready');
    assert.equal(res.message, null);
    assert.equal(res.isError, false);
  });
});

describe('API keys health-check UI state classification', () => {
  it('returns loading state while health request is in flight', () => {
    const res = getApiKeysHealthStatus(null, true, null);
    assert.equal(res.state, 'loading');
    assert.ok(res.message && !res.message.includes('DATABASE_URL'));
  });

  it('returns check_failed and never blames DATABASE_URL when health request fails', () => {
    const res = getApiKeysHealthStatus(null, false, 'Network unavailable');
    assert.equal(res.state, 'check_failed');
    assert.equal(res.isError, true);
    assert.equal(res.message, 'Network unavailable');
    assert.ok(!res.message?.includes('DATABASE_URL'));
  });

  it('returns db_not_configured when DATABASE_URL is missing', () => {
    const health = makeHealth({
      database: { configured: false, connected: false, schemaReady: false, missingTables: ['api_keys'] },
    });
    const res = getApiKeysHealthStatus(health, false, null);
    assert.equal(res.state, 'db_not_configured');
    assert.ok(res.message?.includes('DATABASE_URL'));
  });

  it('returns db_disconnected when PostgreSQL cannot be reached', () => {
    const health = makeHealth({
      database: { configured: true, connected: false, schemaReady: false, missingTables: ['api_keys'] },
    });
    const res = getApiKeysHealthStatus(health, false, null);
    assert.equal(res.state, 'db_disconnected');
    assert.equal(res.isError, true);
  });

  it('returns schema_missing with Initialize Database enabled when schema is missing', () => {
    const health = makeHealth({
      database: { configured: true, connected: true, schemaReady: false, missingTables: ['api_keys'] },
    });
    const res = getApiKeysHealthStatus(health, false, null);
    assert.equal(res.state, 'schema_missing');
    assert.equal(res.canInitializeSchema, true);
  });

  it('returns ready even when APP_ENCRYPTION_KEY is missing', () => {
    const health = makeHealth({
      encryption: { configured: false },
      features: { apiKeysOperational: true, webhooksOperational: false, enquiriesOperational: true },
    });
    const res = getApiKeysHealthStatus(health, false, null);
    assert.equal(res.state, 'ready');
    assert.equal(res.message, null);
  });
});

describe('Netlify configuration and runtime label', () => {
  const rootDir = path.resolve(import.meta.dirname, '..');

  it('includes db/schema.sql and preserves esbuild + external_node_modules in netlify.toml', () => {
    const toml = fs.readFileSync(path.join(rootDir, 'netlify.toml'), 'utf8');
    const functionsSection = toml.split('[functions]')[1]?.split('[[redirects]]')[0] || '';
    assert.match(functionsSection, /node_bundler\s*=\s*"esbuild"/);
    assert.match(functionsSection, /external_node_modules\s*=\s*\[[^\]]*"exceljs"[^\]]*\]/);
    assert.match(functionsSection, /external_node_modules\s*=\s*\[[^\]]*"pg"[^\]]*\]/);
    assert.match(functionsSection, /included_files\s*=\s*\[[^\]]*"db\/schema\.sql"[^\]]*\]/);
    assert.equal(fs.existsSync(path.join(rootDir, 'db', 'schema.sql')), true);
  });

  it('distinguishes production Netlify from netlify-preview in netlify/functions/api.ts', () => {
    const apiSrc = fs.readFileSync(path.join(rootDir, 'netlify', 'functions', 'api.ts'), 'utf8');
    assert.match(apiSrc, /export function resolveNetlifyRuntime\(\)/);
    assert.match(apiSrc, /process\.env\.NETLIFY === 'true' && process\.env\.NETLIFY_DEV !== 'true'/);
    assert.ok(!apiSrc.includes("runtime: 'netlify-preview'"));

    // Evaluate the exact expression across environment combinations.
    const resolve = (env: { NETLIFY?: string; NETLIFY_DEV?: string }) =>
      env.NETLIFY === 'true' && env.NETLIFY_DEV !== 'true' ? 'netlify' : 'netlify-preview';
    assert.equal(resolve({ NETLIFY: 'true' }), 'netlify');
    assert.equal(resolve({ NETLIFY: 'true', NETLIFY_DEV: 'false' }), 'netlify');
    assert.equal(resolve({ NETLIFY: 'true', NETLIFY_DEV: 'true' }), 'netlify-preview');
    assert.equal(resolve({}), 'netlify-preview');
  });
});
