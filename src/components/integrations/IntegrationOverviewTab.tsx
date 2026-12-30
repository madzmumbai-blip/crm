import {
  Activity,
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  KeyRound,
  ScrollText,
  Webhook,
} from 'lucide-react';
import { EmptyState } from '../EmptyState';
import { formatISTDateTime } from '../../lib/format';
import type { ApiLogEntry } from '../../types/crm';
import type {
  CredentialDraft,
  IntegrationTab,
  WebhookEndpointConfig,
} from '../../types/integrations';

interface IntegrationOverviewTabProps {
  apiLogs: ApiLogEntry[];
  logsLoading: boolean;
  webhooks: WebhookEndpointConfig[];
  credentialDrafts: CredentialDraft[];
  onSwitchTab: (tab: IntegrationTab) => void;
}

export function IntegrationOverviewTab({
  apiLogs,
  logsLoading,
  webhooks,
  credentialDrafts,
  onSwitchTab,
}: IntegrationOverviewTabProps) {
  const totalApiRequests = apiLogs.length;
  const successfulRequests = apiLogs.filter((l) => l.status >= 200 && l.status < 400).length;
  const failedRequests = apiLogs.filter((l) => l.status >= 400).length;
  const enabledDraftWebhooks = webhooks.filter((w) => w.active).length;

  const recentLogs = apiLogs.slice(0, 8);

  return (
    <div className="flex flex-col gap-6">
      {/* KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <article className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-body text-[12px] font-semibold text-light-on-surface-variant">
              Total API Requests
            </span>
            <span className="w-8 h-8 rounded-[8px] bg-light-surface-container-low text-light-primary flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <span className="font-headline text-[28px] leading-[34px] font-semibold text-light-on-surface tabular-nums">
            {logsLoading ? '—' : totalApiRequests.toLocaleString('en-IN')}
          </span>
          <span className="font-body text-[12px] text-light-on-surface-variant">
            From existing <code className="font-mono text-[11px]">/api/api-logs</code>
          </span>
        </article>

        <article className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-body text-[12px] font-semibold text-light-on-surface-variant">
              Successful Requests
            </span>
            <span className="w-8 h-8 rounded-[8px] bg-success-container text-on-success-container flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <span className="font-headline text-[28px] leading-[34px] font-semibold text-success tabular-nums">
            {logsLoading ? '—' : successfulRequests.toLocaleString('en-IN')}
          </span>
          <span className="font-body text-[12px] text-light-on-surface-variant">
            HTTP 2xx–3xx responses
          </span>
        </article>

        <article className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-body text-[12px] font-semibold text-light-on-surface-variant">
              Failed Requests
            </span>
            <span className="w-8 h-8 rounded-[8px] bg-light-error-container text-light-on-error-container flex items-center justify-center shrink-0">
              <AlertCircle className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <span className="font-headline text-[28px] leading-[34px] font-semibold text-light-error tabular-nums">
            {logsLoading ? '—' : failedRequests.toLocaleString('en-IN')}
          </span>
          <span className="font-body text-[12px] text-light-on-surface-variant">
            HTTP 4xx–5xx responses
          </span>
        </article>

        <article className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-body text-[12px] font-semibold text-light-on-surface-variant">
              Active Webhooks
            </span>
            <span className="w-8 h-8 rounded-[8px] bg-warning-container text-on-warning-container flex items-center justify-center shrink-0">
              <Webhook className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="font-headline text-[28px] leading-[34px] font-semibold text-light-on-surface tabular-nums">
              0
            </span>
            <span className="font-body text-[12px] text-warning font-semibold">
              Backend pending
            </span>
          </div>
          <span className="font-body text-[12px] text-light-on-surface-variant">
            {enabledDraftWebhooks} of {webhooks.length} draft endpoints toggled on
          </span>
        </article>
      </div>

      {/* Quick setup readiness cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onSwitchTab('webhooks')}
          className="text-left bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col justify-between gap-3 hover:bg-light-surface-container-low transition-colors"
        >
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <Webhook className="w-4 h-4 text-light-primary" aria-hidden="true" />
              <span className="px-2 py-0.5 rounded-full bg-warning-container text-on-warning-container font-body text-[11px] font-semibold">
                UI Preview
              </span>
            </div>
            <h3 className="font-headline text-[15px] font-semibold text-light-on-surface">
              Webhook Configuration
            </h3>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Define target CRM modules and external-to-CRM field mappings for incoming webhooks.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 font-body text-[12px] font-semibold text-light-primary">
            Configure endpoints <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSwitchTab('api-keys')}
          className="text-left bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col justify-between gap-3 hover:bg-light-surface-container-low transition-colors"
        >
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <KeyRound className="w-4 h-4 text-light-primary" aria-hidden="true" />
              <span className="px-2 py-0.5 rounded-full bg-info-container text-on-info-container font-body text-[11px] font-semibold">
                {credentialDrafts.length} drafts
              </span>
            </div>
            <h3 className="font-headline text-[15px] font-semibold text-light-on-surface">
              API Credentials
            </h3>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Prepare scoped API keys and webhook signing credentials without exposing secrets.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 font-body text-[12px] font-semibold text-light-primary">
            Manage credentials <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSwitchTab('docs')}
          className="text-left bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col justify-between gap-3 hover:bg-light-surface-container-low transition-colors"
        >
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <BookOpen className="w-4 h-4 text-light-primary" aria-hidden="true" />
              <span className="px-2 py-0.5 rounded-full bg-light-surface-container text-light-on-surface-variant font-body text-[11px] font-semibold">
                4 specs
              </span>
            </div>
            <h3 className="font-headline text-[15px] font-semibold text-light-on-surface">
              API Documentation
            </h3>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Copyable payload schemas, auth headers, and responses for leads, contacts, and enquiries.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 font-body text-[12px] font-semibold text-light-primary">
            Open documentation <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSwitchTab('activity')}
          className="text-left bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col justify-between gap-3 hover:bg-light-surface-container-low transition-colors"
        >
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <ScrollText className="w-4 h-4 text-light-primary" aria-hidden="true" />
              <span className="px-2 py-0.5 rounded-full bg-light-surface-container text-light-on-surface-variant font-body text-[11px] font-semibold">
                Live + Planned
              </span>
            </div>
            <h3 className="font-headline text-[15px] font-semibold text-light-on-surface">
              Activity Logs
            </h3>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Inspect request status, timestamps, error messages, and pending webhook log slots.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 font-body text-[12px] font-semibold text-light-primary">
            Inspect logs <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>
      </div>

      {/* Recent integration activity */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md overflow-hidden">
        <header className="px-5 py-4 border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-[18px] font-semibold text-light-on-surface">
              Recent Integration Activity
            </h2>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Shows recent live requests recorded by existing <code className="font-mono text-[11px]">/api/v1/*</code> endpoints. Incoming webhook events will appear here once backend processing is live.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSwitchTab('activity')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low whitespace-nowrap"
          >
            View all logs
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </header>

        {logsLoading ? (
          <div className="p-8 text-center font-body text-[13px] text-light-on-surface-variant">
            Loading recent activity...
          </div>
        ) : recentLogs.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={Activity}
              title="No integration activity recorded yet"
              description="Once external apps call /api/v1/leads or /api/v1/contacts — or after incoming webhook processing is wired up — recent requests will appear here."
            />
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Timestamp (IST)
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Source
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Endpoint
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Summary
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-body text-[13px] tabular-nums">
                {recentLogs.map((log) => {
                  const ok = log.status >= 200 && log.status < 400;
                  return (
                    <tr key={log.id} className="hover:bg-light-surface-container-low transition-colors">
                      <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface-variant whitespace-nowrap">
                        {formatISTDateTime(log.timestamp)}
                      </td>
                      <td className="px-4 py-3 text-light-on-surface whitespace-nowrap">
                        {log.channel === 'internal' ? 'Internal CRM' : 'REST API'}
                      </td>
                      <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface whitespace-nowrap">
                        {log.method} {log.endpoint}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full font-body text-[11px] font-semibold ${
                            ok
                              ? 'bg-success-container text-on-success-container'
                              : 'bg-light-error-container text-light-on-error-container'
                          }`}
                        >
                          {ok ? 'Success' : 'Failed'} ({log.status})
                        </span>
                      </td>
                      <td className="px-4 py-3 text-light-on-surface-variant max-w-xs truncate">
                        {log.errorSummary ||
                          (typeof log.totalCount === 'number'
                            ? `${log.totalCount} received · ${log.createdCount ?? 0} created, ${log.updatedCount ?? 0} updated`
                            : `${log.latencyMs} ms`)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
