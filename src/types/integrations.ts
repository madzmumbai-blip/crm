import type { ApiLogEntry } from './crm';

export type IntegrationTab =
  | 'overview'
  | 'webhooks'
  | 'api-keys'
  | 'docs'
  | 'activity';

export type WebhookTargetModule =
  | 'Leads'
  | 'Contacts'
  | 'Enquiries'
  | 'Deals'
  | 'Tasks';

export type FieldTransform =
  | 'none'
  | 'trim'
  | 'lowercase'
  | 'uppercase'
  | 'phone'
  | 'date'
  | 'number';

export interface FieldMappingRow {
  id: string;
  sourceField: string;
  targetField: string;
  transform: FieldTransform;
  required: boolean;
  fallback: string;
}

export interface WebhookEndpointConfig {
  id: string;
  name: string;
  description: string;
  targetModule: WebhookTargetModule;
  slug: string;
  eventType: string;
  active: boolean;
  sourceSystem: string;
  signingSecretHint?: string;
  createdAt?: string;
  updatedAt: string;
  fieldMappings: FieldMappingRow[];
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  maskedKey: string;
  scopes: string[];
  status: 'active' | 'revoked';
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookEventRecord {
  id: string;
  requestId?: string;
  webhookId?: string | null;
  timestamp: string;
  source: string;
  eventType: string;
  endpointPath: string;
  targetModule: string;
  status: 'Success' | 'Failed' | 'Pending';
  httpStatus: number | null;
  durationMs?: number;
  createdIds?: string[];
  updatedIds?: string[];
  rejectedCount?: number;
  errorMessage?: string;
  payloadSummary?: Record<string, unknown>;
}

export interface IntegrationHealthResponse {
  runtime?: 'vercel' | 'netlify' | 'netlify-preview';
  backendConnected?: boolean;
  operational?: boolean;
  databaseConnected?: boolean;
  database?: {
    configured: boolean;
    connected: boolean;
    schemaReady: boolean;
    missingTables: string[];
    error?: string;
  };
  encryption?: {
    configured: boolean;
  };
  auth?: {
    adminPasscodeConfigured: boolean;
    legacyApiKeyConfigured: boolean;
  };
  features?: {
    apiKeysOperational: boolean;
    webhooksOperational: boolean;
    enquiriesOperational: boolean;
  };
  checkedAt?: string;
}

export type ActivityFilterStatus = 'all' | 'success' | 'failed' | 'pending';
export type ActivitySourceFilter = 'all' | 'api' | 'webhook';

export interface UnifiedActivityRow {
  id: string;
  kind: 'api' | 'webhook';
  timestamp: string;
  source: string;
  eventType: string;
  endpoint: string;
  status: 'Success' | 'Failed' | 'Pending';
  httpStatus: number | null;
  latencyMs: number | null;
  summary: string;
  errorMessage?: string;
  rawApiLog?: ApiLogEntry;
  rawWebhookEvent?: WebhookEventRecord;
}

export const API_KEY_SCOPES: Array<{ value: string; label: string }> = [
  { value: 'leads:read', label: 'Leads: Read' },
  { value: 'leads:write', label: 'Leads: Write' },
  { value: 'contacts:read', label: 'Contacts: Read' },
  { value: 'contacts:write', label: 'Contacts: Write' },
  { value: 'companies:read', label: 'Companies: Read' },
  { value: 'enquiries:write', label: 'Enquiries: Write' },
  { value: 'webhooks:manage', label: 'Webhooks: Manage' },
];

export const WEBHOOK_MODULES: WebhookTargetModule[] = [
  'Leads',
  'Contacts',
  'Enquiries',
  'Deals',
  'Tasks',
];

export const FIELD_TRANSFORMS: Array<{ value: FieldTransform; label: string }> = [
  { value: 'none', label: 'No transform' },
  { value: 'trim', label: 'Trim whitespace' },
  { value: 'lowercase', label: 'Lowercase' },
  { value: 'uppercase', label: 'Uppercase' },
  { value: 'phone', label: 'Normalize phone' },
  { value: 'date', label: 'Normalize date (ISO)' },
  { value: 'number', label: 'Parse number (INR)' },
];

export const MODULE_CRM_FIELDS: Record<
  WebhookTargetModule,
  Array<{ key: string; label: string }>
> = {
  Leads: [
    { key: 'externalId', label: 'External ID (dedupe)' },
    { key: 'name', label: 'Full Name' },
    { key: 'email', label: 'Email Address' },
    { key: 'phone', label: 'Phone Number' },
    { key: 'company', label: 'Company Name' },
    { key: 'role', label: 'Job Title / Role' },
    { key: 'location', label: 'City / Location' },
    { key: 'source', label: 'Lead Source' },
    { key: 'status', label: 'Lead Status' },
    { key: 'value', label: 'Estimated Value (INR)' },
    { key: 'notes', label: 'Notes' },
  ],
  Contacts: [
    { key: 'externalId', label: 'External ID (dedupe)' },
    { key: 'name', label: 'Full Name' },
    { key: 'email', label: 'Email Address' },
    { key: 'phone', label: 'Phone Number' },
    { key: 'companyName', label: 'Company Name' },
    { key: 'role', label: 'Job Title / Role' },
    { key: 'location', label: 'City / Location' },
    { key: 'source', label: 'Source' },
    { key: 'status', label: 'Status' },
    { key: 'notes', label: 'Notes' },
    { key: 'value', label: 'Value (INR)' },
  ],
  Enquiries: [
    { key: 'externalId', label: 'External ID' },
    { key: 'subject', label: 'Enquiry Subject' },
    { key: 'name', label: 'Requester Name' },
    { key: 'email', label: 'Email Address' },
    { key: 'phone', label: 'Phone Number' },
    { key: 'company', label: 'Organization' },
    { key: 'message', label: 'Enquiry Message' },
    { key: 'source', label: 'Channel / Source' },
    { key: 'priority', label: 'Priority' },
  ],
  Deals: [
    { key: 'title', label: 'Deal Title' },
    { key: 'companyName', label: 'Company Name' },
    { key: 'value', label: 'Deal Value (INR)' },
    { key: 'stage', label: 'Pipeline Stage' },
    { key: 'closeDate', label: 'Expected Close Date' },
  ],
  Tasks: [
    { key: 'title', label: 'Task Title' },
    { key: 'dueAt', label: 'Due Date / Time (IST)' },
    { key: 'status', label: 'Task Status' },
    { key: 'relatedLabel', label: 'Related Record Label' },
  ],
};

export interface ApiDocEndpointSpec {
  id: string;
  method: 'POST';
  path: string;
  title: string;
  availability: 'Operational' | 'Requires PostgreSQL';
  summary: string;
  authRequirement: string;
  headers: Array<{ name: string; value: string; required: boolean; note: string }>;
  fields: Array<{ name: string; aliases?: string; type: string; note: string }>;
  examplePayload: string;
  responses: Array<{ status: number; label: string; body: string }>;
}

export const API_DOC_SPECS: ApiDocEndpointSpec[] = [
  {
    id: 'leads',
    method: 'POST',
    path: '/api/v1/leads',
    title: 'Create or Update Leads',
    availability: 'Operational',
    summary:
      'Accepts one JSON object or an array of up to 500 records. Field names are matched case-insensitively with alias support. Existing records match by externalId, email, or phone without overwriting saved values with blanks.',
    authRequirement:
      'Required header: x-api-key matching LEADS_API_KEY (or a scoped key with leads:write).',
    headers: [
      { name: 'Content-Type', value: 'application/json', required: true, note: 'JSON object or array body' },
      { name: 'x-api-key', value: '<YOUR_API_KEY>', required: true, note: 'Server-validated API key' },
    ],
    fields: [
      { name: 'name', aliases: 'full_name, fullName, first_name + last_name', type: 'string', note: 'Optional if another recognised field is present' },
      { name: 'phone', aliases: 'mobile, phone_number, contact_number', type: 'string', note: 'Used for deduplication' },
      { name: 'email', aliases: 'email_address', type: 'string', note: 'Used for deduplication' },
      { name: 'company', aliases: 'company_name, organization', type: 'string', note: 'Company display name' },
      { name: 'externalId', aliases: 'external_id', type: 'string', note: 'Primary external identifier for upsert' },
      { name: 'source', type: 'string', note: 'Lead attribution source label' },
      { name: 'value', type: 'number', note: 'Estimated value in INR' },
      { name: 'location', type: 'string', note: 'City / region' },
      { name: 'role', type: 'string', note: 'Contact designation / title' },
      { name: 'notes', type: 'string', note: 'Free-text notes' },
    ],
    examplePayload: JSON.stringify(
      [
        {
          externalId: 'web-lead-1042',
          full_name: 'Priya Sharma',
          phone_number: '+91 98765 43210',
          email_address: 'priya@example.com',
          company_name: 'Acme India Pvt Ltd',
          role: 'Head of Procurement',
          location: 'Mumbai',
          source: 'Inbound Web',
          value: 250000,
          notes: 'Requested product walkthrough via website form.',
        },
      ],
      null,
      2
    ),
    responses: [
      {
        status: 200,
        label: 'Success',
        body: JSON.stringify(
          {
            summary: { total: 1, created: 1, updated: 0, rejected: 0 },
            createdCount: 1,
            updatedCount: 0,
            rejectedCount: 0,
            createdIds: ['lead_<id>'],
            updatedIds: [],
            rejected: [],
          },
          null,
          2
        ),
      },
      {
        status: 400,
        label: 'Invalid JSON / Batch > 500',
        body: JSON.stringify({ error: 'Request body must be valid JSON.' }, null, 2),
      },
      {
        status: 401,
        label: 'Missing / Invalid API Key',
        body: JSON.stringify({ error: 'Missing or invalid x-api-key header.' }, null, 2),
      },
    ],
  },
  {
    id: 'contacts',
    method: 'POST',
    path: '/api/v1/contacts',
    title: 'Create or Update Contacts',
    availability: 'Operational',
    summary:
      'Accepts one JSON contact object or an array of up to 500. Uses case-insensitive alias mapping and non-blank upsert deduplication.',
    authRequirement:
      'Required header: x-api-key matching LEADS_API_KEY (or a scoped key with contacts:write).',
    headers: [
      { name: 'Content-Type', value: 'application/json', required: true, note: 'JSON object or array body' },
      { name: 'x-api-key', value: '<YOUR_API_KEY>', required: true, note: 'Server-validated API key' },
    ],
    fields: [
      { name: 'name', aliases: 'full_name, fullName, first_name + last_name', type: 'string', note: 'Contact full name' },
      { name: 'phone', aliases: 'mobile, phone_number, contact_number', type: 'string', note: 'Used for deduplication' },
      { name: 'email', aliases: 'email_address', type: 'string', note: 'Used for deduplication' },
      { name: 'company', aliases: 'company_name, organization', type: 'string', note: 'Associated company name' },
      { name: 'externalId', aliases: 'external_id', type: 'string', note: 'External CRM identifier' },
      { name: 'role', type: 'string', note: 'Job title' },
      { name: 'location', type: 'string', note: 'City / region' },
      { name: 'source', type: 'string', note: 'Attribution source' },
    ],
    examplePayload: JSON.stringify(
      {
        first_name: 'Rohan',
        last_name: 'Mehta',
        mobile: '+91 98200 12345',
        email_address: 'rohan@example.com',
        company_name: 'Nova Logistics',
        role: 'Operations Director',
        location: 'Bengaluru',
        source: 'Partner Referral',
      },
      null,
      2
    ),
    responses: [
      {
        status: 200,
        label: 'Success',
        body: JSON.stringify(
          {
            summary: { total: 1, created: 1, updated: 0, rejected: 0 },
            createdCount: 1,
            updatedCount: 0,
            rejectedCount: 0,
            createdIds: ['cnt_<id>'],
            updatedIds: [],
            rejected: [],
          },
          null,
          2
        ),
      },
      {
        status: 401,
        label: 'Unauthorized',
        body: JSON.stringify({ error: 'Missing or invalid x-api-key header.' }, null, 2),
      },
    ],
  },
  {
    id: 'enquiries',
    method: 'POST',
    path: '/api/v1/enquiries',
    title: 'Submit Customer Enquiry',
    availability: 'Requires PostgreSQL',
    summary:
      'Persists incoming website, portal, or support enquiries into the PostgreSQL enquiries table with externalId deduplication.',
    authRequirement:
      'Required header: x-api-key matching a scoped key with enquiries:write (or legacy LEADS_API_KEY).',
    headers: [
      { name: 'Content-Type', value: 'application/json', required: true, note: 'JSON object body' },
      { name: 'x-api-key', value: '<YOUR_API_KEY>', required: true, note: 'Server-validated API key' },
    ],
    fields: [
      { name: 'externalId', type: 'string', note: 'Optional idempotency key from source system' },
      { name: 'subject', type: 'string', note: 'Short enquiry summary' },
      { name: 'name', type: 'string', note: 'Requester full name' },
      { name: 'email', type: 'string', note: 'Requester email address' },
      { name: 'phone', type: 'string', note: 'Requester phone number' },
      { name: 'company', type: 'string', note: 'Organization name' },
      { name: 'message', type: 'string', note: 'Full enquiry message body' },
      { name: 'source', type: 'string', note: 'Origin channel' },
      { name: 'priority', type: 'string', note: 'Low | Normal | High' },
    ],
    examplePayload: JSON.stringify(
      {
        externalId: 'enq-2026-0081',
        subject: 'Enterprise pricing enquiry',
        name: 'Ananya Verma',
        email: 'ananya@example.com',
        phone: '+91 98111 22334',
        company: 'Horizon Retail',
        message: 'Looking for annual multi-branch licensing details.',
        source: 'Website Enquiry Form',
        priority: 'High',
      },
      null,
      2
    ),
    responses: [
      {
        status: 201,
        label: 'Created',
        body: JSON.stringify(
          { ok: true, requestId: 'req_<id>', action: 'created', enquiryId: 'enq_<id>' },
          null,
          2
        ),
      },
      {
        status: 503,
        label: 'Database Not Configured',
        body: JSON.stringify(
          {
            code: 'DATABASE_NOT_CONFIGURED',
            error: 'Render PostgreSQL is not configured. Set DATABASE_URL on the server to enable this feature.',
          },
          null,
          2
        ),
      },
    ],
  },
  {
    id: 'webhook-receiver',
    method: 'POST',
    path: '/api/webhooks/{slug}',
    title: 'Incoming Signed Webhook Receiver',
    availability: 'Requires PostgreSQL',
    summary:
      'Verifies HMAC-SHA256 signatures over `${timestamp}.${rawBody}` within a 5-minute replay window, applies persisted field mappings against an allowlist, deduplicates via idempotency keys, and writes delivery logs.',
    authRequirement:
      'Required headers: x-webhook-timestamp (Unix seconds) and x-webhook-signature (hex HMAC-SHA256 of `${timestamp}.${rawBody}`).',
    headers: [
      { name: 'Content-Type', value: 'application/json', required: true, note: 'Raw JSON webhook payload' },
      { name: 'x-webhook-timestamp', value: '<UNIX_SECONDS>', required: true, note: 'Must be within 5 minutes of server time' },
      { name: 'x-webhook-signature', value: '<HMAC_SHA256_HEX>', required: true, note: 'Signed with the endpoint secret' },
      { name: 'x-idempotency-key', value: '<UNIQUE_DELIVERY_ID>', required: false, note: 'Prevents duplicate processing on retries' },
    ],
    fields: [
      { name: 'event', type: 'string', note: 'Optional event type identifier' },
      { name: 'data', type: 'object', note: 'Nested payload fields resolved via configured mappings' },
    ],
    examplePayload: JSON.stringify(
      {
        event: 'lead.submitted',
        sentAt: '2026-12-29T12:00:00.000Z',
        data: {
          full_name: 'Vikram Nair',
          email_address: 'vikram@example.com',
          phone_number: '+91 98450 98765',
          company_name: 'Southwave Systems',
          utm_source: 'Inbound Web',
        },
      },
      null,
      2
    ),
    responses: [
      {
        status: 200,
        label: 'Processed',
        body: JSON.stringify(
          {
            ok: true,
            received: true,
            requestId: 'whreq_<id>',
            targetModule: 'Leads',
            action: 'created',
            recordId: 'lead_<id>',
          },
          null,
          2
        ),
      },
      {
        status: 401,
        label: 'Invalid Signature or Expired Timestamp',
        body: JSON.stringify({ error: 'Invalid webhook signature.' }, null, 2),
      },
      {
        status: 403,
        label: 'Inactive Webhook',
        body: JSON.stringify({ error: 'Webhook endpoint is currently disabled.' }, null, 2),
      },
    ],
  },
];
