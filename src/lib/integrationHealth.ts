import type { IntegrationHealthResponse } from '../types/integrations';

export type IntegrationHealthState =
  | 'loading'
  | 'check_failed'
  | 'db_not_configured'
  | 'db_disconnected'
  | 'schema_missing'
  | 'encryption_missing'
  | 'ready';

export interface IntegrationHealthStatus {
  state: IntegrationHealthState;
  message: string | null;
  canInitializeSchema: boolean;
  isError: boolean;
}

export function getWebhookHealthStatus(
  health: IntegrationHealthResponse | null,
  healthLoading: boolean,
  healthError: string | null
): IntegrationHealthStatus {
  if (healthLoading) {
    return {
      state: 'loading',
      message: 'Checking database and webhook service status…',
      canInitializeSchema: false,
      isError: false,
    };
  }

  if (healthError || !health) {
    return {
      state: 'check_failed',
      message:
        healthError ||
        'Unable to verify integration status from the server. Retry or check server function logs.',
      canInitializeSchema: false,
      isError: true,
    };
  }

  if (!health.database?.configured) {
    const missingEncryption = health.encryption?.configured === false;
    return {
      state: 'db_not_configured',
      message: missingEncryption
        ? 'Connect Render PostgreSQL (DATABASE_URL) and set APP_ENCRYPTION_KEY on the server to register and process webhook endpoints.'
        : 'Connect Render PostgreSQL (DATABASE_URL) on the server to register and process webhook endpoints.',
      canInitializeSchema: false,
      isError: false,
    };
  }

  if (!health.database.connected) {
    return {
      state: 'db_disconnected',
      message: 'Unable to reach PostgreSQL. Verify DATABASE_URL and TLS settings to enable webhooks.',
      canInitializeSchema: false,
      isError: true,
    };
  }

  if (!health.database.schemaReady) {
    return {
      state: 'schema_missing',
      message: 'Apply db/schema.sql to PostgreSQL before creating webhook endpoints.',
      canInitializeSchema: true,
      isError: false,
    };
  }

  if (health.encryption && !health.encryption.configured) {
    return {
      state: 'encryption_missing',
      message:
        'Configure APP_ENCRYPTION_KEY on the server to encrypt webhook signing secrets and activate endpoints.',
      canInitializeSchema: false,
      isError: false,
    };
  }

  return {
    state: 'ready',
    message: null,
    canInitializeSchema: false,
    isError: false,
  };
}

export function getApiKeysHealthStatus(
  health: IntegrationHealthResponse | null,
  healthLoading: boolean,
  healthError: string | null
): IntegrationHealthStatus {
  if (healthLoading) {
    return {
      state: 'loading',
      message: 'Checking database status for scoped API keys…',
      canInitializeSchema: false,
      isError: false,
    };
  }

  if (healthError || !health) {
    return {
      state: 'check_failed',
      message:
        healthError ||
        'Unable to verify integration status from the server. Retry or check server function logs.',
      canInitializeSchema: false,
      isError: true,
    };
  }

  if (!health.database?.configured) {
    return {
      state: 'db_not_configured',
      message:
        'Connect Render PostgreSQL (DATABASE_URL) to create and manage additional scoped API keys. Your primary LEADS_API_KEY above remains active.',
      canInitializeSchema: false,
      isError: false,
    };
  }

  if (!health.database.connected) {
    return {
      state: 'db_disconnected',
      message: 'Unable to connect to PostgreSQL. Verify DATABASE_URL to enable scoped API key management.',
      canInitializeSchema: false,
      isError: true,
    };
  }

  if (!health.database.schemaReady) {
    return {
      state: 'schema_missing',
      message: 'Apply db/schema.sql to PostgreSQL before creating scoped API keys.',
      canInitializeSchema: true,
      isError: false,
    };
  }

  return {
    state: 'ready',
    message: null,
    canInitializeSchema: false,
    isError: false,
  };
}
