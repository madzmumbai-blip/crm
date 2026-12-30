import {
  Check,
  Copy,
  Database,
  Edit3,
  History,
  KeyRound,
  Plus,
  Trash2,
  Webhook,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { EmptyState } from '../EmptyState';
import { Modal } from '../Modal';
import { apiRequest } from '../../lib/api';
import { formatISTDateTime } from '../../lib/format';
import type { UserRecord } from '../../types/crm';
import {
  FIELD_TRANSFORMS,
  MODULE_CRM_FIELDS,
  WEBHOOK_MODULES,
  type FieldMappingRow,
  type FieldTransform,
  type IntegrationHealthResponse,
  type WebhookEndpointConfig,
  type WebhookEventRecord,
  type WebhookTargetModule,
} from '../../types/integrations';

interface WebhookConfigTabProps {
  user: UserRecord;
  health: IntegrationHealthResponse | null;
  webhooks: WebhookEndpointConfig[];
  webhookEvents: WebhookEventRecord[];
  loading: boolean;
  onRefresh: () => Promise<void>;
}

function makeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'custom-endpoint'
  );
}

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function WebhookConfigTab({
  user,
  health,
  webhooks,
  webhookEvents,
  loading,
  onRefresh,
}: WebhookConfigTabProps) {
  const isAdmin = user.role === 'Admin';
  const operational = Boolean(health?.features?.webhooksOperational);
  const origin =
    typeof window !== 'undefined' ? window.location.origin : '';

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [migrating, setMigrating] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WebhookEndpointConfig | null>(null);
  const [deleting, setDeleting] = useState(false);

  // One-time signing secret reveal modal (held strictly in memory until closed)
  const [revealedSecret, setRevealedSecret] = useState<{
    label: string;
    value: string;
    copied: boolean;
  } | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sourceSystem, setSourceSystem] = useState('');
  const [targetModule, setTargetModule] = useState<WebhookTargetModule>('Leads');
  const [slug, setSlug] = useState('');
  const [eventType, setEventType] = useState('lead.submitted');
  const [fieldMappings, setFieldMappings] = useState<FieldMappingRow[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  function handleCopy(text: string, id: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
  }

  function openCreateEditor() {
    setEditingId(null);
    setName('');
    setDescription('');
    setSourceSystem('');
    setTargetModule('Leads');
    setSlug('');
    setEventType('lead.submitted');
    setFieldMappings([
      {
        id: makeId('fm'),
        sourceField: 'data.full_name',
        targetField: MODULE_CRM_FIELDS.Leads[1].key,
        transform: 'trim',
        required: true,
        fallback: '',
      },
      {
        id: makeId('fm'),
        sourceField: 'data.email',
        targetField: MODULE_CRM_FIELDS.Leads[2].key,
        transform: 'lowercase',
        required: false,
        fallback: '',
      },
    ]);
    setFormError(null);
    setEditorOpen(true);
  }

  function openEditEditor(wh: WebhookEndpointConfig) {
    setEditingId(wh.id);
    setName(wh.name);
    setDescription(wh.description);
    setSourceSystem(wh.sourceSystem);
    setTargetModule(wh.targetModule);
    setSlug(wh.slug);
    setEventType(wh.eventType);
    setFieldMappings(wh.fieldMappings.map((m) => ({ ...m })));
    setFormError(null);
    setEditorOpen(true);
  }

  function handleModuleChange(nextModule: WebhookTargetModule) {
    setTargetModule(nextModule);
    const allowedKeys = new Set(MODULE_CRM_FIELDS[nextModule].map((f) => f.key));
    const fallbackKey = MODULE_CRM_FIELDS[nextModule][0]?.key || '';
    setFieldMappings((rows) =>
      rows.map((r) => ({
        ...r,
        targetField: allowedKeys.has(r.targetField) ? r.targetField : fallbackKey,
      }))
    );
  }

  function addMappingRow() {
    const firstField = MODULE_CRM_FIELDS[targetModule][0]?.key || '';
    setFieldMappings((prev) => [
      ...prev,
      {
        id: makeId('fm'),
        sourceField: '',
        targetField: firstField,
        transform: 'none',
        required: false,
        fallback: '',
      },
    ]);
  }

  function updateMappingRow(id: string, patch: Partial<FieldMappingRow>) {
    setFieldMappings((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function removeMappingRow(id: string) {
    setFieldMappings((prev) => prev.filter((r) => r.id !== id));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Enter a name for this webhook endpoint.');
      return;
    }
    const cleanedMappings = fieldMappings
      .filter((m) => m.sourceField.trim() && m.targetField.trim())
      .map((m) => ({
        sourceField: m.sourceField.trim(),
        targetField: m.targetField.trim(),
        transform: m.transform,
        required: m.required,
        fallback: m.fallback,
      }));

    setSaving(true);
    setFormError(null);
    setActionError(null);
    try {
      if (editingId) {
        await apiRequest(`/api/integrations/webhooks/${encodeURIComponent(editingId)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: trimmedName,
            description: description.trim(),
            sourceSystem: sourceSystem.trim(),
            targetModule,
            eventType: eventType.trim(),
            fieldMappings: cleanedMappings,
          }),
        });
      } else {
        const res = await apiRequest<{
          id: string;
          slug: string;
          plaintextSigningSecret: string;
        }>('/api/integrations/webhooks', {
          method: 'POST',
          body: JSON.stringify({
            name: trimmedName,
            description: description.trim(),
            sourceSystem: sourceSystem.trim(),
            targetModule,
            slug: makeSlug(slug || trimmedName),
            eventType: eventType.trim(),
            active: false,
            fieldMappings: cleanedMappings,
          }),
        });
        setRevealedSecret({
          label: trimmedName,
          value: res.plaintextSigningSecret,
          copied: false,
        });
      }
      setEditorOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save webhook endpoint.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(wh: WebhookEndpointConfig) {
    setBusyId(wh.id);
    setActionError(null);
    try {
      await apiRequest(`/api/integrations/webhooks/${encodeURIComponent(wh.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !wh.active }),
      });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update webhook status.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRotateSecret(wh: WebhookEndpointConfig) {
    setBusyId(wh.id);
    setActionError(null);
    try {
      const res = await apiRequest<{ plaintextSigningSecret: string }>(
        `/api/integrations/webhooks/${encodeURIComponent(wh.id)}/rotate-secret`,
        { method: 'POST' }
      );
      setRevealedSecret({
        label: wh.name,
        value: res.plaintextSigningSecret,
        copied: false,
      });
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to rotate signing secret.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    try {
      await apiRequest(`/api/integrations/webhooks/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete webhook endpoint.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  async function handleRunMigration() {
    setMigrating(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        createdTables: string[];
        existingTables: string[];
        missingRequiredTables: string[];
      }>('/api/integrations/db/migrate', { method: 'POST' });
      const summary = `Database initialized: ${res.createdTables.length} table(s) created, ${res.existingTables.length} already existed.`;
      if (res.ok) {
        setActionNotice(summary);
      } else {
        setActionError(`${summary} Still missing: ${res.missingRequiredTables.join(', ')}`);
      }
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to initialize database schema.');
    } finally {
      setMigrating(false);
    }
  }

  const moduleFields = MODULE_CRM_FIELDS[targetModule];

  return (
    <div className="flex flex-col gap-6">
      {actionError && (
        <div role="alert" className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container font-body text-[13px]">
          {actionError}
        </div>
      )}

      {actionNotice && (
        <div role="status" className="px-4 py-2.5 rounded-[8px] bg-success-container text-on-success-container font-body text-[13px]">
          {actionNotice}
        </div>
      )}

      {/* Configured endpoints */}
      <section className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-[18px] font-semibold text-light-on-surface">
              Incoming Webhook Endpoints
            </h2>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Register verified endpoints that transform incoming JSON payloads into CRM records.
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              disabled={!operational}
              onClick={openCreateEditor}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Webhook</span>
            </button>
          )}
        </header>

        {!operational && isAdmin && (
          <div className="px-4 py-3 rounded-[8px] border border-light-outline-variant bg-light-surface-container-low font-body text-[13px] text-light-on-surface-variant flex flex-wrap items-center justify-between gap-3">
            <span>
              {!health?.database?.configured
                ? 'Connect Render PostgreSQL (DATABASE_URL) and set APP_ENCRYPTION_KEY on the server to register and process webhook endpoints.'
                : !health?.database?.connected
                ? 'Unable to reach PostgreSQL. Verify DATABASE_URL and TLS settings to enable webhooks.'
                : !health?.database?.schemaReady
                ? 'Apply db/schema.sql to PostgreSQL before creating webhook endpoints.'
                : 'Configure APP_ENCRYPTION_KEY on the server to encrypt webhook signing secrets and activate endpoints.'}
            </span>
            {health?.database?.connected && !health?.database?.schemaReady && (
              <button
                type="button"
                disabled={migrating}
                onClick={handleRunMigration}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[13px] font-semibold hover:bg-light-primary-container disabled:opacity-50 whitespace-nowrap"
              >
                <Database className="w-4 h-4" aria-hidden="true" />
                <span>{migrating ? 'Initializing…' : 'Initialize Database'}</span>
              </button>
            )}
          </div>
        )}

        {loading && operational ? (
          <div className="bg-light-surface border border-light-outline-variant rounded-md p-8 text-center font-body text-[13px] text-light-on-surface-variant">
            Loading webhook endpoints...
          </div>
        ) : webhooks.length === 0 ? (
          <div className="bg-light-surface border border-light-outline-variant rounded-md p-6">
            <EmptyState
              compact
              icon={Webhook}
              title="No webhooks registered"
              description={
                operational
                  ? 'Add a webhook endpoint to map incoming JSON payloads to Leads, Contacts, Enquiries, Deals, or Tasks.'
                  : 'Incoming webhook endpoints will appear here once configured by your administrator.'
              }
              actionLabel={isAdmin && operational ? 'Add Webhook' : undefined}
              onAction={isAdmin && operational ? openCreateEditor : undefined}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {webhooks.map((wh) => {
              const endpointUrl = `${origin}/api/webhooks/${wh.slug}`;
              const isBusy = busyId === wh.id;
              return (
                <article
                  key={wh.id}
                  className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex flex-col gap-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-headline text-[16px] font-semibold text-light-on-surface">
                          {wh.name}
                        </h3>
                        <span className="px-2.5 py-0.5 rounded-full bg-info-container text-on-info-container font-body text-[11px] font-semibold">
                          Target: {wh.targetModule}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full bg-light-surface-container text-light-on-surface-variant font-mono text-[11px]">
                          {wh.eventType}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-body text-[11px] font-semibold ${
                            wh.active
                              ? 'bg-success-container text-on-success-container'
                              : 'bg-light-surface-container text-light-on-surface-variant'
                          }`}
                        >
                          {wh.active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      {wh.description && (
                        <p className="font-body text-[13px] text-light-on-surface-variant">
                          {wh.description}
                        </p>
                      )}
                    </div>

                    {isAdmin && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <label className="inline-flex items-center gap-2 cursor-pointer select-none px-2.5 py-1.5 rounded-[8px] border border-light-outline-variant hover:bg-light-surface-container-low">
                          <input
                            type="checkbox"
                            checked={wh.active}
                            disabled={isBusy}
                            onChange={() => handleToggleActive(wh)}
                            aria-label={`Toggle ${wh.name} active state`}
                            className="accent-light-primary w-4 h-4"
                          />
                          <span className="font-body text-[12px] font-semibold text-light-on-surface">
                            {wh.active ? 'Active' : 'Paused'}
                          </span>
                        </label>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRotateSecret(wh)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low disabled:opacity-50"
                        >
                          <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Rotate Secret</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditEditor(wh)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low disabled:opacity-50"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setDeleteTarget(wh)}
                          aria-label={`Delete ${wh.name}`}
                          className="w-8 h-8 rounded-[8px] border border-light-outline-variant flex items-center justify-center text-light-on-surface-variant hover:text-light-error hover:bg-light-error-container/40 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Endpoint URL */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex-1 min-w-[240px] px-3 py-2 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[12px] text-light-on-surface break-all">
                      POST {endpointUrl}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(endpointUrl, wh.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low whitespace-nowrap"
                    >
                      {copiedId === wh.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-success" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copy URL</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Field mappings */}
                  <div className="w-full overflow-x-auto border border-light-outline-variant rounded-[8px]">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                        <tr>
                          <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">
                            External Payload Field
                          </th>
                          <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">
                            CRM Field ({wh.targetModule})
                          </th>
                          <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">
                            Transform
                          </th>
                          <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">
                            Required
                          </th>
                          <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">
                            Default
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-light-outline-variant font-body text-[12px]">
                        {wh.fieldMappings.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-3.5 py-4 text-center text-light-on-surface-variant">
                              No field mappings configured.
                            </td>
                          </tr>
                        ) : (
                          wh.fieldMappings.map((fm) => (
                            <tr key={fm.id}>
                              <td className="px-3.5 py-2 font-mono text-[12px] text-light-on-surface">
                                {fm.sourceField}
                              </td>
                              <td className="px-3.5 py-2 font-mono text-[12px] text-light-primary">
                                {fm.targetField}
                              </td>
                              <td className="px-3.5 py-2 text-light-on-surface-variant">
                                {FIELD_TRANSFORMS.find((t) => t.value === fm.transform)?.label || fm.transform}
                              </td>
                              <td className="px-3.5 py-2 text-light-on-surface">
                                {fm.required ? 'Yes' : 'No'}
                              </td>
                              <td className="px-3.5 py-2 text-light-on-surface-variant">
                                {fm.fallback || '—'}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 font-body text-[11px] text-light-on-surface-variant">
                    <span>
                      Source: {wh.sourceSystem || '—'}
                      {wh.signingSecretHint ? ` · Signing secret: ${wh.signingSecretHint}` : ''}
                    </span>
                    <span>Updated: {formatISTDateTime(wh.updatedAt)}</span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Event History */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md overflow-hidden">
        <header className="px-5 py-4 border-b border-light-outline-variant flex flex-col gap-0.5">
          <h2 className="font-headline text-[18px] font-semibold text-light-on-surface flex items-center gap-2">
            <History className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <span>Webhook Delivery History</span>
          </h2>
          <p className="font-body text-[12px] text-light-on-surface-variant">
            Recent incoming webhook deliveries, timestamps, and error messages.
          </p>
        </header>

        {webhookEvents.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={History}
              title="No webhook deliveries recorded"
              description="Delivery statuses and timestamps will appear here once external services call your active endpoints."
            />
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">Timestamp (IST)</th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">Endpoint / Event</th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">Status</th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">Error Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant text-[13px]">
                {webhookEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface-variant whitespace-nowrap">
                      {formatISTDateTime(ev.timestamp)}
                    </td>
                    <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface whitespace-nowrap">
                      {ev.endpointPath} · {ev.eventType}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          ev.status === 'Success'
                            ? 'bg-success-container text-on-success-container'
                            : ev.status === 'Failed'
                            ? 'bg-light-error-container text-light-on-error-container'
                            : 'bg-info-container text-on-info-container'
                        }`}
                      >
                        {ev.status}
                        {ev.httpStatus ? ` (${ev.httpStatus})` : ''}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-light-on-surface-variant max-w-xs truncate">
                      {ev.errorMessage || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Create/Edit drawer */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        variant="drawer"
        title={editingId ? 'Edit Webhook Endpoint' : 'Register Webhook Endpoint'}
        subtitle="Saved securely to PostgreSQL with encrypted HMAC-SHA256 signing."
      >
        <form onSubmit={handleSave} className="flex flex-col gap-4">
          {formError && (
            <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {formError}
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Webhook Name
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Website Enquiry Form"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Target CRM Module
              </span>
              <select
                value={targetModule}
                onChange={(e) => handleModuleChange(e.target.value as WebhookTargetModule)}
                className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                {WEBHOOK_MODULES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Event Type
              </span>
              <input
                type="text"
                value={eventType}
                onChange={(e) => setEventType(e.target.value)}
                placeholder="lead.submitted"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-mono text-[13px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Endpoint Slug
              </span>
              <input
                type="text"
                disabled={Boolean(editingId)}
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder={makeSlug(name || 'website-leads')}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-mono text-[13px] text-light-on-surface disabled:bg-light-surface-container-low focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Source System
              </span>
              <input
                type="text"
                value={sourceSystem}
                onChange={(e) => setSourceSystem(e.target.value)}
                placeholder="e.g. Webflow, Typeform, Zapier"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Description
            </span>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description for administrators."
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          {/* Field Mapping Editor */}
          <div className="flex flex-col gap-2.5 pt-2 border-t border-light-outline-variant">
            <div className="flex items-center justify-between gap-2">
              <span className="font-headline text-[14px] font-semibold text-light-on-surface">
                Field Mapping ({targetModule})
              </span>
              <button
                type="button"
                onClick={addMappingRow}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add row
              </button>
            </div>

            {fieldMappings.length === 0 ? (
              <p className="font-body text-[12px] text-light-on-surface-variant">
                Add rows to map incoming payload keys to CRM fields.
              </p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {fieldMappings.map((row) => (
                  <div
                    key={row.id}
                    className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-2"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={row.sourceField}
                        onChange={(e) =>
                          updateMappingRow(row.id, { sourceField: e.target.value })
                        }
                        placeholder="External key (e.g. data.phone)"
                        aria-label="External payload field"
                        className="px-2.5 py-1.5 rounded-[6px] bg-light-surface border border-light-outline-variant font-mono text-[12px] text-light-on-surface"
                      />
                      <select
                        value={row.targetField}
                        onChange={(e) =>
                          updateMappingRow(row.id, { targetField: e.target.value })
                        }
                        aria-label="CRM target field"
                        className="px-2.5 py-1.5 rounded-[6px] bg-light-surface border border-light-outline-variant font-body text-[12px] text-light-on-surface"
                      >
                        {moduleFields.map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.label} ({f.key})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={row.transform}
                        onChange={(e) =>
                          updateMappingRow(row.id, {
                            transform: e.target.value as FieldTransform,
                          })
                        }
                        aria-label="Field transform"
                        className="px-2.5 py-1.5 rounded-[6px] bg-light-surface border border-light-outline-variant font-body text-[12px] text-light-on-surface"
                      >
                        {FIELD_TRANSFORMS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={row.fallback}
                        onChange={(e) =>
                          updateMappingRow(row.id, { fallback: e.target.value })
                        }
                        placeholder="Default value"
                        aria-label="Default fallback value"
                        className="flex-1 min-w-[100px] px-2.5 py-1.5 rounded-[6px] bg-light-surface border border-light-outline-variant font-body text-[12px] text-light-on-surface"
                      />
                      <label className="inline-flex items-center gap-1.5 font-body text-[12px] text-light-on-surface">
                        <input
                          type="checkbox"
                          checked={row.required}
                          onChange={(e) =>
                            updateMappingRow(row.id, { required: e.target.checked })
                          }
                          className="accent-light-primary"
                        />
                        Req.
                      </label>
                      <button
                        type="button"
                        onClick={() => removeMappingRow(row.id)}
                        aria-label="Remove mapping row"
                        className="w-7 h-7 rounded-[6px] flex items-center justify-center text-light-on-surface-variant hover:text-light-error hover:bg-light-error-container/50"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-light-outline-variant">
            <button
              type="button"
              disabled={saving}
              onClick={() => setEditorOpen(false)}
              className="px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-50"
            >
              {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Create Webhook'}
            </button>
          </div>
        </form>
      </Modal>

      {/* One-time Signing Secret Modal */}
      <Modal
        open={Boolean(revealedSecret)}
        onClose={() => setRevealedSecret(null)}
        title="Copy Webhook Signing Secret"
        subtitle="Store this secret securely in your external sender. It will not be shown again."
      >
        {revealedSecret && (
          <div className="flex flex-col gap-4">
            <div className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[12px] text-light-on-surface break-all select-all">
              {revealedSecret.value}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(revealedSecret.value).catch(() => {});
                  setRevealedSecret((prev) => (prev ? { ...prev, copied: true } : null));
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
              >
                {revealedSecret.copied ? (
                  <>
                    <Check className="w-4 h-4 text-success" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>Copy Secret</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setRevealedSecret(null)}
                className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete webhook endpoint?"
        message={`Permanently remove "${deleteTarget?.name || ''}" and its field mappings? External requests to this URL will be rejected.`}
        confirmLabel={deleting ? 'Deleting…' : 'Delete Webhook'}
        busy={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
