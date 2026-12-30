# Meridian CRM — Netlify to Vercel + Render PostgreSQL Migration Checklist

**Status:** Stage 1 & 2 Complete (Audit, PostgreSQL Schema, Export/Import Utilities Ready)
**Production Traffic:** Still on Netlify Functions + Netlify Blobs (do **not** cut over until data migration is verified and approved).

---

## 1. Existing Architecture Audit (Phase 1)

### Frontend (`src/`)
- **Stack:** React 19, Vite 8, TypeScript `~5.9.3`, Tailwind CSS v4, Lucide icons.
- **API Client:** `src/lib/api.ts` — relative `/api/*` calls, Bearer session token held strictly in JS memory (`memoryToken`, never `localStorage`/`sessionStorage`), automatic 401 sign-out handler, authenticated Excel download helper.
- **Views:**
  - `DashboardView.tsx` — KPI metrics, revenue chart, funnel, lead source breakdown, tasks due today
  - `LeadsView.tsx` — CRUD, filtering, Convert Lead workflow (`POST /api/leads/:id/convert`)
  - `DealsView.tsx` — Pipeline CRUD, stage updates
  - `ContactsView.tsx` & `ContactDetailView.tsx` — CRUD + activity timeline
  - `CompaniesView.tsx` — Account CRUD
  - `TasksView.tsx` — Open/completed task CRUD
  - `ReportsSettingsView.tsx` — Sales reports, CSV/Excel exports, live Admin-only `LEADS_API_KEY` panel, shortcut to API & Webhooks
  - `ApiLogsView.tsx` — Live `/api/api-logs` table and cURL snippets
  - `ApiWebhooksView.tsx` — Integration Dashboard, Webhooks (draft UI), API Keys (UI preview), API Docs, Activity Logs

### Existing Backend (`netlify/functions/`)
- `api.ts` — Single Netlify Functions v2 catch-all (`path: '/api/*'`).
- `lib/store.ts` — Netlify Blobs store `meridian-crm` (`consistency: 'strong'`), one JSON record per key:
  - `leads/<id>` → `LeadRecord`
  - `contacts/<id>` → `ContactRecord` (also stores optional `externalId`, `notes`, `value`)
  - `companies/<id>` → `CompanyRecord`
  - `deals/<id>` → `DealRecord`
  - `tasks/<id>` → `TaskRecord`
  - `activities/<id>` → `ActivityRecord`
  - `logs/<timestamp>_<rand>` → `ApiLogEntry`
- `lib/secrets.ts` — Private Netlify Blobs store `meridian-crm-secrets` (`consistency: 'strong'`):
  - `secrets/session_secret` (override: `SESSION_SECRET`)
  - `secrets/leads_api_key` (override: `LEADS_API_KEY`)
  - **Security note:** Do **not** export plaintext secrets to disk or commit them to Git. Set new values or intentionally copy them into Vercel Environment Variables.
- `lib/auth.ts` — `ADMIN_PASSCODE` constant-time SHA-256 comparison (`503` if unset), HMAC-SHA256 stateless Bearer token (24h expiry), `x-api-key` verification.
- `lib/ingest.ts` — Case-insensitive alias mapping (`name`, `full_name`, `first_name + last_name`, `phone`, `mobile`, `email`, `company`, `externalId`, `source`, `status`, `value`, `notes`, `location`, `role`), batch limit `500`, dedupe order `externalId` → `email` → normalized phone digits, blank-value protection, auto-creating missing companies for contacts.
- `lib/excel.ts` — ExcelJS workbook generation (`INR`, `Asia/Kolkata`, formula-injection `@` guard).

### Complete Existing API Route Inventory
| Method & Route | Auth | Consumer | Migrate to Vercel |
|---|---|---|---|
| `GET /api/auth/status` | Public | `App.tsx`, `AuthGate.tsx` | Preserve |
| `POST /api/auth/login` | Public (`ADMIN_PASSCODE`) | `AuthGate.tsx` | Preserve + add rate limiting |
| `POST /api/auth/logout` | Public | `App.tsx` | Preserve |
| `POST /api/v1/leads` | `x-api-key` | External integrations | Preserve + support scoped DB API keys & legacy `LEADS_API_KEY` |
| `POST /api/v1/contacts` | `x-api-key` | External integrations | Preserve + support scoped DB API keys & legacy `LEADS_API_KEY` |
| `POST /api/v1/enquiries` | `x-api-key` (new) | External integrations | **New** persisted Enquiries table |
| `POST /api/webhooks/:slug` | HMAC-SHA256 + timestamp (new) | Third-party webhooks | **New** real webhook receiver |
| `GET /api/auth/me` | Session Bearer | Auth checks | Preserve |
| `GET /api/settings/api-key` | Session (Admin) | `ReportsSettingsView.tsx` | Preserve |
| `POST /api/settings/api-key/regenerate` | Session (Admin) | `ReportsSettingsView.tsx` | Preserve |
| `GET /api/owners` | Session | Dropdowns | Preserve |
| `GET /api/api-logs` | Session | `ApiLogsView.tsx`, `ApiWebhooksView.tsx` | Preserve + add pagination/filters |
| `GET /api/dashboard` | Session | `DashboardView.tsx`, `AppShell.tsx` | Preserve |
| `GET /api/search` | Session | `AppShell.tsx` | Preserve |
| `GET /api/reports` | Session | `ReportsSettingsView.tsx` | Preserve |
| `GET/POST /api/leads` | Session | `LeadsView.tsx` | Preserve |
| `POST /api/leads/:id/convert` | Session | `LeadsView.tsx` | Preserve (wrap in PG transaction!) |
| `GET/PATCH/DELETE /api/leads/:id` | Session | `LeadsView.tsx` | Preserve |
| `GET/POST /api/companies` | Session | `CompaniesView.tsx` | Preserve |
| `GET/PATCH/DELETE /api/companies/:id` | Session | `CompaniesView.tsx` | Preserve |
| `GET/POST /api/contacts` | Session | `ContactsView.tsx` | Preserve |
| `GET/PATCH/DELETE /api/contacts/:id` | Session | `ContactsView.tsx`, `ContactDetailView.tsx` | Preserve |
| `GET/POST /api/deals` | Session | `DealsView.tsx` | Preserve |
| `GET/PATCH/DELETE /api/deals/:id` | Session | `DealsView.tsx` | Preserve |
| `GET/POST /api/tasks` | Session | `TasksView.tsx` | Preserve |
| `PATCH/DELETE /api/tasks/:id` | Session | `TasksView.tsx` | Preserve |
| `GET/POST /api/activities` | Session | `ActivityTimeline.tsx`, `ContactDetailView.tsx` | Preserve |
| `GET /api/export/leads.xlsx` | Session | `LeadsView.tsx` | Preserve |
| `GET /api/export/contacts.xlsx` | Session | `ContactsView.tsx` | Preserve |
| `GET /api/export/deals.xlsx` | Session | `DealsView.tsx` | Preserve |
| `GET /api/export/tasks.xlsx` | Session | `TasksView.tsx` | Preserve |
| `GET /api/export/full-report.xlsx` | Session | `ReportsSettingsView.tsx` | Preserve |

---

## 2. Controlled Migration Checklist

### Stage 1 — Audit & Document (Done)
- [x] Inspect React frontend, Netlify Functions, Blobs data model, auth, ingestion, ExcelJS exports, and API & Webhooks UI.
- [x] Document every existing route and relationship.

### Stage 2 — Database Schema & Migration Utilities (Done)
- [x] Design Render PostgreSQL schema (`db/schema.sql`) with PKs, FKs, unique constraints, indexes, triggers, `enquiries`, `api_keys` (hashed only), `webhook_configs` (AES-256-GCM encrypted signing secret), `webhook_field_mappings`, `webhook_delivery_logs`, `api_request_logs`, `idempotency_records`, `integration_settings`, and `auth_rate_limits`.
- [x] Create Netlify Blobs export utility (`scripts/migration/export-netlify-blobs.ts`).
- [x] Create idempotent PostgreSQL import + verification utility (`scripts/migration/import-to-postgres.ts`).
- [x] Update `.env.example` and `.gitignore` (`migration-exports/`).

### Stage 3 — Requires Your Action Before Proceeding
- [ ] **Provide Render PostgreSQL connection:** Create a Render PostgreSQL instance and supply `DATABASE_URL` (external URL for migration scripts, SSL enabled).
- [ ] **Export live Netlify Blobs data (if your deployed Netlify site contains real CRM records):**
  - Run against your live site using `NETLIFY_SITE_ID` and `NETLIFY_AUTH_TOKEN` (see Section 3 below), **OR** confirm whether the database starts empty.
- [ ] **Confirm secrets for Vercel:**
  - `ADMIN_PASSCODE`
  - `SESSION_SECRET` (32+ random bytes)
  - `APP_ENCRYPTION_KEY` (32-byte hex or base64 key for encrypting webhook signing secrets at rest)
  - `APP_BASE_URL` (your Vercel production URL)
  - Optional: existing `LEADS_API_KEY` for backward compatibility during key migration.

### Stage 4 — Vercel Backend + Render PostgreSQL Implementation (Next After Approval)
- [ ] Add `api/[...route].ts` (Vercel Node.js serverless catch-all handler) + `vercel.json` (SPA fallback excluding `/api/*`).
- [ ] Implement `server/db.ts` (`pg` Pool sized for Vercel serverless, SSL enabled, parameterized queries).
- [ ] Port auth + DB-backed brute-force/rate limiting (`auth_rate_limits`).
- [ ] Port all CRM CRUD, `convert` transaction, dashboard, search, reports, and ExcelJS exports to PostgreSQL.
- [ ] Implement scoped multi-key API key management (SHA-256/HMAC hashed keys, one-time plaintext reveal, legacy `LEADS_API_KEY` fallback).
- [ ] Implement `POST /api/v1/enquiries` (persisted `enquiries` table).
- [ ] Implement `POST /api/webhooks/:endpointId` (HMAC-SHA256 + timestamp replay window + idempotency + nested-path safe field mapping + transforms + delivery logs + retry endpoint).
- [ ] Connect `ApiWebhooksView.tsx` (all 5 tabs) to real PostgreSQL-backed endpoints and remove UI-only draft notices.

### Stage 5 — Data Migration Verification & Automated Testing
- [ ] Apply `db/schema.sql` to Render PostgreSQL.
- [ ] Run `npx tsx scripts/migration/import-to-postgres.ts --file migration-exports/<timestamp>/export.json --dry-run`.
- [ ] Run live import without `--dry-run`, verify zero duplicates on a second re-run, and inspect source vs. destination count & FK report.
- [ ] Run automated tests for login/expiry, API key hashing & scopes, lead/contact/enquiry ingestion, webhook HMAC verification (valid, invalid, expired timestamp, duplicate idempotency), field mapping allowlist, and transformations.
- [ ] Run `npm run lint` and `npm run build`.

### Stage 6 — Cutover, Verification & Cleanup
- [ ] Deploy to Vercel with Render PostgreSQL env vars and smoke-test all live endpoints.
- [ ] Approve cutover only after verifying real CRM counts, exports, and webhook test delivery.
- [ ] Remove Netlify-specific dependencies (`@netlify/blobs`, `@netlify/functions`, `@netlify/vite-plugin`, `netlify/`, `netlify.toml`) **only after** approved cutover.

---

## 3. Exporting Live Netlify Blobs Data

Run from a machine with access to your Netlify account (never commit `migration-exports/`):

```bash
# Option A: Using Netlify API credentials for your live site
NETLIFY_SITE_ID="<your-netlify-site-id>" \
NETLIFY_AUTH_TOKEN="<your-netlify-personal-access-token>" \
npx tsx scripts/migration/export-netlify-blobs.ts
```

This writes:
- `migration-exports/<timestamp>/export.json` — all records from `leads/`, `contacts/`, `companies/`, `deals/`, `tasks/`, `activities/`, `logs/`
- `migration-exports/<timestamp>/manifest.json` — per-collection counts and SHA-256 checksum

To import safely into Render PostgreSQL:

```bash
# 1. Initialize schema (first time only)
psql "$DATABASE_URL" -f db/schema.sql

# 2. Dry run (rolls back automatically, checks counts & relationships)
DATABASE_URL="<render-external-postgres-url>" \
npx tsx scripts/migration/import-to-postgres.ts \
  --file migration-exports/<timestamp>/export.json --dry-run

# 3. Live idempotent import (safe to re-run; preserves IDs & timestamps)
DATABASE_URL="<render-external-postgres-url>" \
npx tsx scripts/migration/import-to-postgres.ts \
  --file migration-exports/<timestamp>/export.json
```

---

## 4. Backup & Rollback Procedure

1. **Before cutover:** Keep the original Netlify site deployed and unmodified. Never delete Netlify Blobs data during migration.
2. **Database backup:** Take a Render PostgreSQL snapshot (`pg_dump "$DATABASE_URL" > meridian_pre_cutover.sql`) before running any live import or schema update.
3. **Rollback:** If any issue is found after Vercel cutover, point DNS / external webhook senders back to the existing Netlify URL (all original Netlify Blobs data remains untouched). To undo an import in PostgreSQL, restore the pre-cutover snapshot or delete records created by the migration batch timestamp recorded in `integration_settings`.
