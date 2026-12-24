import {
  Check,
  Copy,
  Download,
  RefreshCw,
  ScrollText,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { Pagination, SortButton } from '../components/Pagination';
import { API_BASE_URL, apiRequest } from '../lib/api';
import { downloadCSV, formatISTDateTime } from '../lib/format';
import type { ApiLogEntry, UserRecord } from '../types/crm';

interface ApiLogsViewProps {
  user: UserRecord;
  refreshSignal: number;
}

interface ApiLogsConfig {
  endpoint: string;
  rateLimitPerMinute: number;
  maxBatchSize: number;
  envSecretConfigured: boolean;
  activeApiKeys: number;
}

type LogSortKey = 'timestamp' | 'status' | 'latencyMs';

export function ApiLogsView({ user, refreshSignal }: ApiLogsViewProps) {
  const [logs, setLogs] = useState<ApiLogEntry[]>([]);
  const [config, setConfig] = useState<ApiLogsConfig>({
    endpoint: '/api/v1/leads',
    rateLimitPerMinute: 60,
    maxBatchSize: 500,
    envSecretConfigured: false,
    activeApiKeys: 0,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCurl, setCopiedCurl] = useState(false);

  const [search, setSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState<'all' | 'v1-api' | 'internal'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | '2xx' | '4xx' | '429' | '5xx'>('all');
  const [sortKey, setSortKey] = useState<LogSortKey>('timestamp');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const apiOrigin =
    API_BASE_URL || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000');
  const sampleCurl = `curl -X POST "${apiOrigin}/api/v1/leads" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: $LEADS_API_KEY" \\
  -d '[
    {
      "externalId": "web-1001",
      "name": "Aarav Mehta",
      "phone": "+91 98200 12345",
      "email": "aarav@deccanlogistics.in",
      "company": "Deccan Logistics Pvt Ltd",
      "source": "Inbound Web",
      "value": 250000,
      "notes": "Requested fleet pricing demo."
    }
  ]'`;

  const load = useCallback(async (isRefresh = false) => {
    if (user.role !== 'Admin') {
      setLoading(false);
      return;
    }
    try {
      if (isRefresh) setRefreshing(true);
      setError(null);
      const res = await apiRequest<{ items: ApiLogEntry[]; config?: ApiLogsConfig }>(
        '/api/api-logs'
      );
      setLogs(res.items || []);
      if (res.config) setConfig(res.config);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load API logs.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user.role]);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const stats = useMemo(() => {
    const v1Logs = logs.filter((l) => l.channel === 'v1-api' || l.endpoint.startsWith('/api/v1/'));
    const rateLimited = logs.filter((l) => l.status === 429).length;
    const errors = logs.filter((l) => l.status >= 400).length;
    const createdTotal = v1Logs.reduce((acc, l) => acc + (l.createdCount || 0), 0);
    const updatedTotal = v1Logs.reduce((acc, l) => acc + (l.updatedCount || 0), 0);
    const rejectedTotal = v1Logs.reduce((acc, l) => acc + (l.rejectedCount || 0), 0);
    return {
      total: logs.length,
      v1Calls: v1Logs.length,
      rateLimited,
      errors,
      createdTotal,
      updatedTotal,
      rejectedTotal,
    };
  }, [logs]);

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = logs.filter((l) => {
      const ch = l.channel || (l.endpoint.startsWith('/api/v1/') ? 'v1-api' : 'internal');
      const matchChannel = channelFilter === 'all' || ch === channelFilter;
      const matchStatus =
        statusFilter === 'all' ||
        (statusFilter === '2xx' && l.status >= 200 && l.status < 300) ||
        (statusFilter === '429' && l.status === 429) ||
        (statusFilter === '4xx' && l.status >= 400 && l.status < 500) ||
        (statusFilter === '5xx' && l.status >= 500);
      const matchQ =
        !q ||
        l.endpoint.toLowerCase().includes(q) ||
        l.actor.toLowerCase().includes(q) ||
        l.method.toLowerCase().includes(q) ||
        (l.errorSummary || '').toLowerCase().includes(q);
      return matchChannel && matchStatus && matchQ;
    });

    return list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'status') cmp = a.status - b.status;
      else if (sortKey === 'latencyMs') cmp = a.latencyMs - b.latencyMs;
      else cmp = a.timestamp.localeCompare(b.timestamp);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [logs, search, channelFilter, statusFilter, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAndSorted.slice(start, start + pageSize);
  }, [filteredAndSorted, safePage, pageSize]);

  function handleSort(key: LogSortKey) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
    setPage(1);
  }

  async function handleCopyCurl() {
    try {
      await navigator.clipboard.writeText(sampleCurl);
      setCopiedCurl(true);
      setTimeout(() => setCopiedCurl(false), 1800);
    } catch {
      // Clipboard may be blocked in restricted iframes
    }
  }

  function handleExport() {
    downloadCSV(
      'meridian-api-logs.csv',
      [
        'Timestamp (IST)',
        'Channel',
        'Method',
        'Endpoint',
        'Status',
        'Latency (ms)',
        'Created',
        'Updated',
        'Rejected',
        'Actor',
        'Error / Notes',
      ],
      filteredAndSorted.map((l) => [
        formatISTDateTime(l.timestamp),
        l.channel || (l.endpoint.startsWith('/api/v1/') ? 'v1-api' : 'internal'),
        l.method,
        l.endpoint,
        String(l.status),
        String(l.latencyMs),
        l.createdCount !== undefined ? String(l.createdCount) : '',
        l.updatedCount !== undefined ? String(l.updatedCount) : '',
        l.rejectedCount !== undefined ? String(l.rejectedCount) : '',
        l.actor,
        l.errorSummary || '',
      ])
    );
  }

  if (user.role !== 'Admin') {
    return (
      <div className="bg-light-surface border border-light-outline-variant rounded-md p-8 text-center flex flex-col items-center gap-2">
        <ShieldCheck className="w-8 h-8 text-light-on-surface-variant" />
        <h1 className="font-headline text-[18px] font-semibold text-light-on-surface">
          Admin access required
        </h1>
        <p className="font-body text-[14px] text-light-on-surface-variant">
          Only Admins can view API logs and ingestion endpoint details.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
            API Logs
          </h1>
          <p className="font-body text-[14px] text-light-on-surface-variant">
            Monitor external <span className="font-mono text-[13px]">POST /api/v1/leads</span> ingestion calls, rate limits, and server API traffic in IST.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={filteredAndSorted.length === 0}
            onClick={handleExport}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => load(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
          {error}
        </div>
      )}

      {/* KPI Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col gap-1">
          <span className="font-body text-[12px] font-semibold text-light-on-surface-variant">
            Total Logged Calls
          </span>
          <span className="font-headline text-[24px] font-semibold text-light-on-surface tabular-nums">
            {stats.total.toLocaleString('en-IN')}
          </span>
          <span className="font-body text-[12px] text-light-on-surface-variant">
            Persisted (latest 500)
          </span>
        </div>

        <div className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col gap-1">
          <span className="font-body text-[12px] font-semibold text-light-on-surface-variant">
            Lead API Calls (v1)
          </span>
          <span className="font-headline text-[24px] font-semibold text-light-primary tabular-nums">
            {stats.v1Calls.toLocaleString('en-IN')}
          </span>
          <span className="font-body text-[12px] text-light-on-surface-variant tabular-nums">
            {stats.createdTotal} created · {stats.updatedTotal} updated · {stats.rejectedTotal} rejected
          </span>
        </div>

        <div className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col gap-1">
          <span className="font-body text-[12px] font-semibold text-light-on-surface-variant">
            Rate-Limited (429)
          </span>
          <span className="font-headline text-[24px] font-semibold text-light-on-surface tabular-nums">
            {stats.rateLimited.toLocaleString('en-IN')}
          </span>
          <span className="font-body text-[12px] text-light-on-surface-variant">
            Limit: {config.rateLimitPerMinute} req / min
          </span>
        </div>

        <div className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col gap-1">
          <span className="font-body text-[12px] font-semibold text-light-on-surface-variant">
            Errors (4xx / 5xx)
          </span>
          <span
            className={`font-headline text-[24px] font-semibold tabular-nums ${
              stats.errors > 0 ? 'text-light-error' : 'text-light-on-surface'
            }`}
          >
            {stats.errors.toLocaleString('en-IN')}
          </span>
          <span className="font-body text-[12px] text-light-on-surface-variant">
            Auth, validation &amp; rate-limit rejections
          </span>
        </div>
      </div>

      {/* Ingestion Endpoint Reference & Sample cURL */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="font-headline text-[16px] font-semibold text-light-on-surface">
              Lead Ingestion Endpoint
            </h2>
            <p className="font-body text-[13px] text-light-on-surface-variant">
              Send a single JSON object or an array of up to {config.maxBatchSize} leads. Matches existing leads by{' '}
              <span className="font-mono text-[12px]">externalId</span>, then{' '}
              <span className="font-mono text-[12px]">email</span>, then{' '}
              <span className="font-mono text-[12px]">phone</span>. New leads are assigned to an Admin.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyCurl}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low shrink-0"
          >
            {copiedCurl ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedCurl ? 'Copied cURL' : 'Copy cURL'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[12px]">
          <div className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant">
            <span className="text-light-on-surface-variant block">Endpoint</span>
            <span className="font-mono font-semibold text-light-on-surface">POST {config.endpoint}</span>
          </div>
          <div className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant">
            <span className="text-light-on-surface-variant block">Auth Header</span>
            <span className="font-mono font-semibold text-light-on-surface">x-api-key</span>
            <span className="text-light-on-surface-variant block mt-0.5">
              Uses <span className="font-mono">LEADS_API_KEY</span> ({config.envSecretConfigured ? 'set' : 'not set'}) or active Read/Write API key ({config.activeApiKeys})
            </span>
          </div>
          <div className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant">
            <span className="text-light-on-surface-variant block">Limits</span>
            <span className="font-mono font-semibold text-light-on-surface">
              {config.rateLimitPerMinute}/min · max {config.maxBatchSize} leads
            </span>
          </div>
        </div>

        <pre className="p-4 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[12px] text-light-on-surface overflow-x-auto leading-relaxed">
          <code>{sampleCurl}</code>
        </pre>
      </section>

      {/* Filters Toolbar */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative flex items-center w-full sm:w-72">
            <span className="sr-only">Search API logs</span>
            <Search className="w-4 h-4 text-light-on-surface-variant absolute left-3 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search endpoint, actor, error..."
              className="w-full pl-9 pr-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <select
            aria-label="Filter by channel"
            value={channelFilter}
            onChange={(e) => {
              setChannelFilter(e.target.value as 'all' | 'v1-api' | 'internal');
              setPage(1);
            }}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
          >
            <option value="all">Channel: All</option>
            <option value="v1-api">Lead Ingestion (v1)</option>
            <option value="internal">App API</option>
          </select>

          <select
            aria-label="Filter by HTTP status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'all' | '2xx' | '4xx' | '429' | '5xx');
              setPage(1);
            }}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
          >
            <option value="all">Status: All</option>
            <option value="2xx">2xx Success</option>
            <option value="4xx">4xx Client Errors</option>
            <option value="429">429 Rate Limited</option>
            <option value="5xx">5xx Server Errors</option>
          </select>
        </div>

        <span className="font-body text-[12px] text-light-on-surface-variant tabular-nums">
          {filteredAndSorted.length} of {logs.length} logs
        </span>
      </section>

      {/* Logs Table */}
      {loading ? (
        <div className="h-64 bg-light-surface border border-light-outline-variant rounded-md animate-pulse" />
      ) : logs.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title="No API requests logged yet"
          description="Send a request to POST /api/v1/leads or use the app to see live request logs here."
        />
      ) : filteredAndSorted.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching API logs"
          description="Try clearing your search or changing the channel or status filters."
          actionLabel="Clear Filters"
          onAction={() => {
            setSearch('');
            setChannelFilter('all');
            setStatusFilter('all');
            setPage(1);
          }}
        />
      ) : (
        <div className="w-full bg-light-surface border border-light-outline-variant rounded-md overflow-hidden">
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    <SortButton
                      label="Timestamp (IST)"
                      active={sortKey === 'timestamp'}
                      direction={sortDir}
                      onClick={() => handleSort('timestamp')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Method &amp; Endpoint
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <SortButton
                      label="Status"
                      active={sortKey === 'status'}
                      direction={sortDir}
                      onClick={() => handleSort('status')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <SortButton
                      label="Latency"
                      active={sortKey === 'latencyMs'}
                      direction={sortDir}
                      onClick={() => handleSort('latencyMs')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Counts (C / U / R)
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Actor
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Notes / Errors
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant text-[12px]">
                {paginated.map((log) => {
                  const hasCounts =
                    log.createdCount !== undefined ||
                    log.updatedCount !== undefined ||
                    log.rejectedCount !== undefined;
                  return (
                    <tr key={log.id} className="hover:bg-light-surface-container-low transition-colors">
                      <td className="px-4 py-3 font-mono text-light-on-surface-variant tabular-nums whitespace-nowrap">
                        {formatISTDateTime(log.timestamp)}
                      </td>
                      <td className="px-4 py-3 font-mono text-light-on-surface whitespace-nowrap">
                        <span className="font-semibold">{log.method}</span> {log.endpoint}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-[6px] font-mono text-[12px] font-semibold tabular-nums ${
                            log.status === 429
                              ? 'bg-warning-container text-on-warning-container'
                              : log.status >= 400
                              ? 'bg-light-error-container text-light-on-error-container'
                              : 'bg-success-container text-on-success-container'
                          }`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-light-on-surface-variant tabular-nums whitespace-nowrap">
                        {log.latencyMs} ms
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums whitespace-nowrap">
                        {hasCounts ? (
                          <span className="text-light-on-surface">
                            <span className="text-success font-semibold">+{log.createdCount || 0}</span>
                            {' / '}
                            <span className="text-light-primary font-semibold">~{log.updatedCount || 0}</span>
                            {' / '}
                            <span
                              className={
                                (log.rejectedCount || 0) > 0
                                  ? 'text-light-error font-semibold'
                                  : 'text-light-on-surface-variant'
                              }
                            >
                              !{log.rejectedCount || 0}
                            </span>
                          </span>
                        ) : (
                          <span className="text-light-on-surface-variant">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-body text-light-on-surface-variant whitespace-nowrap max-w-[200px] truncate">
                        {log.actor}
                      </td>
                      <td className="px-4 py-3 font-body text-light-on-surface-variant max-w-[280px] truncate" title={log.errorSummary || ''}>
                        {log.errorSummary || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            page={safePage}
            pageSize={pageSize}
            totalItems={filteredAndSorted.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}
    </div>
  );
}
