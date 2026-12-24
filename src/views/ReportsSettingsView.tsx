import {
  BarChart3,
  Download,
  FileSpreadsheet,
  RotateCcw,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { downloadCSV, getISTDayKey } from '../lib/format';
import type {
  ReportRange,
  ReportResponse,
  ReportType,
  UserRecord,
} from '../types/crm';

interface ReportsSettingsViewProps {
  user: UserRecord;
  onResetDemo: () => void;
  refreshSignal: number;
}

export function ReportsSettingsView({
  onResetDemo,
  refreshSignal,
}: ReportsSettingsViewProps) {
  const [reportRange, setReportRange] = useState<ReportRange>('this-quarter');
  const [reportType, setReportType] = useState<ReportType>('revenue-by-owner');
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exportingFull, setExportingFull] = useState(false);
  const [resetNotice, setResetNotice] = useState(false);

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

  useEffect(() => {
    loadReport();
  }, [loadReport, refreshSignal]);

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

  function handleReset() {
    onResetDemo();
    setResetNotice(true);
    setTimeout(() => setResetNotice(false), 3000);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2.5">
            <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
              Reports
            </h1>
            <span className="px-2 py-0.5 rounded-[6px] border border-amber-300 bg-amber-50 text-amber-900 font-body text-[11px] font-semibold">
              Demo data
            </span>
          </div>
          <p className="font-body text-[14px] text-light-on-surface-variant">
            Export INR revenue analytics as CSV or multi-sheet Excel workbooks directly in your browser.
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
          {error}
        </div>
      )}

      {resetNotice && (
        <div role="status" className="px-4 py-2.5 rounded-[8px] bg-success-container text-on-success-container text-[13px]">
          Demo data restored to its initial sample records.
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
              Filter demo records by date range and export either this table (CSV) or the full multi-sheet CRM workbook (.xlsx).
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

      {/* Local Demo Data */}
      <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1 max-w-xl">
          <h2 className="font-headline text-[16px] font-semibold text-light-on-surface">
            Demo Data Storage
          </h2>
          <p className="font-body text-[13px] text-light-on-surface-variant">
            All leads, contacts, companies, deals, tasks, and activities in this static demo are stored locally in your browser&apos;s <span className="font-mono text-[12px]">localStorage</span>. Reset at any time to restore the original sample records.
          </p>
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-[14px] font-semibold hover:bg-light-surface-container-low transition-colors whitespace-nowrap"
        >
          <RotateCcw className="w-4 h-4" aria-hidden="true" />
          <span>Reset Demo Data</span>
        </button>
      </section>
    </div>
  );
}
