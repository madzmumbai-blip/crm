import { Copy, RefreshCw, ScrollText } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { apiRequest } from '../lib/api';
import { formatISTDateTime } from '../lib/format';
import type { ApiLogEntry, UserRecord } from '../types/crm';

interface ApiLogsViewProps {
  user: UserRecord;
  refreshSignal: number;
}

export function ApiLogsView({ refreshSignal }: ApiLogsViewProps) {
  const [logs, setLogs] = useState<ApiLogEntry[]>([]);
  const [apiKeyConfigured, setApiKeyConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-site.netlify.app';
  const leadsCurl = `curl -X POST "${origin}/api/v1/leads" \\\n  -H "Content-Type: application/json" \\\n  -H "x-api-key: YOUR_LEADS_API_KEY" \\\n  -d '[{"full_name":"Priya Sharma","phone":"+91 98765 43210","email":"priya@example.com","organization":"Acme India","source":"Website"}]'`;
  const contactsCurl = `curl -X POST "${origin}/api/v1/contacts" \\\n  -H "Content-Type: application/json" \\\n  -H "x-api-key: YOUR_LEADS_API_KEY" \\\n  -d '{"first_name":"Rohan","last_name":"Mehta","mobile":"9876543211","email_address":"rohan@example.com","company_name":"Nova Corp"}'`;

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await apiRequest<{ items: ApiLogEntry[]; apiKeyConfigured: boolean }>('/api/api-logs');
      setLogs(res.items || []);
      setApiKeyConfigured(Boolean(res.apiKeyConfigured));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load API logs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  function handleCopy(text: string, id: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(id);
    setTimeout(() => setCopiedKey((cur) => (cur === id ? null : cur)), 1600);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
            API Logs &amp; Ingestion
          </h1>
          <p className="font-body text-[14px] text-light-on-surface-variant">
            Monitor incoming leads and contacts pushed with your <code className="font-mono text-[12px]">x-api-key</code> header.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {!apiKeyConfigured && (
        <div role="alert" className="px-4 py-3 rounded-[8px] bg-warning-container text-on-warning-container font-body text-[13px]">
          Open <strong>Reports &amp; Settings</strong> to view or copy your <code className="font-mono text-[12px]">LEADS_API_KEY</code>.
        </div>
      )}

      {error && (
        <div role="alert" className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container font-body text-[13px]">
          {error}
        </div>
      )}

      {/* Sample requests */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-headline text-[14px] font-semibold text-light-on-surface">
              POST /api/v1/leads
            </h2>
            <button
              type="button"
              onClick={() => handleCopy(leadsCurl, 'leads')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{copiedKey === 'leads' ? 'Copied' : 'Copy cURL'}</span>
            </button>
          </div>
          <pre className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[11px] text-light-on-surface overflow-x-auto whitespace-pre">
            {leadsCurl}
          </pre>
        </section>

        <section className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-headline text-[14px] font-semibold text-light-on-surface">
              POST /api/v1/contacts
            </h2>
            <button
              type="button"
              onClick={() => handleCopy(contactsCurl, 'contacts')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{copiedKey === 'contacts' ? 'Copied' : 'Copy cURL'}</span>
            </button>
          </div>
          <pre className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[11px] text-light-on-surface overflow-x-auto whitespace-pre">
            {contactsCurl}
          </pre>
        </section>
      </div>

      {/* Request logs table */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md overflow-hidden">
        {loading ? (
          <div className="p-8 text-center font-body text-[13px] text-light-on-surface-variant">
            Loading logs...
          </div>
        ) : logs.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={ScrollText}
              title="No API requests yet"
              description="Send a POST request to /api/v1/leads or /api/v1/contacts with your x-api-key header to see results here."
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
                    Endpoint
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Counts (C / U / R)
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Latency
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                    Note
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-mono text-[12px] tabular-nums">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-light-surface-container-low">
                    <td className="px-4 py-3 text-light-on-surface-variant whitespace-nowrap">
                      {formatISTDateTime(log.timestamp)}
                    </td>
                    <td className="px-4 py-3 text-light-on-surface whitespace-nowrap">
                      {log.method} {log.endpoint}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`font-semibold ${log.status >= 400 ? 'text-light-error' : 'text-success'}`}>
                        {log.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-light-on-surface whitespace-nowrap">
                      {log.createdCount ?? 0} / {log.updatedCount ?? 0} / {log.rejectedCount ?? 0}
                    </td>
                    <td className="px-4 py-3 text-light-on-surface-variant whitespace-nowrap">
                      {log.latencyMs} ms
                    </td>
                    <td className="px-4 py-3 font-body text-[12px] text-light-on-surface-variant max-w-xs truncate">
                      {log.errorSummary || (log.totalCount ? `${log.totalCount} received` : '—')}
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
