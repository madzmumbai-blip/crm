-- Meridian CRM — Render PostgreSQL Schema
-- Safe to run multiple times (uses IF NOT EXISTS guards where appropriate).
-- Always connect with SSL in production (Render PostgreSQL requires TLS).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Shared updated_at trigger
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- 1. CRM Users
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS crm_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Admin', 'Manager', 'Sales')),
  title TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  approved BOOLEAN NOT NULL DEFAULT TRUE,
  activated BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure default single-admin metadata record exists (password verified via ADMIN_PASSCODE env var)
INSERT INTO crm_users (id, email, name, role, title, approved, activated)
VALUES ('usr_admin', 'admin@meridian.local', 'Workspace Admin', 'Admin', 'Administrator', TRUE, TRUE)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Companies
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES crm_users(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  industry TEXT NOT NULL DEFAULT 'General',
  employees INTEGER NOT NULL DEFAULT 0 CHECK (employees >= 0),
  annual_revenue NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (annual_revenue >= 0),
  tier TEXT NOT NULL DEFAULT 'Growth' CHECK (tier IN ('Enterprise', 'Mid-Market', 'Growth', 'Starter')),
  location TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_companies_name_lower ON companies (LOWER(name));
CREATE INDEX IF NOT EXISTS idx_companies_owner_id ON companies (owner_id);
CREATE INDEX IF NOT EXISTS idx_companies_created_at ON companies (created_at DESC);

-- ---------------------------------------------------------------------------
-- 3. Leads
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES crm_users(id) ON DELETE RESTRICT,
  external_id TEXT,
  name TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
  phone TEXT NOT NULL DEFAULT '',
  phone_normalized TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'Inbound Web'
    CHECK (source IN ('Inbound Web', 'Outbound SDR', 'Partner Referral', 'Events & Webinars')),
  source_label TEXT,
  status TEXT NOT NULL DEFAULT 'New'
    CHECK (status IN ('New', 'Contacted', 'Qualified', 'Unqualified')),
  value NUMERIC(18, 2) CHECK (value IS NULL OR value >= 0),
  notes TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '',
  converted_at TIMESTAMPTZ,
  converted_contact_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_external_id_unique
  ON leads (LOWER(external_id))
  WHERE external_id IS NOT NULL AND external_id <> '';
CREATE INDEX IF NOT EXISTS idx_leads_email_lower
  ON leads (LOWER(email))
  WHERE email <> '';
CREATE INDEX IF NOT EXISTS idx_leads_phone_normalized
  ON leads (phone_normalized)
  WHERE phone_normalized <> '';
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads (status);
CREATE INDEX IF NOT EXISTS idx_leads_source ON leads (source);
CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads (created_at DESC);

-- ---------------------------------------------------------------------------
-- 4. Contacts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES crm_users(id) ON DELETE RESTRICT,
  external_id TEXT,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  phone_normalized TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
  company_name TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'Inbound Web'
    CHECK (source IN ('Inbound Web', 'Outbound SDR', 'Partner Referral', 'Events & Webinars')),
  status TEXT NOT NULL DEFAULT 'New'
    CHECK (status IN ('New', 'Contacted', 'Qualified', 'Unqualified')),
  notes TEXT,
  value NUMERIC(18, 2) CHECK (value IS NULL OR value >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_external_id_unique
  ON contacts (LOWER(external_id))
  WHERE external_id IS NOT NULL AND external_id <> '';
CREATE INDEX IF NOT EXISTS idx_contacts_email_lower
  ON contacts (LOWER(email))
  WHERE email <> '';
CREATE INDEX IF NOT EXISTS idx_contacts_phone_normalized
  ON contacts (phone_normalized)
  WHERE phone_normalized <> '';
CREATE INDEX IF NOT EXISTS idx_contacts_company_id ON contacts (company_id);
CREATE INDEX IF NOT EXISTS idx_contacts_created_at ON contacts (created_at DESC);

-- Link leads.converted_contact_id safely if not already constrained
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_leads_converted_contact'
  ) THEN
    ALTER TABLE leads
      ADD CONSTRAINT fk_leads_converted_contact
      FOREIGN KEY (converted_contact_id) REFERENCES contacts(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Deals
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS deals (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES crm_users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
  company_name TEXT NOT NULL DEFAULT '',
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  value NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  stage TEXT NOT NULL DEFAULT 'New'
    CHECK (stage IN ('New', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost')),
  close_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deals_stage ON deals (stage);
CREATE INDEX IF NOT EXISTS idx_deals_company_id ON deals (company_id);
CREATE INDEX IF NOT EXISTS idx_deals_contact_id ON deals (contact_id);
CREATE INDEX IF NOT EXISTS idx_deals_close_date ON deals (close_date);
CREATE INDEX IF NOT EXISTS idx_deals_created_at ON deals (created_at DESC);

-- ---------------------------------------------------------------------------
-- 6. Tasks
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES crm_users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed')),
  related_type TEXT CHECK (related_type IS NULL OR related_type IN ('lead', 'contact', 'deal', 'company', 'enquiry')),
  related_id TEXT,
  related_label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasks_status_due ON tasks (status, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_related ON tasks (related_type, related_id);

-- ---------------------------------------------------------------------------
-- 7. Activities
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES crm_users(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('call', 'email', 'meeting', 'note', 'stage_change')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  related_type TEXT NOT NULL CHECK (related_type IN ('lead', 'contact', 'deal', 'company', 'enquiry')),
  related_id TEXT NOT NULL,
  related_label TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activities_related ON activities (related_type, related_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_activities_occurred_at ON activities (occurred_at DESC);

-- ---------------------------------------------------------------------------
-- 8. Enquiries (Persisted intake module for POST /api/v1/enquiries & webhooks)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS enquiries (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES crm_users(id) ON DELETE RESTRICT,
  external_id TEXT,
  subject TEXT NOT NULL DEFAULT 'General Enquiry',
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  phone_normalized TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'Inbound Web',
  priority TEXT NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low', 'Normal', 'High')),
  status TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Reviewed', 'Converted', 'Closed')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_enquiries_external_id_unique
  ON enquiries (LOWER(external_id))
  WHERE external_id IS NOT NULL AND external_id <> '';
CREATE INDEX IF NOT EXISTS idx_enquiries_status ON enquiries (status);
CREATE INDEX IF NOT EXISTS idx_enquiries_created_at ON enquiries (created_at DESC);

-- ---------------------------------------------------------------------------
-- 9. API Keys (Hashed only — NEVER store plaintext keys)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  last4 TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_by TEXT REFERENCES crm_users(id) ON DELETE SET NULL,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_keys_status ON api_keys (status);

-- ---------------------------------------------------------------------------
-- 10. Webhook Configurations (Signing secret stored AES-256-GCM encrypted)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS webhook_configs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL UNIQUE,
  target_module TEXT NOT NULL CHECK (target_module IN ('Leads', 'Contacts', 'Enquiries', 'Deals', 'Tasks')),
  event_type TEXT NOT NULL,
  source_system TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT FALSE,
  signing_secret_encrypted TEXT NOT NULL,
  signing_secret_iv TEXT NOT NULL,
  signing_secret_tag TEXT NOT NULL,
  signing_secret_hint TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES crm_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_configs_active ON webhook_configs (active);

-- ---------------------------------------------------------------------------
-- 11. Webhook Field Mappings
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS webhook_field_mappings (
  id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL REFERENCES webhook_configs(id) ON DELETE CASCADE,
  source_field TEXT NOT NULL,
  target_field TEXT NOT NULL,
  transform TEXT NOT NULL DEFAULT 'none'
    CHECK (transform IN ('none', 'trim', 'lowercase', 'uppercase', 'phone', 'date', 'number')),
  required BOOLEAN NOT NULL DEFAULT FALSE,
  fallback_value TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_mappings_webhook_id ON webhook_field_mappings (webhook_id, sort_order);

-- ---------------------------------------------------------------------------
-- 12. Webhook Delivery Logs (Sanitized — never store secrets or auth headers)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS webhook_delivery_logs (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  webhook_id TEXT REFERENCES webhook_configs(id) ON DELETE SET NULL,
  endpoint_path TEXT NOT NULL,
  http_method TEXT NOT NULL DEFAULT 'POST',
  source_system TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL DEFAULT '',
  target_module TEXT NOT NULL DEFAULT '',
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  http_status INTEGER NOT NULL,
  processing_status TEXT NOT NULL CHECK (processing_status IN ('Success', 'Failed', 'Pending')),
  created_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  rejected_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  sanitized_error TEXT,
  payload_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  retry_count INTEGER NOT NULL DEFAULT 0,
  retried_from_id TEXT REFERENCES webhook_delivery_logs(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_wh_logs_webhook_id ON webhook_delivery_logs (webhook_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_wh_logs_status ON webhook_delivery_logs (processing_status, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_wh_logs_received_at ON webhook_delivery_logs (received_at DESC);

-- ---------------------------------------------------------------------------
-- 13. API Request Logs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS api_request_logs (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  method TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  status INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  actor TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT 'v1-api' CHECK (channel IN ('v1-api', 'internal', 'webhook')),
  api_key_id TEXT REFERENCES api_keys(id) ON DELETE SET NULL,
  total_count INTEGER,
  created_count INTEGER,
  updated_count INTEGER,
  rejected_count INTEGER,
  created_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_summary TEXT
);

CREATE INDEX IF NOT EXISTS idx_api_logs_timestamp ON api_request_logs (timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_api_logs_status ON api_request_logs (status, timestamp DESC);

-- ---------------------------------------------------------------------------
-- 14. Idempotency Records (Replay protection & safe retries)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS idempotency_records (
  id BIGSERIAL PRIMARY KEY,
  scope TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  UNIQUE (scope, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_expires_at ON idempotency_records (expires_at);

-- ---------------------------------------------------------------------------
-- 15. Integration Settings (Non-secret settings & migration metadata)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS integration_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- 16. Rate Limiting Buckets (Shared across Vercel serverless instances)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  blocked_until TIMESTAMPTZ
);

-- Attach updated_at triggers
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'crm_users', 'companies', 'leads', 'contacts', 'deals', 'tasks',
    'activities', 'enquiries', 'api_keys', 'webhook_configs',
    'webhook_field_mappings', 'integration_settings'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      tbl, tbl
    );
  END LOOP;
END $$;
