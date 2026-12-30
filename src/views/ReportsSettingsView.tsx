import {
  ArrowRight,
  BarChart3,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  RefreshCw,
  Webhook,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { downloadCSV, formatISTDateTime, getISTDayKey } from '../lib/format';
import type {
  ReportRange,
  ReportResponse,
  ReportType,
  RouteView,
  UserRecord,
} from '../types/crm';

interface ReportsSettingsViewProps {
  user: UserRecord;
  refreshSignal: number;
  onNavigate?: (view: RouteView) => void;
}

interface ApiKeySettingsResponse {
  apiKey: string;
  maskedKey: string;
  source: 'env' | 'blob';
  updatedAt: string | null;
  canRegenerate: boolean;
  sessionSecretSource: 'env' | 'blob';
}

export function ReportsSettingsView({
  user,
  refreshSignal,
  onNavigate,
}: ReportsSettingsViewProps) {
  const isAdmin = user.role === 'Admin';

  const [reportRange, setReportRange] = useState<ReportRange>('this-quarter');
  const [reportType, setReportType] = useState<ReportType>('revenue-by-owner');
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exportingFull, setExportingFull] = useState(false);

  // Admin-only API key state (strictly in memory, never stored in localStorage)
  const [keySettings, setKeySettings] = useState<ApiKeySettingsResponse | null>(null);
  const [keyLoading, setKeyLoading] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [keyNotice, setKeyNotice] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmRegenOpen, setConfirmRegenOpen] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const loadReport = useCallback(async () => {
    try {
      setError(null);
      const res = await apiRequest<ReportResponse>(
        `/api/reports?type=${encodeURIComponent(reportType)}&range=${encodeURIComponent(reportRange)}`
      );
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load report.');
    }
  }, [reportType, reportRange]);

  const loadApiKeySettings = useCallback(async () => {
    if (!isAdmin) return;
    setKeyLoading(true);
    setKeyError(null);
    try {
      const res = await apiRequest<ApiKeySettingsResponse>('/api/settings/api-key');
      setKeySettings(res);
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : 'Unable to load API key settings.');
    } finally {
      setKeyLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    loadReport();
  }, [loadReport, refreshSignal]);

  useEffect(() => {
    loadApiKeySettings();
  }, [loadApiKeySettings, refreshSignal]);

  function handleExportReport() {
    if (!report) return;
    downloadCSV(
      `meridian-${reportType}-${reportRange}.csv`,
      report.headers,
      report.rows.map((r) => r.cells)
    );
  }

  async function handleExportFullWorkbook() {
    setExportingFull(true);
    setError(null);
    try {
      await downloadAuthenticatedFile(
        `/api/export/full-report.xlsx?range=${reportRange}`,
        `meridian-crm-report-${reportRange}-${getISTDayKey(new Date())}.xlsx`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export full CRM report.');
    } finally {
      setExportingFull(false);
    }
  }

  async function handleCopyKey() {
    if (!keySettings?.apiKey) return;
    try {
      await navigator.clipboard.writeText(keySettings.apiKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setKeyError('Could not copy automatically. Click Show and copy the key manually.');
    }
  }

  async function handleRegenerateKey() {
    setRegenerating(true);
    setKeyError(null);
    setKeyNotice(null);
    try {
      const res = await apiRequest<Omit<ApiKeySettingsResponse, 'sessionSecretSource'>>(
        '/api/settings/api-key/regenerate',
        { method: 'POST' }
      );
      setKeySettings((prev) => ({
        ...res,
        sessionSecretSource: prev?.sessionSecretSource || 'blob',
      }));
      setShowKey(true);
      setConfirmRegenOpen(false);
      setKeyNotice('New API key generated. The previous key is no longer accepted.');
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : 'Failed to regenerate API key.');
      setConfirmRegenOpen(false);
    } finally {
      setRegenerating(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
          Reports &amp; Settings
        </h1>
        <p className="font-body text-[14px] text-light-on-surface-variant">
          Export INR revenue analytics as CSV or Excel workbooks and manage your server-side API key.
        </p>
      </div>

      {error && (
        <div role="alert" className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
          {error}
        </div>
      )}

      {/* Sales Reports */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-[20px] font-semibold text-light-on-surface flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-light-primary" aria-hidden="true" />
              <span>Sales Reports</span>
            </h2>
            <p className="font-body text-[12px] text-light-on-surface-variant">
              Filter live records by date range and export either this table (CSV) or the full multi-sheet CRM workbook (.xlsx).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">
              <span className="font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                Date range
              </span>
              <select
                value={reportRange}
                onChange={(e) => setReportRange(e.target.value as ReportRange)}
                className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                <option value="this-quarter">This Quarter</option>
                <option value="last-30">Last 30 Days</option>
                <option value="last-90">Last 90 Days</option>
                <option value="ytd">Year to Date</option>
                <option value="all">All Time</option>
              </select>
            </label>

            <label className="flex items-center gap-2">
              <span className="font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap">
                Report type
              </span>
              <select
                value={reportType}
                onChange={(e) => setReportType(e.target.value as ReportType)}
                className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                <option value="revenue-by-owner">Revenue by Owner</option>
                <option value="pipeline-velocity">Pipeline Stage Value</option>
                <option value="lead-source">Lead Source Attribution</option>
              </select>
            </label>

            <button
              type="button"
              onClick={handleExportReport}
              disabled={!report || report.rows.length === 0}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-surface text-light-on-surface border border-light-outline-variant font-body text-[14px] font-semibold hover:bg-light-surface-container-low disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>Export Table CSV</span>
            </button>

            <button
              type="button"
              onClick={handleExportFullWorkbook}
              disabled={exportingFull}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              <span>{exportingFull ? 'Generating…' : 'Full CRM Report (.xlsx)'}</span>
            </button>
          </div>
        </header>

        <div className="w-full overflow-x-auto border border-light-outline-variant rounded-[8px]">
          <table className="w-full text-left border-collapse">
            <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
              <tr>
                {(report?.headers || []).map((h) => (
                  <th
                    key={h}
                    scope="col"
                    className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant whitespace-nowrap"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant tabular-nums">
              {!report || report.rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={Math.max(1, report?.headers.length || 1)}
                    className="px-4 py-8 text-center font-body text-[13px] text-light-on-surface-variant"
                  >
                    No data recorded for the selected range.
                  </td>
                </tr>
              ) : (
                report.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-light-surface-container-low transition-colors">
                    {row.cells.map((cell, ci) => (
                      <td
                        key={ci}
                        className={`px-4 py-3 font-body text-[14px] whitespace-nowrap ${
                          ci === 0
                            ? 'font-semibold text-light-on-surface'
                            : ci === row.highlightIndex
                            ? 'font-semibold text-light-primary'
                            : 'text-light-on-surface'
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* API & Webhooks Settings shortcut */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-headline text-[18px] font-semibold text-light-on-surface flex items-center gap-2">
              <Webhook className="w-5 h-5 text-light-primary" aria-hidden="true" />
              <span>API &amp; Webhooks</span>
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-warning-container text-on-warning-container font-body text-[11px] font-semibold">
              Webhook Backend Pending
            </span>
          </div>
          <p className="font-body text-[13px] text-light-on-surface-variant">
            Configure incoming webhook field mappings, review API documentation for leads, contacts, and enquiries, prepare scoped API credentials, and monitor integration activity.
          </p>
        </div>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('api-webhooks')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap"
          >
            <span>Open API &amp; Webhooks</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </section>

      {/* Admin-only API Key section */}
      {isAdmin && (
        <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-headline text-[18px] font-semibold text-light-on-surface flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-light-primary" aria-hidden="true" />
                <span>API Key</span>
              </h2>
              <p className="font-body text-[12px] text-light-on-surface-variant">
                Use this key in the <code className="font-mono text-[12px]">x-api-key</code> header for{' '}
                <code className="font-mono text-[12px]">POST /api/v1/leads</code> and{' '}
                <code className="font-mono text-[12px]">POST /api/v1/contacts</code>.
              </p>
            </div>
            {keySettings && (
              <span
                className={`px-2.5 py-1 rounded-[6px] border font-body text-[12px] font-semibold whitespace-nowrap ${
                  keySettings.source === 'env'
                    ? 'border-light-primary/30 bg-light-secondary-container text-light-on-secondary-container'
                    : 'border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant'
                }`}
              >
                {keySettings.source === 'env'
                  ? 'Environment variable override'
                  : 'Auto-generated (stored privately)'}
              </span>
            )}
          </header>

          {keyError && (
            <div role="alert" className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {keyError}
            </div>
          )}

          {keyNotice && (
            <div role="status" className="px-4 py-2.5 rounded-[8px] bg-success-container text-on-success-container text-[13px]">
              {keyNotice}
            </div>
          )}

          {keyLoading && !keySettings ? (
            <div className="h-12 rounded-[8px] bg-light-surface-container-low animate-pulse" />
          ) : keySettings ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex-1 min-w-[240px] px-3.5 py-2.5 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[13px] text-light-on-surface break-all select-all">
                  {showKey ? keySettings.apiKey : keySettings.maskedKey}
                </div>

                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[13px] font-semibold text-light-on-surface hover:bg-light-surface-container-low whitespace-nowrap"
                >
                  {showKey ? (
                    <>
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                      <span>Hide</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-4 h-4" aria-hidden="true" />
                      <span>Show</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleCopyKey}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[13px] font-semibold text-light-on-surface hover:bg-light-surface-container-low whitespace-nowrap"
                >
                  {copied ? (
                    <>
                      <Check className="w-4 h-4 text-success" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={!keySettings.canRegenerate || regenerating}
                  onClick={() => setConfirmRegenOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-[8px] border border-light-error/30 bg-light-surface font-body text-[13px] font-semibold text-light-error hover:bg-light-error-container/50 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <RefreshCw className={`w-4 h-4 ${regenerating ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>Regenerate</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-light-on-surface-variant font-body">
                <span>
                  {keySettings.source === 'env'
                    ? 'Controlled by the LEADS_API_KEY environment variable, which takes priority. Regenerate is disabled.'
                    : keySettings.updatedAt
                    ? `Last generated: ${formatISTDateTime(keySettings.updatedAt)}`
                    : 'Generated securely on the server and stored in a private Netlify Blob store.'}
                </span>
                <span>
                  Session secret:{' '}
                  <strong className="font-semibold text-light-on-surface">
                    {keySettings.sessionSecretSource === 'env'
                      ? 'Environment variable'
                      : 'Auto-generated (stored privately)'}
                  </strong>
                </span>
              </div>
            </div>
          ) : null}

          <ConfirmDialog
            open={confirmRegenOpen}
            title="Regenerate API key?"
            message="A new LEADS_API_KEY will be created immediately and the old key will be rejected on all future requests. Any external tools using the old key will need to be updated."
            confirmLabel={regenerating ? 'Regenerating…' : 'Regenerate Key'}
            busy={regenerating}
            onCancel={() => setConfirmRegenOpen(false)}
            onConfirm={handleRegenerateKey}
          />
        </section>
      )}
    </div>
  );
}
