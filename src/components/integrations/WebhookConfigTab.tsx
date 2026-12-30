import {
  Check,
  Copy,
  Edit3,
  History,
  Info,
  Plus,
  Trash2,
  Webhook,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { EmptyState } from '../EmptyState';
import { Modal } from '../Modal';
import { formatISTDateTime } from '../../lib/format';
import {
  FIELD_TRANSFORMS,
  MODULE_CRM_FIELDS,
  WEBHOOK_MODULES,
  type FieldMappingRow,
  type FieldTransform,
  type WebhookEndpointConfig,
  type WebhookEventRecord,
  type WebhookTargetModule,
} from '../../types/integrations';

interface WebhookConfigTabProps {
  webhooks: WebhookEndpointConfig[];
  onChangeWebhooks: (next: WebhookEndpointConfig[]) => void;
  webhookEvents: WebhookEventRecord[];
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
  webhooks,
  onChangeWebhooks,
  webhookEvents,
}: WebhookConfigTabProps) {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://<your-domain>';

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WebhookEndpointConfig | null>(null);
  const [showSchemaPreview, setShowSchemaPreview] = useState(false);

  // Draft form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sourceSystem, setSourceSystem] = useState('');
  const [targetModule, setTargetModule] = useState<WebhookTargetModule>('Leads');
  const [slug, setSlug] = useState('');
  const [eventType, setEventType] = useState('lead.submitted');
  const [fieldMappings, setFieldMappings] = useState<FieldMappingRow[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  function handleCopyUrl(url: string, id: string) {
    navigator.clipboard?.writeText(url).catch(() => {});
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
        sourceField: 'full_name',
        targetField: MODULE_CRM_FIELDS.Leads[1].key,
        transform: 'trim',
        required: true,
        fallback: '',
      },
      {
        id: makeId('fm'),
        sourceField: 'email',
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

  function handleSave(e: FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Enter a name for this webhook configuration.');
      return;
    }
    const cleanedMappings = fieldMappings.filter(
      (m) => m.sourceField.trim() && m.targetField.trim()
    );
    const nextConfig: WebhookEndpointConfig = {
      id: editingId || makeId('wh_draft'),
      name: trimmedName,
      description: description.trim(),
      sourceSystem: sourceSystem.trim() || 'External App (Planned)',
      targetModule,
      slug: makeSlug(slug || trimmedName),
      eventType: eventType.trim() || `${targetModule.toLowerCase()}.received`,
      active: editingId
        ? Boolean(webhooks.find((w) => w.id === editingId)?.active)
        : false,
      updatedAt: new Date().toISOString(),
      fieldMappings: cleanedMappings,
    };

    if (editingId) {
      onChangeWebhooks(webhooks.map((w) => (w.id === editingId ? nextConfig : w)));
    } else {
      onChangeWebhooks([nextConfig, ...webhooks]);
    }
    setEditorOpen(false);
  }

  function toggleActive(id: string) {
    onChangeWebhooks(
      webhooks.map((w) =>
        w.id === id ? { ...w, active: !w.active, updatedAt: new Date().toISOString() } : w
      )
    );
  }

  function handleConfirmDelete() {
    if (!deleteTarget) return;
    onChangeWebhooks(webhooks.filter((w) => w.id !== deleteTarget.id));
    setDeleteTarget(null);
  }

  const moduleFields = MODULE_CRM_FIELDS[targetModule];

  return (
    <div className="flex flex-col gap-6">
      <div className="px-4 py-3 rounded-[8px] border border-warning/30 bg-warning-container/60 text-on-warning-container flex items-start gap-2.5">
        <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="font-body text-[13px] leading-[19px]">
          <strong>UI Preview — Backend Not Connected:</strong> Endpoint URLs, active/inactive toggles, and field mappings below are stored only in current page memory for integration design review. No live webhook listener exists yet.
        </p>
      </div>

      {/* Configured endpoints */}
      <section className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-[18px] font-semibold text-light-on-surface">
              Incoming Webhook Endpoints
            </h2>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Configure target CRM modules and payload field mappings ahead of backend webhook implementation.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateEditor}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Webhook Draft</span>
          </button>
        </header>

        {webhooks.length === 0 ? (
          <div className="bg-light-surface border border-light-outline-variant rounded-md p-6">
            <EmptyState
              compact
              icon={Webhook}
              title="No webhook drafts configured"
              description="Add a draft endpoint to map external JSON payload fields to Leads, Contacts, Enquiries, Deals, or Tasks."
              actionLabel="Add Webhook Draft"
              onAction={openCreateEditor}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {webhooks.map((wh) => {
              const endpointUrl = `${origin}/api/webhooks/${wh.slug}`;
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
                              ? 'bg-warning-container text-on-warning-container'
                              : 'bg-light-surface-container text-light-on-surface-variant'
                          }`}
                        >
                          {wh.active ? 'Enabled (Draft · Pending backend)' : 'Inactive (Draft)'}
                        </span>
                      </div>
                      {wh.description && (
                        <p className="font-body text-[13px] text-light-on-surface-variant">
                          {wh.description}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <label className="inline-flex items-center gap-2 cursor-pointer select-none px-2.5 py-1.5 rounded-[8px] border border-light-outline-variant hover:bg-light-surface-container-low">
                        <input
                          type="checkbox"
                          checked={wh.active}
                          onChange={() => toggleActive(wh.id)}
                          aria-label={`Toggle ${wh.name} active state`}
                          className="accent-light-primary w-4 h-4"
                        />
                        <span className="font-body text-[12px] font-semibold text-light-on-surface">
                          {wh.active ? 'On' : 'Off'}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => openEditEditor(wh)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
                      >
                        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Edit Mapping</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(wh)}
                        aria-label={`Delete ${wh.name}`}
                        className="w-8 h-8 rounded-[8px] border border-light-outline-variant flex items-center justify-center text-light-on-surface-variant hover:text-light-error hover:bg-light-error-container/40"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Placeholder endpoint URL */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex-1 min-w-[240px] px-3 py-2 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[12px] text-light-on-surface break-all">
                      POST {endpointUrl}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyUrl(endpointUrl, wh.id)}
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
                          <span>Copy URL (Planned)</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Field mapping summary */}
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
                              No field mappings defined yet. Click Edit Mapping to add rules.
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
                    <span>Source: {wh.sourceSystem}</span>
                    <span>Draft updated: {formatISTDateTime(wh.updatedAt)}</span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Webhook event history */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md overflow-hidden">
        <header className="px-5 py-4 border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-[18px] font-semibold text-light-on-surface flex items-center gap-2">
              <History className="w-4 h-4 text-light-primary" aria-hidden="true" />
              <span>Webhook Event History</span>
            </h2>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Tracks incoming delivery status, timestamps, and error responses once the backend receiver is implemented.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowSchemaPreview((v) => !v)}
            className="px-3 py-1.5 rounded-[8px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low whitespace-nowrap"
          >
            {showSchemaPreview ? 'Hide Expected Columns' : 'Preview Delivery Schema'}
          </button>
        </header>

        {webhookEvents.length === 0 ? (
          <div className="p-6 flex flex-col gap-4">
            <EmptyState
              compact
              icon={History}
              title="No webhook deliveries yet (backend not connected)"
              description="This history table is ready for backend wiring. Real delivery statuses, timestamps, and error messages will appear here once incoming webhook processing is deployed."
            />
            {showSchemaPreview && (
              <div className="w-full overflow-x-auto border border-dashed border-light-outline-variant rounded-[8px]">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                    <tr>
                      <th scope="col" className="px-3.5 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                        Timestamp (IST)
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                        Endpoint / Event
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                        Delivery Status
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                        HTTP Status
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                        Error Message
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="font-body text-[12px] text-light-on-surface-variant italic">
                      <td className="px-3.5 py-3">ISO timestamp formatted in IST</td>
                      <td className="px-3.5 py-3">e.g. /api/webhooks/website-leads · lead.submitted</td>
                      <td className="px-3.5 py-3">Success | Failed | Pending</td>
                      <td className="px-3.5 py-3 font-mono">200 / 400 / 401 / 500</td>
                      <td className="px-3.5 py-3">Validation or signature error detail</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">Timestamp (IST)</th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">Endpoint / Event</th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">Status</th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">Error Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant text-[13px]">
                {webhookEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface-variant whitespace-nowrap">
                      {formatISTDateTime(ev.timestamp)}
                    </td>
                    <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface">
                      {ev.endpointPath} · {ev.eventType}
                    </td>
                    <td className="px-4 py-3 font-semibold">{ev.status}</td>
                    <td className="px-4 py-3 text-light-on-surface-variant">{ev.errorMessage || '—'}</td>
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
        title={editingId ? 'Edit Webhook Draft' : 'New Webhook Draft'}
        subtitle="UI-only configuration — backend processing is not yet connected."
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
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder={makeSlug(name || 'website-leads')}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-mono text-[13px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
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
              placeholder="Optional notes on how this payload should be handled."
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
              onClick={() => setEditorOpen(false)}
              className="px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container"
            >
              Save Draft
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete webhook draft?"
        message={`Remove the draft configuration "${deleteTarget?.name || ''}" from this UI preview?`}
        confirmLabel="Delete Draft"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
