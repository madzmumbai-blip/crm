import {
  Activity,
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Database,
  KeyRound,
  ScrollText,
  ShieldCheck,
  Webhook,
} from 'lucide-react';
import { EmptyState } from '../EmptyState';
import { formatISTDateTime } from '../../lib/format';
import type { ApiLogEntry, UserRecord } from '../../types/crm';
import type {
  ApiKeyRecord,
  IntegrationHealthResponse,
  IntegrationTab,
  WebhookEndpointConfig,
  WebhookEventRecord,
} from '../../types/integrations';

interface IntegrationOverviewTabProps {
  user: UserRecord;
  health: IntegrationHealthResponse | null;
  healthLoading: boolean;
  apiLogs: ApiLogEntry[];
  webhookLogs: WebhookEventRecord[];
  logsLoading: boolean;
  webhooks: WebhookEndpointConfig[];
  apiKeys: ApiKeyRecord[];
  onSwitchTab: (tab: IntegrationTab) => void;
}

export function IntegrationOverviewTab({
  user,
  health,
  healthLoading,
  apiLogs,
  webhookLogs,
  logsLoading,
  webhooks,
  apiKeys,
  onSwitchTab,
}: IntegrationOverviewTabProps) {
  const isAdmin = user.role === 'Admin';
  const totalApiRequests = apiLogs.length + webhookLogs.length;
  const successfulRequests =
    apiLogs.filter((l) => l.status >= 200 && l.status < 400).length +
    webhookLogs.filter((w) => w.status === 'Success').length;
  const failedRequests =
    apiLogs.filter((l) => l.status >= 400).length +
    webhookLogs.filter((w) => w.status === 'Failed').length;
  const activeWebhooksCount = webhooks.filter((w) => w.active).length;

  const dbConnected = Boolean(health?.database?.connected ?? health?.databaseConnected);
  const webhooksReady = Boolean(health?.features?.webhooksOperational ?? health?.operational);
  const apiKeysReady = Boolean(health?.features?.apiKeysOperational);
  const activeDbKeys = apiKeys.filter((k) => k.status === 'active').length;

  const recentCombined = [
    ...webhookLogs.map((w) => ({
      id: `wh-${w.id}`,
      timestamp: w.timestamp,
      source: w.source || 'Webhook',
      endpoint: `POST ${w.endpointPath}`,
      ok: w.status === 'Success',
      label: w.status,
      httpStatus: w.httpStatus,
      summary: w.errorMessage || `Target: ${w.targetModule}`,
    })),
    ...apiLogs.map((l) => ({
      id: `api-${l.id}`,
      timestamp: l.timestamp,
      source: l.channel === 'internal' ? 'Internal CRM' : 'REST API',
      endpoint: `${l.method} ${l.endpoint}`,
      ok: l.status >= 200 && l.status < 400,
      label: l.status >= 200 && l.status < 400 ? 'Success' : 'Failed',
      httpStatus: l.status,
      summary:
        l.errorSummary ||
        (typeof l.totalCount === 'number'
          ? `${l.totalCount} received · ${l.createdCount ?? 0} created, ${l.updatedCount ?? 0} updated`
          : `${l.latencyMs} ms`),
    })),
  ]
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 8);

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
            Recorded REST API &amp; webhook requests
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
            <span className="w-8 h-8 rounded-[8px] bg-light-surface-container-low text-light-primary flex items-center justify-center shrink-0">
              <Webhook className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <span className="font-headline text-[28px] leading-[34px] font-semibold text-light-on-surface tabular-nums">
            {healthLoading ? '—' : activeWebhooksCount.toLocaleString('en-IN')}
          </span>
          <span className="font-body text-[12px] text-light-on-surface-variant">
            {webhooksReady
              ? `${webhooks.length} registered endpoint${webhooks.length === 1 ? '' : 's'}`
              : 'Database setup required'}
          </span>
        </article>
      </div>

      {/* Admin-only Infrastructure Status Panel */}
      {isAdmin && (
        <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-headline text-[16px] font-semibold text-light-on-surface flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-light-primary" aria-hidden="true" />
                <span>Integration Service Status</span>
              </h2>
              <p className="font-body text-[12px] text-light-on-surface-variant">
                Live health checks reported by the CRM backend API.
              </p>
            </div>
            {health?.checkedAt && (
              <span className="font-mono text-[11px] text-light-on-surface-variant">
                Checked {formatISTDateTime(health.checkedAt)}
              </span>
            )}
          </header>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1">
              <span className="font-body text-[11px] font-semibold text-light-on-surface-variant">
                Backend API
              </span>
              <span className="font-body text-[13px] font-semibold text-success">
                {healthLoading ? 'Checking…' : health?.backendConnected ? 'Connected' : 'Unavailable'}
              </span>
            </div>

            <div className="p-3.5 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1">
              <span className="font-body text-[11px] font-semibold text-light-on-surface-variant flex items-center gap-1">
                <Database className="w-3.5 h-3.5" aria-hidden="true" />
                PostgreSQL Database
              </span>
              <span
                className={`font-body text-[13px] font-semibold ${
                  dbConnected && health?.database?.schemaReady
                    ? 'text-success'
                    : 'text-warning'
                }`}
              >
                {healthLoading
                  ? 'Checking…'
                  : !health?.database?.configured
                  ? 'Not Configured'
                  : !dbConnected
                  ? 'Connection Failed'
                  : health?.database?.schemaReady
                  ? 'Connected'
                  : 'Schema Incomplete'}
              </span>
            </div>

            <div className="p-3.5 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1">
              <span className="font-body text-[11px] font-semibold text-light-on-surface-variant">
                API Credentials
              </span>
              <span
                className={`font-body text-[13px] font-semibold ${
                  apiKeysReady || health?.auth?.legacyApiKeyConfigured
                    ? 'text-success'
                    : 'text-warning'
                }`}
              >
                {healthLoading
                  ? 'Checking…'
                  : apiKeysReady
                  ? `${activeDbKeys} active scoped key${activeDbKeys === 1 ? '' : 's'}`
                  : health?.auth?.legacyApiKeyConfigured
                  ? 'Primary key configured'
                  : 'Not Configured'}
              </span>
            </div>

            <div className="p-3.5 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1">
              <span className="font-body text-[11px] font-semibold text-light-on-surface-variant">
                Webhook Processing
              </span>
              <span
                className={`font-body text-[13px] font-semibold ${
                  webhooksReady ? 'text-success' : 'text-warning'
                }`}
              >
                {healthLoading
                  ? 'Checking…'
                  : webhooksReady
                  ? 'Operational'
                  : !dbConnected
                  ? 'Awaiting Database'
                  : !health?.database?.schemaReady
                  ? 'Awaiting Schema'
                  : 'Awaiting Encryption Key'}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Quick navigation cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onSwitchTab('webhooks')}
          className="text-left bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col justify-between gap-3 hover:bg-light-surface-container-low transition-colors"
        >
          <div className="flex flex-col gap-1.5">
            <Webhook className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h3 className="font-headline text-[15px] font-semibold text-light-on-surface">
              Webhook Endpoints
            </h3>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Register incoming endpoints, target CRM modules, and payload field mappings.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 font-body text-[12px] font-semibold text-light-primary">
            Manage webhooks <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSwitchTab('api-keys')}
          className="text-left bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col justify-between gap-3 hover:bg-light-surface-container-low transition-colors"
        >
          <div className="flex flex-col gap-1.5">
            <KeyRound className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h3 className="font-headline text-[15px] font-semibold text-light-on-surface">
              API Credentials
            </h3>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Create, rotate, and revoke scoped server-side credentials for integrations.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 font-body text-[12px] font-semibold text-light-primary">
            Manage keys <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSwitchTab('docs')}
          className="text-left bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col justify-between gap-3 hover:bg-light-surface-container-low transition-colors"
        >
          <div className="flex flex-col gap-1.5">
            <BookOpen className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h3 className="font-headline text-[15px] font-semibold text-light-on-surface">
              API Documentation
            </h3>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Copyable request structures, payloads, auth headers, and responses.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 font-body text-[12px] font-semibold text-light-primary">
            View docs <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSwitchTab('activity')}
          className="text-left bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col justify-between gap-3 hover:bg-light-surface-container-low transition-colors"
        >
          <div className="flex flex-col gap-1.5">
            <ScrollText className="w-4 h-4 text-light-primary" aria-hidden="true" />
            <h3 className="font-headline text-[15px] font-semibold text-light-on-surface">
              Activity Logs
            </h3>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Inspect API and webhook request statuses, timestamps, and error details.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 font-body text-[12px] font-semibold text-light-primary">
            Inspect logs <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>
      </div>

      {/* Recent activity */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md overflow-hidden">
        <header className="px-5 py-4 border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-[18px] font-semibold text-light-on-surface">
              Recent Integration Activity
            </h2>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Latest incoming API and webhook requests processed by the server.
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
        ) : recentCombined.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={Activity}
              title="No integration activity recorded yet"
              description="External API requests and incoming webhook deliveries will appear here automatically."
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
                {recentCombined.map((row) => (
                  <tr key={row.id} className="hover:bg-light-surface-container-low transition-colors">
                    <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface-variant whitespace-nowrap">
                      {formatISTDateTime(row.timestamp)}
                    </td>
                    <td className="px-4 py-3 text-light-on-surface whitespace-nowrap">
                      {row.source}
                    </td>
                    <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface whitespace-nowrap">
                      {row.endpoint}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full font-body text-[11px] font-semibold ${
                          row.ok
                            ? 'bg-success-container text-on-success-container'
                            : 'bg-light-error-container text-light-on-error-container'
                        }`}
                      >
                        {row.label}
                        {row.httpStatus ? ` (${row.httpStatus})` : ''}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-light-on-surface-variant max-w-xs truncate">
                      {row.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
