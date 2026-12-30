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

export type FieldTransform = 'none' | 'trim' | 'lowercase' | 'phone' | 'number';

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
  updatedAt: string;
  fieldMappings: FieldMappingRow[];
}

export type CredentialScope = 'Ingest (Write)' | 'Read Only' | 'Webhook Signing';
export type CredentialDraftStatus =
  | 'Pending Backend'
  | 'Revoked (Draft)';

export interface CredentialDraft {
  id: string;
  label: string;
  scope: CredentialScope;
  modules: WebhookTargetModule[];
  status: CredentialDraftStatus;
  placeholderRef: string;
  createdAt: string;
  lastRotatedAt: string | null;
}

export interface WebhookEventRecord {
  id: string;
  timestamp: string;
  source: string;
  eventType: string;
  endpointPath: string;
  targetModule: WebhookTargetModule;
  status: 'Success' | 'Failed' | 'Pending';
  httpStatus: number | null;
  errorMessage?: string;
  payloadPreview?: string;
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
  { value: 'phone', label: 'Normalize phone' },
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

export const INITIAL_WEBHOOK_DRAFTS: WebhookEndpointConfig[] = [
  {
    id: 'wh_draft_web_leads',
    name: 'Website Lead Form',
    description: 'Draft mapping for incoming website enquiry forms into CRM Leads.',
    targetModule: 'Leads',
    slug: 'website-leads',
    eventType: 'lead.submitted',
    active: false,
    sourceSystem: 'Website Form (Planned)',
    updatedAt: new Date().toISOString(),
    fieldMappings: [
      {
        id: 'fm_1',
        sourceField: 'full_name',
        targetField: 'name',
        transform: 'trim',
        required: true,
        fallback: '',
      },
      {
        id: 'fm_2',
        sourceField: 'email_address',
        targetField: 'email',
        transform: 'lowercase',
        required: false,
        fallback: '',
      },
      {
        id: 'fm_3',
        sourceField: 'phone_number',
        targetField: 'phone',
        transform: 'phone',
        required: false,
        fallback: '',
      },
      {
        id: 'fm_4',
        sourceField: 'company_name',
        targetField: 'company',
        transform: 'trim',
        required: false,
        fallback: '',
      },
      {
        id: 'fm_5',
        sourceField: 'utm_source',
        targetField: 'source',
        transform: 'trim',
        required: false,
        fallback: 'Inbound Web',
      },
    ],
  },
  {
    id: 'wh_draft_contacts_sync',
    name: 'Third-Party Contact Sync',
    description: 'Draft endpoint for syncing customer contact records from external tools.',
    targetModule: 'Contacts',
    slug: 'contacts-sync',
    eventType: 'contact.upserted',
    active: false,
    sourceSystem: 'External App (Planned)',
    updatedAt: new Date().toISOString(),
    fieldMappings: [
      {
        id: 'fm_c1',
        sourceField: 'contact.name',
        targetField: 'name',
        transform: 'trim',
        required: true,
        fallback: '',
      },
      {
        id: 'fm_c2',
        sourceField: 'contact.email',
        targetField: 'email',
        transform: 'lowercase',
        required: false,
        fallback: '',
      },
      {
        id: 'fm_c3',
        sourceField: 'contact.mobile',
        targetField: 'phone',
        transform: 'phone',
        required: false,
        fallback: '',
      },
    ],
  },
  {
    id: 'wh_draft_enquiries',
    name: 'Customer Enquiries Intake',
    description: 'Draft endpoint for general enquiries once the Enquiries backend module is wired.',
    targetModule: 'Enquiries',
    slug: 'customer-enquiries',
    eventType: 'enquiry.created',
    active: false,
    sourceSystem: 'Support / Portal (Planned)',
    updatedAt: new Date().toISOString(),
    fieldMappings: [
      {
        id: 'fm_e1',
        sourceField: 'subject',
        targetField: 'subject',
        transform: 'trim',
        required: true,
        fallback: 'General Enquiry',
      },
      {
        id: 'fm_e2',
        sourceField: 'sender.name',
        targetField: 'name',
        transform: 'trim',
        required: false,
        fallback: '',
      },
      {
        id: 'fm_e3',
        sourceField: 'sender.email',
        targetField: 'email',
        transform: 'lowercase',
        required: false,
        fallback: '',
      },
      {
        id: 'fm_e4',
        sourceField: 'message',
        targetField: 'message',
        transform: 'trim',
        required: false,
        fallback: '',
      },
    ],
  },
];

export interface ApiDocEndpointSpec {
  id: string;
  method: 'POST';
  path: string;
  title: string;
  availability: 'Existing Backend' | 'Planned (Backend Pending)';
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
    availability: 'Existing Backend',
    summary:
      'Accepts one JSON object or an array of up to 500 records. Field names are matched case-insensitively with alias support. Existing records match by externalId, email, or phone without overwriting saved values with blanks.',
    authRequirement:
      'Required header: x-api-key matching the server-side LEADS_API_KEY secret (never store in frontend code).',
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
            createdIds: ['lead_<generated_id>'],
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
    availability: 'Existing Backend',
    summary:
      'Accepts one JSON contact object or an array of up to 500. Uses the same case-insensitive alias mapping and non-blank upsert deduplication as Leads.',
    authRequirement:
      'Required header: x-api-key matching the server-side LEADS_API_KEY secret.',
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
            createdIds: ['cnt_<generated_id>'],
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
    availability: 'Planned (Backend Pending)',
    summary:
      'Planned contract for ingesting general website, portal, or support enquiries before backend triage and conversion into Leads or Contacts. Not yet active on the server.',
    authRequirement:
      'Planned: x-api-key header validated server-side against a scoped API credential.',
    headers: [
      { name: 'Content-Type', value: 'application/json', required: true, note: 'JSON payload' },
      { name: 'x-api-key', value: '<YOUR_API_KEY>', required: true, note: 'Planned server-side credential check' },
    ],
    fields: [
      { name: 'externalId', type: 'string', note: 'Idempotency key from source system' },
      { name: 'subject', type: 'string', note: 'Short enquiry summary' },
      { name: 'name', type: 'string', note: 'Requester full name' },
      { name: 'email', type: 'string', note: 'Requester email address' },
      { name: 'phone', type: 'string', note: 'Requester phone number' },
      { name: 'company', type: 'string', note: 'Organization name' },
      { name: 'message', type: 'string', note: 'Full enquiry message body' },
      { name: 'source', type: 'string', note: 'Origin channel (e.g. Website, Portal)' },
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
        status: 202,
        label: 'Planned Accepted Response',
        body: JSON.stringify(
          {
            status: 'accepted',
            enquiryId: 'enq_<generated_id>',
            receivedAt: '2026-12-29T12:00:00.000Z',
          },
          null,
          2
        ),
      },
      {
        status: 400,
        label: 'Planned Validation Error',
        body: JSON.stringify(
          { error: 'At least one contact or enquiry field is required.' },
          null,
          2
        ),
      },
      {
        status: 401,
        label: 'Planned Auth Error',
        body: JSON.stringify({ error: 'Missing or invalid x-api-key header.' }, null, 2),
      },
    ],
  },
  {
    id: 'webhook-receiver',
    method: 'POST',
    path: '/api/webhooks/{endpointId}',
    title: 'Incoming Generic Webhook Receiver',
    availability: 'Planned (Backend Pending)',
    summary:
      'Planned receiver contract for third-party webhooks mapped to CRM modules using the field-mapping rules defined in the Webhooks tab. Not yet active on the server.',
    authRequirement:
      'Planned: HMAC-SHA256 signature verification via x-webhook-signature header using a server-managed signing secret.',
    headers: [
      { name: 'Content-Type', value: 'application/json', required: true, note: 'Raw JSON webhook payload' },
      { name: 'x-webhook-event', value: 'lead.submitted', required: false, note: 'Event type identifier' },
      { name: 'x-webhook-signature', value: '<HMAC_SHA256_SIGNATURE>', required: true, note: 'Planned payload signature header' },
    ],
    fields: [
      { name: 'event', type: 'string', note: 'Source event name (e.g. lead.submitted)' },
      { name: 'data', type: 'object', note: 'Source payload mapped using configured field rules' },
      { name: 'sentAt', type: 'string (ISO 8601)', note: 'Timestamp generated by sender' },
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
        label: 'Planned Delivery Ack',
        body: JSON.stringify(
          {
            received: true,
            deliveryId: 'wh_evt_<generated_id>',
            targetModule: 'Leads',
          },
          null,
          2
        ),
      },
      {
        status: 401,
        label: 'Planned Signature Failure',
        body: JSON.stringify({ error: 'Invalid webhook signature.' }, null, 2),
      },
    ],
  },
];
