import {
  ArrowRight,
  Ban,
  Check,
  Copy,
  Info,
  KeyRound,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { EmptyState } from '../EmptyState';
import { Modal } from '../Modal';
import { formatISTDateTime } from '../../lib/format';
import type { RouteView, UserRecord } from '../../types/crm';
import {
  WEBHOOK_MODULES,
  type CredentialDraft,
  type CredentialScope,
  type WebhookTargetModule,
} from '../../types/integrations';

interface ApiKeysUiTabProps {
  user: UserRecord;
  credentials: CredentialDraft[];
  onChangeCredentials: (next: CredentialDraft[]) => void;
  onNavigate: (view: RouteView) => void;
}

function makeDraftId(): string {
  return `cred_draft_${Math.random().toString(36).slice(2, 9)}`;
}

export function ApiKeysUiTab({
  user,
  credentials,
  onChangeCredentials,
  onNavigate,
}: ApiKeysUiTabProps) {
  const isAdmin = user.role === 'Admin';
  const [createOpen, setCreateOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [scope, setScope] = useState<CredentialScope>('Ingest (Write)');
  const [selectedModules, setSelectedModules] = useState<WebhookTargetModule[]>([
    'Leads',
    'Contacts',
  ]);
  const [formError, setFormError] = useState<string | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionTarget, setActionTarget] = useState<{
    type: 'regenerate' | 'revoke';
    item: CredentialDraft;
  } | null>(null);

  function toggleModule(mod: WebhookTargetModule) {
    setSelectedModules((prev) =>
      prev.includes(mod) ? prev.filter((m) => m !== mod) : [...prev, mod]
    );
  }

  function handleGenerateDraft(e: FormEvent) {
    e.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) {
      setFormError('Enter a descriptive name for this credential.');
      return;
    }
    if (selectedModules.length === 0) {
      setFormError('Select at least one CRM module.');
      return;
    }
    const id = makeDraftId();
    const next: CredentialDraft = {
      id,
      label: trimmed,
      scope,
      modules: selectedModules,
      status: 'Pending Backend',
      placeholderRef: `placeholder:${id}`,
      createdAt: new Date().toISOString(),
      lastRotatedAt: null,
    };
    onChangeCredentials([next, ...credentials]);
    setCreateOpen(false);
    setLabel('');
    setFormError(null);
    setNotice(
      `Draft credential slot "${next.label}" created in UI preview. No real API key or secret was generated.`
    );
  }

  function handleConfirmAction() {
    if (!actionTarget) return;
    const { type, item } = actionTarget;
    if (type === 'regenerate') {
      const rotatedAt = new Date().toISOString();
      onChangeCredentials(
        credentials.map((c) =>
          c.id === item.id
            ? { ...c, status: 'Pending Backend', lastRotatedAt: rotatedAt }
            : c
        )
      );
      setNotice(
        `Rotation requested for "${item.label}" (UI only). Implement server-side key rotation in the backend to issue a real secret.`
      );
    } else {
      onChangeCredentials(
        credentials.map((c) =>
          c.id === item.id ? { ...c, status: 'Revoked (Draft)' } : c
        )
      );
      setNotice(
        `"${item.label}" marked Revoked in UI preview. Backend enforcement is pending.`
      );
    }
    setActionTarget(null);
  }

  function handleCopyPlaceholder(item: CredentialDraft) {
    navigator.clipboard?.writeText(item.placeholderRef).catch(() => {});
    setCopiedId(item.id);
    setNotice(
      'Copied non-secret placeholder reference ID only — real API keys are issued exclusively on the server.'
    );
    setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1800);
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Existing live key pointer */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-headline text-[16px] font-semibold text-light-on-surface flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-light-primary" aria-hidden="true" />
              <span>Existing Server Key (LEADS_API_KEY)</span>
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-success-container text-on-success-container font-body text-[11px] font-semibold">
              Existing Backend
            </span>
          </div>
          <p className="font-body text-[13px] text-light-on-surface-variant">
            {isAdmin
              ? 'Your existing server-managed LEADS_API_KEY for /api/v1/leads and /api/v1/contacts remains safely in Reports & Settings. No secrets are stored or exposed in this preview UI.'
              : 'Admin access is required to view or manage the existing server-side LEADS_API_KEY.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('reports-settings')}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[13px] font-semibold text-light-on-surface hover:bg-light-surface-container-low whitespace-nowrap"
        >
          <span>Open Reports &amp; Settings</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </section>

      {/* Notice for UI-only credential management */}
      <div className="px-4 py-3 rounded-[8px] border border-warning/30 bg-warning-container/60 text-on-warning-container flex items-start gap-2.5">
        <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="font-body text-[13px] leading-[19px]">
          <strong>UI Only — No Secrets Generated Here:</strong> The credential table below prepares multi-key API and webhook signing management for backend integration. Generate, Regenerate, Revoke, and Copy controls never create or expose real credentials in frontend code.
        </p>
      </div>

      {notice && (
        <div role="status" className="px-4 py-2.5 rounded-[8px] bg-info-container text-on-info-container font-body text-[13px]">
          {notice}
        </div>
      )}

      {/* Multi-key management UI */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md overflow-hidden">
        <header className="px-5 py-4 border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-[18px] font-semibold text-light-on-surface">
              Scoped API Credentials &amp; Signing Secrets (Draft UI)
            </h2>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Plan scoped keys for external apps, enquiry forms, and webhook HMAC signature verification.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Generate Credential</span>
          </button>
        </header>

        {credentials.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={KeyRound}
              title="No draft credentials configured"
              description="Add credential slots to define which external systems will receive scoped API keys or webhook signing secrets once backend issuance is built."
              actionLabel="Generate Credential"
              onAction={() => setCreateOpen(true)}
            />
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Name &amp; Modules
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Scope
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Credential Value
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Updated (IST)
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap text-right">
                    Actions (UI Only)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-body text-[13px]">
                {credentials.map((cred) => {
                  const isRevoked = cred.status === 'Revoked (Draft)';
                  return (
                    <tr key={cred.id} className="hover:bg-light-surface-container-low transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-light-on-surface">{cred.label}</div>
                        <div className="text-[11px] text-light-on-surface-variant">
                          {cred.modules.join(', ')}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-light-on-surface">
                        {cred.scope}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <code className="px-2 py-1 rounded-[6px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[11px] text-light-on-surface-variant">
                          •••••••• (pending server)
                        </code>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                            isRevoked
                              ? 'bg-light-error-container text-light-on-error-container'
                              : 'bg-warning-container text-on-warning-container'
                          }`}
                        >
                          {cred.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-light-on-surface-variant whitespace-nowrap">
                        {formatISTDateTime(cred.lastRotatedAt || cred.createdAt)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyPlaceholder(cred)}
                            title="Copy non-secret placeholder ID"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface"
                          >
                            {copiedId === cred.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-success" aria-hidden="true" />
                                <span>Copied Ref</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Copy Ref</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={isRevoked}
                            onClick={() => setActionTarget({ type: 'regenerate', item: cred })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface disabled:opacity-40"
                          >
                            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Regenerate</span>
                          </button>
                          <button
                            type="button"
                            disabled={isRevoked}
                            onClick={() => setActionTarget({ type: 'revoke', item: cred })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-light-error/30 font-body text-[12px] font-semibold text-light-error hover:bg-light-error-container/50 disabled:opacity-40"
                          >
                            <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Revoke</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Generate Draft Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Generate Credential Slot (UI Preview)"
        subtitle="Defines a scoped credential placeholder. No secret key is created in the browser."
      >
        <form onSubmit={handleGenerateDraft} className="flex flex-col gap-4">
          {formError && (
            <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {formError}
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Credential Label
            </span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Website Enquiry Intake"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Access Scope
            </span>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as CredentialScope)}
              className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            >
              <option value="Ingest (Write)">Ingest (Write)</option>
              <option value="Read Only">Read Only</option>
              <option value="Webhook Signing">Webhook Signing</option>
            </select>
          </label>

          <div className="flex flex-col gap-2">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              CRM Module Access
            </span>
            <div className="flex flex-wrap gap-2">
              {WEBHOOK_MODULES.map((mod) => {
                const active = selectedModules.includes(mod);
                return (
                  <button
                    key={mod}
                    type="button"
                    onClick={() => toggleModule(mod)}
                    className={`px-3 py-1.5 rounded-[8px] border font-body text-[12px] font-semibold transition-colors ${
                      active
                        ? 'border-light-primary bg-light-secondary-container text-light-on-secondary-container'
                        : 'border-light-outline-variant bg-light-surface text-light-on-surface-variant hover:bg-light-surface-container-low'
                    }`}
                  >
                    {mod}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-light-outline-variant">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container"
            >
              Create Placeholder
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(actionTarget)}
        title={
          actionTarget?.type === 'regenerate'
            ? 'Regenerate credential placeholder?'
            : 'Revoke credential placeholder?'
        }
        message={
          actionTarget?.type === 'regenerate'
            ? `This simulates rotating "${actionTarget.item.label}" in UI preview only. No server key will be changed until backend integration is wired.`
            : `Mark "${actionTarget?.item.label || ''}" as Revoked in this UI preview? Backend revocation checks are not connected yet.`
        }
        confirmLabel={
          actionTarget?.type === 'regenerate' ? 'Simulate Regenerate' : 'Mark Revoked'
        }
        onCancel={() => setActionTarget(null)}
        onConfirm={handleConfirmAction}
      />
    </div>
  );
}
