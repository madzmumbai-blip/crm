import {
  ArrowRight,
  Ban,
  Check,
  Copy,
  Database,
  KeyRound,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { EmptyState } from '../EmptyState';
import { Modal } from '../Modal';
import { apiRequest } from '../../lib/api';
import { formatISTDateTime } from '../../lib/format';
import { getApiKeysHealthStatus } from '../../lib/integrationHealth';
import type { RouteView, UserRecord } from '../../types/crm';
import {
  API_KEY_SCOPES,
  type ApiKeyRecord,
  type IntegrationHealthResponse,
} from '../../types/integrations';

interface ApiKeysUiTabProps {
  user: UserRecord;
  health: IntegrationHealthResponse | null;
  healthLoading: boolean;
  healthError: string | null;
  apiKeys: ApiKeyRecord[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNavigate: (view: RouteView) => void;
}

export function ApiKeysUiTab({
  user,
  health,
  healthLoading,
  healthError,
  apiKeys,
  loading,
  onRefresh,
  onNavigate,
}: ApiKeysUiTabProps) {
  const isAdmin = user.role === 'Admin';
  const operational = Boolean(health?.features?.apiKeysOperational);
  const healthStatus = getApiKeysHealthStatus(health, healthLoading, healthError);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    'leads:write',
    'contacts:write',
  ]);
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [migrating, setMigrating] = useState(false);

  const [revealedKey, setRevealedKey] = useState<{
    label: string;
    value: string;
    copied: boolean;
  } | null>(null);

  const [actionTarget, setActionTarget] = useState<{
    type: 'regenerate' | 'revoke';
    item: ApiKeyRecord;
  } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  function toggleScope(scope: string) {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  }

  async function handleCreateKey(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError('Enter a name for this API key.');
      return;
    }
    if (selectedScopes.length === 0) {
      setFormError('Select at least one permission scope.');
      return;
    }
    setCreating(true);
    setFormError(null);
    setActionError(null);
    try {
      const res = await apiRequest<{ item: ApiKeyRecord; plaintextKey: string }>(
        '/api/integrations/api-keys',
        {
          method: 'POST',
          body: JSON.stringify({ name: trimmed, scopes: selectedScopes }),
        }
      );
      setCreateOpen(false);
      setName('');
      setRevealedKey({
        label: res.item.name,
        value: res.plaintextKey,
        copied: false,
      });
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create API key.');
    } finally {
      setCreating(false);
    }
  }

  async function handleConfirmAction() {
    if (!actionTarget) return;
    const { type, item } = actionTarget;
    setActionBusy(true);
    setActionError(null);
    try {
      if (type === 'revoke') {
        await apiRequest(`/api/integrations/api-keys/${encodeURIComponent(item.id)}/revoke`, {
          method: 'POST',
        });
      } else {
        const res = await apiRequest<{ plaintextKey: string }>(
          `/api/integrations/api-keys/${encodeURIComponent(item.id)}/regenerate`,
          { method: 'POST' }
        );
        setRevealedKey({
          label: item.name,
          value: res.plaintextKey,
          copied: false,
        });
      }
      setActionTarget(null);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Operation failed.');
      setActionTarget(null);
    } finally {
      setActionBusy(false);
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

  return (
    <div className="flex flex-col gap-6">
      {/* Existing primary ingestion key */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-headline text-[16px] font-semibold text-light-on-surface flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-light-primary" aria-hidden="true" />
              <span>Primary Ingestion API Key</span>
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-success-container text-on-success-container font-body text-[11px] font-semibold">
              Active
            </span>
          </div>
          <p className="font-body text-[13px] text-light-on-surface-variant">
            {isAdmin
              ? 'Manage the existing server-managed LEADS_API_KEY used for /api/v1/leads and /api/v1/contacts in Reports & Settings.'
              : 'Administrator access is required to manage API credentials.'}
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => onNavigate('reports-settings')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[13px] font-semibold text-light-on-surface hover:bg-light-surface-container-low whitespace-nowrap"
          >
            <span>Open Reports &amp; Settings</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </section>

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

      {/* Scoped DB-backed API keys */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md overflow-hidden">
        <header className="px-5 py-4 border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-[18px] font-semibold text-light-on-surface">
              Scoped API Keys
            </h2>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Issue per-integration credentials hashed on the server. Full keys are shown once upon creation.
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              disabled={!operational}
              onClick={() => {
                setFormError(null);
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Create API Key</span>
            </button>
          )}
        </header>

        {!operational && isAdmin && healthStatus.message && (
          <div
            role={healthStatus.isError ? 'alert' : 'status'}
            className={`px-5 py-3 border-b font-body text-[13px] flex flex-wrap items-center justify-between gap-3 ${
              healthStatus.isError
                ? 'border-light-error/30 bg-light-error-container text-light-on-error-container'
                : 'border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant'
            }`}
          >
            <span>{healthStatus.message}</span>
            {healthStatus.canInitializeSchema && (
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
          <div className="p-8 text-center font-body text-[13px] text-light-on-surface-variant">
            Loading API keys...
          </div>
        ) : apiKeys.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={KeyRound}
              title="No scoped API keys created"
              description={
                operational
                  ? 'Create a scoped API key to grant an external service access to specific CRM endpoints.'
                  : 'Additional scoped keys will appear here once PostgreSQL is connected.'
              }
              actionLabel={isAdmin && operational ? 'Create API Key' : undefined}
              onAction={isAdmin && operational ? () => setCreateOpen(true) : undefined}
            />
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Name &amp; Scopes
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Key
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Last Used (IST)
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-body text-[13px]">
                {apiKeys.map((cred) => {
                  const isRevoked = cred.status === 'revoked';
                  return (
                    <tr key={cred.id} className="hover:bg-light-surface-container-low transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-light-on-surface">{cred.name}</div>
                        <div className="text-[11px] font-mono text-light-on-surface-variant">
                          {cred.scopes.join(', ')}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <code className="px-2 py-1 rounded-[6px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[11px] text-light-on-surface">
                          {cred.maskedKey}
                        </code>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                            isRevoked
                              ? 'bg-light-error-container text-light-on-error-container'
                              : 'bg-success-container text-on-success-container'
                          }`}
                        >
                          {isRevoked ? 'Revoked' : 'Active'}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-light-on-surface-variant whitespace-nowrap">
                        {cred.lastUsedAt ? formatISTDateTime(cred.lastUsedAt) : 'Never'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {isAdmin && (
                          <div className="flex items-center justify-end gap-1.5">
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
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Create API key modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create API Key"
        subtitle="Only a secure hash is stored on the server. Copy the full key once created."
      >
        <form onSubmit={handleCreateKey} className="flex flex-col gap-4">
          {formError && (
            <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {formError}
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Key Name
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Website Enquiry Intake"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <div className="flex flex-col gap-2">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Permissions / Scopes
            </span>
            <div className="flex flex-wrap gap-2">
              {API_KEY_SCOPES.map((sc) => {
                const active = selectedScopes.includes(sc.value);
                return (
                  <button
                    key={sc.value}
                    type="button"
                    onClick={() => toggleScope(sc.value)}
                    className={`px-3 py-1.5 rounded-[8px] border font-body text-[12px] font-semibold transition-colors ${
                      active
                        ? 'border-light-primary bg-light-secondary-container text-light-on-secondary-container'
                        : 'border-light-outline-variant bg-light-surface text-light-on-surface-variant hover:bg-light-surface-container-low'
                    }`}
                  >
                    {sc.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-light-outline-variant">
            <button
              type="button"
              disabled={creating}
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-50"
            >
              {creating ? 'Generating…' : 'Generate Key'}
            </button>
          </div>
        </form>
      </Modal>

      {/* One-time Key Reveal Modal */}
      <Modal
        open={Boolean(revealedKey)}
        onClose={() => setRevealedKey(null)}
        title={`Copy API Key: ${revealedKey?.label || ''}`}
        subtitle="For security, this full key is shown only once and cannot be retrieved again."
      >
        {revealedKey && (
          <div className="flex flex-col gap-4">
            <div className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[12px] text-light-on-surface break-all select-all">
              {revealedKey.value}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(revealedKey.value).catch(() => {});
                  setRevealedKey((prev) => (prev ? { ...prev, copied: true } : null));
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
              >
                {revealedKey.copied ? (
                  <>
                    <Check className="w-4 h-4 text-success" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>Copy Key</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setRevealedKey(null)}
                className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(actionTarget)}
        title={
          actionTarget?.type === 'regenerate' ? 'Regenerate API key?' : 'Revoke API key?'
        }
        message={
          actionTarget?.type === 'regenerate'
            ? `A new key will immediately replace "${actionTarget.item.name}". The previous key will stop working.`
            : `Revoke "${actionTarget?.item.name || ''}"? Any external services using this key will immediately receive 401 Unauthorized.`
        }
        confirmLabel={
          actionBusy
            ? 'Processing…'
            : actionTarget?.type === 'regenerate'
            ? 'Regenerate Key'
            : 'Revoke Key'
        }
        busy={actionBusy}
        onCancel={() => setActionTarget(null)}
        onConfirm={handleConfirmAction}
      />
    </div>
  );
}
