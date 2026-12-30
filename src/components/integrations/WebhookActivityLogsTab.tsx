import { Eye, Info, RefreshCw, ScrollText, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { EmptyState } from '../EmptyState';
import { Modal } from '../Modal';
import { formatISTDateTime } from '../../lib/format';
import type { ApiLogEntry } from '../../types/crm';
import type {
  ActivityFilterStatus,
  ActivitySourceFilter,
  UnifiedActivityRow,
  WebhookEventRecord,
} from '../../types/integrations';

interface WebhookActivityLogsTabProps {
  apiLogs: ApiLogEntry[];
  webhookEvents: WebhookEventRecord[];
  loading: boolean;
  onRefresh: () => void;
}

export function WebhookActivityLogsTab({
  apiLogs,
  webhookEvents,
  loading,
  onRefresh,
}: WebhookActivityLogsTabProps) {
  const [sourceFilter, setSourceFilter] = useState<ActivitySourceFilter>('all');
  const [statusFilter, setStatusFilter] = useState<ActivityFilterStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRow, setSelectedRow] = useState<UnifiedActivityRow | null>(null);

  const combinedRows = useMemo<UnifiedActivityRow[]>(() => {
    const apiRows: UnifiedActivityRow[] = apiLogs.map((log) => {
      const ok = log.status >= 200 && log.status < 400;
      const summaryParts: string[] = [];
      if (typeof log.totalCount === 'number') {
        summaryParts.push(
          `${log.totalCount} received (${log.createdCount ?? 0}C / ${log.updatedCount ?? 0}U / ${log.rejectedCount ?? 0}R)`
        );
      }
      if (log.errorSummary) summaryParts.push(log.errorSummary);
      return {
        id: `api-${log.id}`,
        kind: 'api',
        timestamp: log.timestamp,
        source: log.channel === 'internal' ? 'Internal CRM' : 'REST API',
        eventType: log.endpoint.includes('leads')
          ? 'api.leads.ingest'
          : log.endpoint.includes('contacts')
          ? 'api.contacts.ingest'
          : 'api.request',
        endpoint: `${log.method} ${log.endpoint}`,
        status: ok ? 'Success' : 'Failed',
        httpStatus: log.status,
        latencyMs: log.latencyMs,
        summary: summaryParts.join(' · ') || `${log.latencyMs} ms`,
        errorMessage: log.status >= 400 ? log.errorSummary : undefined,
        rawApiLog: log,
      };
    });

    const whRows: UnifiedActivityRow[] = webhookEvents.map((ev) => ({
      id: `wh-${ev.id}`,
      kind: 'webhook',
      timestamp: ev.timestamp,
      source: ev.source,
      eventType: ev.eventType,
      endpoint: `POST ${ev.endpointPath}`,
      status: ev.status,
      httpStatus: ev.httpStatus,
      latencyMs: null,
      summary: ev.errorMessage || `Target: ${ev.targetModule}`,
      errorMessage: ev.errorMessage,
      rawWebhookEvent: ev,
    }));

    return [...whRows, ...apiRows].sort((a, b) =>
      b.timestamp.localeCompare(a.timestamp)
    );
  }, [apiLogs, webhookEvents]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedRows.filter((row) => {
      if (sourceFilter !== 'all' && row.kind !== sourceFilter) return false;
      if (statusFilter === 'success' && row.status !== 'Success') return false;
      if (statusFilter === 'failed' && row.status !== 'Failed') return false;
      if (statusFilter === 'pending' && row.status !== 'Pending') return false;
      if (!q) return true;
      return (
        row.endpoint.toLowerCase().includes(q) ||
        row.source.toLowerCase().includes(q) ||
        row.eventType.toLowerCase().includes(q) ||
        row.summary.toLowerCase().includes(q)
      );
    });
  }, [combinedRows, sourceFilter, statusFilter, searchQuery]);

  const counts = useMemo(
    () => ({
      all: combinedRows.length,
      success: combinedRows.filter((r) => r.status === 'Success').length,
      failed: combinedRows.filter((r) => r.status === 'Failed').length,
      pending: combinedRows.filter((r) => r.status === 'Pending').length,
    }),
    [combinedRows]
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="px-4 py-3 rounded-[8px] border border-warning/30 bg-warning-container/60 text-on-warning-container flex items-start gap-2.5">
        <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="font-body text-[13px] leading-[19px]">
          <strong>Live REST API + Planned Webhook Logs:</strong> Entries from existing <code className="font-mono text-[12px]">/api/v1/*</code> endpoints are loaded from <code className="font-mono text-[12px]">/api/api-logs</code>. Incoming webhook logs and pending queue items will populate after webhook backend processing is implemented.
        </p>
      </div>

      {/* Filters bar */}
      <div className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1 sm:flex-none">
            <Search
              className="w-4 h-4 text-light-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search source, event, endpoint..."
              className="w-full sm:w-64 pl-9 pr-3 py-2 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-body text-[13px] text-light-on-surface focus:bg-light-surface focus:border-light-primary focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as ActivitySourceFilter)}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[13px] text-light-on-surface focus:border-light-primary focus:outline-none"
          >
            <option value="all">All Sources</option>
            <option value="api">REST API (Existing)</option>
            <option value="webhook">Webhooks (Backend Pending)</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ActivityFilterStatus)}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[13px] text-light-on-surface focus:border-light-primary focus:outline-none"
          >
            <option value="all">All Statuses ({counts.all})</option>
            <option value="success">Success ({counts.success})</option>
            <option value="failed">Failed ({counts.failed})</option>
            <option value="pending">Pending ({counts.pending})</option>
          </select>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[13px] font-semibold text-light-on-surface hover:bg-light-surface-container-low whitespace-nowrap"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Table */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md overflow-hidden">
        {loading && combinedRows.length === 0 ? (
          <div className="p-8 text-center font-body text-[13px] text-light-on-surface-variant">
            Loading integration logs...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={ScrollText}
              title={
                sourceFilter === 'webhook'
                  ? 'No incoming webhook requests (backend pending)'
                  : 'No matching integration requests'
              }
              description={
                sourceFilter === 'webhook'
                  ? 'Incoming webhook delivery logs will appear here once the webhook receiver backend is implemented.'
                  : 'Adjust filters or send a request to /api/v1/leads or /api/v1/contacts to inspect live entries here.'
              }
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
                    Event Type
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Processing Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Summary
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap text-right">
                    Inspect
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-body text-[13px] tabular-nums">
                {filtered.map((row) => {
                  const statusClass =
                    row.status === 'Success'
                      ? 'bg-success-container text-on-success-container'
                      : row.status === 'Failed'
                      ? 'bg-light-error-container text-light-on-error-container'
                      : 'bg-info-container text-on-info-container';
                  return (
                    <tr key={row.id} className="hover:bg-light-surface-container-low transition-colors">
                      <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface-variant whitespace-nowrap">
                        {formatISTDateTime(row.timestamp)}
                      </td>
                      <td className="px-4 py-3 text-light-on-surface whitespace-nowrap">
                        {row.source}
                      </td>
                      <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface whitespace-nowrap">
                        {row.eventType}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${statusClass}`}>
                          {row.status}
                          {row.httpStatus ? ` (${row.httpStatus})` : ''}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-light-on-surface-variant max-w-xs truncate">
                        {row.summary}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedRow(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Details</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Request inspector drawer */}
      <Modal
        open={Boolean(selectedRow)}
        onClose={() => setSelectedRow(null)}
        variant="drawer"
        title="Request Inspection"
        subtitle={selectedRow ? `${selectedRow.endpoint}` : undefined}
      >
        {selectedRow && (
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-2 gap-3 text-[13px]">
              <div>
                <dt className="font-body text-[11px] font-semibold text-light-on-surface-variant">
                  Timestamp (IST)
                </dt>
                <dd className="font-mono text-[12px] text-light-on-surface">
                  {formatISTDateTime(selectedRow.timestamp)}
                </dd>
              </div>
              <div>
                <dt className="font-body text-[11px] font-semibold text-light-on-surface-variant">
                  Status
                </dt>
                <dd className="font-semibold text-light-on-surface">
                  {selectedRow.status}
                  {selectedRow.httpStatus ? ` (HTTP ${selectedRow.httpStatus})` : ''}
                </dd>
              </div>
              <div>
                <dt className="font-body text-[11px] font-semibold text-light-on-surface-variant">
                  Source
                </dt>
                <dd className="text-light-on-surface">{selectedRow.source}</dd>
              </div>
              <div>
                <dt className="font-body text-[11px] font-semibold text-light-on-surface-variant">
                  Event Type
                </dt>
                <dd className="font-mono text-[12px] text-light-on-surface">
                  {selectedRow.eventType}
                </dd>
              </div>
              <div>
                <dt className="font-body text-[11px] font-semibold text-light-on-surface-variant">
                  Latency
                </dt>
                <dd className="font-mono text-[12px] text-light-on-surface">
                  {selectedRow.latencyMs !== null ? `${selectedRow.latencyMs} ms` : '—'}
                </dd>
              </div>
              <div>
                <dt className="font-body text-[11px] font-semibold text-light-on-surface-variant">
                  Actor / Channel
                </dt>
                <dd className="font-mono text-[12px] text-light-on-surface">
                  {selectedRow.rawApiLog?.actor || 'webhook'}
                </dd>
              </div>
            </dl>

            {selectedRow.errorMessage && (
              <div className="p-3 rounded-[8px] bg-light-error-container text-light-on-error-container flex flex-col gap-1">
                <span className="font-body text-[12px] font-semibold">Error Response</span>
                <span className="font-mono text-[12px] break-words">
                  {selectedRow.errorMessage}
                </span>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Recorded Metadata
              </span>
              <pre className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[11px] text-light-on-surface overflow-x-auto whitespace-pre">
                {JSON.stringify(
                  selectedRow.rawApiLog || selectedRow.rawWebhookEvent || {},
                  null,
                  2
                )}
              </pre>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
