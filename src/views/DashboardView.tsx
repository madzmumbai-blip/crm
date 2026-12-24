import {
  Briefcase,
  Calendar,
  CheckSquare,
  Download,
  IndianRupee,
  Kanban,
  Percent,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import {
  formatINR,
  formatINRCompact,
  formatISTTime,
  getISTDayKey,
  todayISTLabel,
} from '../lib/format';
import type {
  DashboardData,
  DashboardRange,
  RouteView,
  TaskRecord,
  UserRecord,
} from '../types/crm';

interface DashboardViewProps {
  user: UserRecord;
  onNavigate: (view: RouteView) => void;
  onDataChanged: () => void;
  refreshSignal: number;
}

const RANGE_OPTIONS: Array<{ value: DashboardRange; label: string }> = [
  { value: 'all', label: 'All Time' },
  { value: 'this-quarter', label: 'This Quarter' },
  { value: 'last-30', label: 'Last 30 Days' },
  { value: 'last-90', label: 'Last 90 Days' },
  { value: 'ytd', label: 'Year to Date' },
  { value: 'custom', label: 'Custom Range' },
];

const BAR_COLORS = [
  '#B7C4FF',
  '#B7C4FF',
  '#91A7FF',
  '#6B8BFF',
  '#436CF5',
  '#1D4ED8',
  '#0037B0',
];
const SOURCE_DOT_COLORS = [
  'bg-light-primary',
  'bg-light-primary-container',
  'bg-light-secondary',
  'bg-light-outline-variant',
];
const FUNNEL_STAGE_COLORS: Record<string, string> = {
  New: 'bg-light-primary',
  Qualified: 'bg-light-primary-container',
  Proposal: 'bg-light-secondary',
  Negotiation: 'bg-warning',
  Won: 'bg-success',
  Lost: 'bg-light-error',
};

export function DashboardView({
  user,
  onNavigate,
  onDataChanged,
  refreshSignal,
}: DashboardViewProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [rangeKey, setRangeKey] = useState<DashboardRange>('all');
  const [customFrom, setCustomFrom] = useState(() =>
    getISTDayKey(new Date(Date.now() - 29 * 86400000))
  );
  const [customTo, setCustomTo] = useState(() => getISTDayKey(new Date()));

  const buildRangeParams = useCallback(() => {
    const params = new URLSearchParams();
    params.set('range', rangeKey);
    if (rangeKey === 'custom') {
      if (customFrom) params.set('from', customFrom);
      if (customTo) params.set('to', customTo);
    }
    return params;
  }, [rangeKey, customFrom, customTo]);

  const load = useCallback(async () => {
    try {
      setError(null);
      const query = buildRangeParams().toString();
      const res = await apiRequest<DashboardData>(`/api/dashboard?${query}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load dashboard.');
    } finally {
      setLoading(false);
    }
  }, [buildRangeParams]);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  async function toggleTask(task: TaskRecord) {
    const nextStatus = task.status === 'completed' ? 'open' : 'completed';
    try {
      await apiRequest(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await load();
      onDataChanged();
    } catch {
      // Keep current state if rejected
    }
  }

  async function handleExportFullReport() {
    setExporting(true);
    setError(null);
    try {
      const query = buildRangeParams().toString();
      await downloadAuthenticatedFile(
        `/api/export/full-report.xlsx?${query}`,
        `meridian-crm-report-${rangeKey}.xlsx`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not export full report.');
    } finally {
      setExporting(false);
    }
  }

  const scopeLabel =
    user.role === 'Sales' ? 'Showing your owned records' : 'All workspace records';

  if (loading && !data) {
    return (
      <div className="flex flex-col gap-6">
        <div className="h-14 bg-light-surface-container-low rounded-md animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="h-24 bg-light-surface border border-light-outline-variant rounded-md animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-72 bg-light-surface border border-light-outline-variant rounded-md animate-pulse" />
          <div className="lg:col-span-5 h-72 bg-light-surface border border-light-outline-variant rounded-md animate-pulse" />
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="px-4 py-3 rounded-[8px] bg-light-error-container text-light-on-error-container font-body text-[14px]">
        {error || 'Dashboard data unavailable.'}
      </div>
    );
  }

  const { metrics, monthlyRevenue, funnel, leadsBySource, tasksDueToday, range } = data;
  const maxRev = Math.max(100000, ...monthlyRevenue.map((m) => m.value));
  const hasRevenue = monthlyRevenue.some((m) => m.value > 0);
  const openTodayCount = tasksDueToday.filter((t) => t.status === 'open').length;

  const kpis = [
    {
      label: 'Total Leads',
      value: String(metrics.totalLeads),
      sub: `${metrics.totalContacts} contacts · ${metrics.totalCompanies} companies`,
      icon: Users,
    },
    {
      label: 'Open Deals',
      value: String(metrics.openDeals),
      sub: `${metrics.lostDeals} lost in range`,
      icon: Briefcase,
    },
    {
      label: 'Pipeline Value',
      value: formatINR(metrics.pipelineValue),
      sub: 'Deals not Won or Lost',
      icon: TrendingUp,
    },
    {
      label: 'Won Revenue',
      value: formatINR(metrics.wonRevenue),
      sub: `${metrics.winRate}% closed win rate`,
      icon: IndianRupee,
    },
    {
      label: 'Conversion Rate',
      value: `${metrics.conversionRate}%`,
      sub: `${metrics.convertedLeads} of ${metrics.totalLeads} leads converted`,
      icon: Percent,
    },
  ];

  // Dynamic SVG bar layout supporting 1 to 12 months cleanly
  const chartLeft = 68;
  const chartRight = 620;
  const plotWidth = chartRight - chartLeft;
  const monthCount = Math.max(1, monthlyRevenue.length);
  const slotWidth = plotWidth / monthCount;
  const barWidth = Math.min(54, Math.max(18, slotWidth * 0.56));

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
            Sales Dashboard
          </h1>
          <p className="font-body text-[14px] leading-[20px] text-light-on-surface-variant">
            {scopeLabel} · {range.label} · {todayISTLabel()}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 px-3 py-1.5 rounded-[8px] bg-light-surface border border-light-outline-variant">
            <Calendar className="w-4 h-4 text-light-on-surface-variant shrink-0" aria-hidden="true" />
            <span className="sr-only">Dashboard date range</span>
            <select
              value={rangeKey}
              onChange={(e) => setRangeKey(e.target.value as DashboardRange)}
              className="bg-transparent font-body text-[14px] font-semibold text-light-on-surface focus:outline-none"
            >
              {RANGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {rangeKey === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 font-body text-[12px] text-light-on-surface-variant">
                <span>From</span>
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="px-2.5 py-1.5 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[13px] text-light-on-surface focus:border-light-primary focus:outline-none"
                />
              </label>
              <label className="flex items-center gap-1.5 font-body text-[12px] text-light-on-surface-variant">
                <span>To</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="px-2.5 py-1.5 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[13px] text-light-on-surface focus:border-light-primary focus:outline-none"
                />
              </label>
            </div>
          )}

          <button
            type="button"
            onClick={handleExportFullReport}
            disabled={exporting}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-surface text-light-on-surface border border-light-outline-variant font-body text-[14px] font-semibold hover:bg-light-surface-container-low disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{exporting ? 'Exporting…' : 'Export Report (.xlsx)'}</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('deals')}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap"
          >
            <Kanban className="w-4 h-4" aria-hidden="true" />
            <span>Open Pipeline</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container font-body text-[13px]"
        >
          {error}
        </div>
      )}

      {/* 5 KPI Summary Cards */}
      <section
        aria-label="Key performance metrics"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-stretch"
      >
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <article
              key={kpi.label}
              className="h-full bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-col justify-between gap-2.5"
            >
              <header className="flex items-center justify-between gap-2">
                <h2 className="font-body text-[12px] leading-[16px] font-semibold text-light-on-surface-variant">
                  {kpi.label}
                </h2>
                <Icon className="w-4 h-4 text-light-primary shrink-0" aria-hidden="true" />
              </header>
              <div className="flex flex-col gap-1">
                <p className="font-headline text-[20px] leading-[28px] font-semibold text-light-on-surface tabular-nums truncate">
                  {kpi.value}
                </p>
                <p className="font-body text-[12px] leading-[16px] text-light-on-surface-variant truncate">
                  {kpi.sub}
                </p>
              </div>
            </article>
          );
        })}
      </section>

      {/* Charts Row: Monthly Revenue + Sales Funnel */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <article className="lg:col-span-7 bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-headline text-[16px] leading-[24px] font-semibold text-light-on-surface">
                Monthly Revenue
              </h2>
              <p className="font-body text-[12px] leading-[16px] text-light-on-surface-variant">
                Closed-won deal value in INR ({range.label}, IST)
              </p>
            </div>
            <span className="font-mono text-[12px] text-light-on-surface-variant tabular-nums">
              {formatINR(metrics.wonRevenue)} won
            </span>
          </header>

          {!hasRevenue ? (
            <EmptyState
              compact
              icon={IndianRupee}
              title="No closed-won revenue in this period"
              description="Move a deal to Won on the pipeline board or widen the date range to see monthly INR revenue."
              actionLabel="Open Pipeline"
              onAction={() => onNavigate('deals')}
            />
          ) : (
            <div className="w-full pt-2 overflow-x-auto">
              <svg
                viewBox="0 0 640 220"
                className="w-full min-w-[380px] h-56"
                role="img"
                aria-label="Monthly won revenue bar chart in INR"
              >
                {[0, 0.25, 0.5, 0.75, 1].map((step) => {
                  const y = 24 + (1 - step) * 166;
                  const val = Math.round(maxRev * step);
                  return (
                    <g key={step}>
                      <line
                        x1="64"
                        y1={y}
                        x2="620"
                        y2={y}
                        stroke={step === 0 ? '#C4C5D7' : '#E2E1ED'}
                        strokeWidth="1"
                      />
                      <text
                        x="56"
                        y={y + 4}
                        textAnchor="end"
                        fill="#434655"
                        fontSize="11"
                        fontFamily="Instrument Sans, sans-serif"
                      >
                        {formatINRCompact(val)}
                      </text>
                    </g>
                  );
                })}
                {monthlyRevenue.map((m, idx) => {
                  const barHeight = maxRev > 0 ? Math.max(0, (m.value / maxRev) * 166) : 0;
                  const centerX = chartLeft + idx * slotWidth + slotWidth / 2;
                  const x = centerX - barWidth / 2;
                  const y = 190 - barHeight;
                  const isLast = idx === monthlyRevenue.length - 1;
                  const fill = isLast
                    ? '#0037B0'
                    : BAR_COLORS[Math.min(BAR_COLORS.length - 1, idx)] || '#436CF5';
                  return (
                    <g key={m.month}>
                      {barHeight > 0 && (
                        <rect
                          x={x}
                          y={y}
                          width={barWidth}
                          height={barHeight}
                          rx="4"
                          fill={fill}
                        />
                      )}
                      {m.value > 0 && (
                        <text
                          x={centerX}
                          y={Math.max(14, y - 6)}
                          textAnchor="middle"
                          fill={isLast ? '#0037B0' : '#434655'}
                          fontSize="11"
                          fontWeight="600"
                          fontFamily="Red Hat Text, sans-serif"
                        >
                          {formatINRCompact(m.value)}
                        </text>
                      )}
                      <text
                        x={centerX}
                        y="210"
                        textAnchor="middle"
                        fill="#434655"
                        fontSize="12"
                        fontFamily="Instrument Sans, sans-serif"
                      >
                        {m.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </article>

        <article className="lg:col-span-5 bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
          <header className="flex items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-headline text-[16px] leading-[24px] font-semibold text-light-on-surface">
                Sales Funnel
              </h2>
              <p className="font-body text-[12px] leading-[16px] text-light-on-surface-variant">
                Stage distribution across all deals in range
              </p>
            </div>
            <span className="font-body text-[12px] font-semibold text-light-primary tabular-nums">
              {metrics.conversionRate}% lead conversion
            </span>
          </header>

          <div className="flex flex-col gap-3 pt-1">
            {funnel.map((row) => (
              <div key={row.stage} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-body font-semibold text-light-on-surface">
                    {row.stage}
                  </span>
                  <span
                    className={`font-body tabular-nums ${
                      row.stage === 'Won'
                        ? 'text-success font-semibold'
                        : row.stage === 'Lost'
                        ? 'text-light-error font-semibold'
                        : 'text-light-on-surface-variant'
                    }`}
                  >
                    {row.count}
                  </span>
                </div>
                <div className="w-full h-3 rounded-full bg-light-surface-container">
                  <div
                    className={`h-3 rounded-full transition-all ${
                      FUNNEL_STAGE_COLORS[row.stage] || 'bg-light-primary'
                    }`}
                    style={{ width: `${row.count > 0 ? Math.max(6, row.percent) : 0}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </article>
      </section>

      {/* Bottom Row: Leads by Source + Tasks Due Today */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <article className="lg:col-span-5 bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
          <header className="flex flex-col gap-0.5">
            <h2 className="font-headline text-[16px] leading-[24px] font-semibold text-light-on-surface">
              Leads by Source
            </h2>
            <p className="font-body text-[12px] leading-[16px] text-light-on-surface-variant">
              Acquisition channels across {metrics.totalLeads} leads ({range.label})
            </p>
          </header>

          <div className="flex flex-col divide-y divide-light-outline-variant">
            {leadsBySource.map((item, idx) => (
              <div key={item.source} className="py-3 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      SOURCE_DOT_COLORS[idx] || 'bg-light-outline-variant'
                    }`}
                  />
                  <span className="font-body text-[14px] text-light-on-surface">
                    {item.source}
                  </span>
                </div>
                <div className="flex items-center gap-3 tabular-nums">
                  <span className="font-body text-[14px] font-semibold text-light-on-surface">
                    {item.count}
                  </span>
                  <span className="font-body text-[12px] text-light-on-surface-variant w-10 text-right">
                    {item.percent}%
                  </span>
                </div>
              </div>
            ))}
          </div>
        </article>

        <article className="lg:col-span-7 bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
          <header className="flex items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-headline text-[16px] leading-[24px] font-semibold text-light-on-surface">
                Tasks Due Today
              </h2>
              <p className="font-body text-[12px] leading-[16px] text-light-on-surface-variant">
                Follow-ups scheduled for {todayISTLabel()} · {metrics.openTasks} open total
              </p>
            </div>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-info-container text-on-info-container font-body text-[12px] font-semibold tabular-nums">
              {openTodayCount} due
            </span>
          </header>

          {tasksDueToday.length === 0 ? (
            <EmptyState
              compact
              icon={CheckSquare}
              title="No tasks due today"
              description="Schedule follow-up calls, emails, or renewals to keep deals moving."
              actionLabel="Manage Tasks"
              onAction={() => onNavigate('tasks')}
            />
          ) : (
            <div className="flex flex-col divide-y divide-light-outline-variant">
              {tasksDueToday.map((t) => (
                <label
                  key={t.id}
                  className="py-3 px-2 flex items-center justify-between gap-4 cursor-pointer hover:bg-light-surface-container-low rounded-[8px] transition-colors"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={t.status === 'completed'}
                      onChange={() => toggleTask(t)}
                      className="w-4 h-4 rounded-[4px] border-light-outline-variant text-light-primary focus:ring-light-primary"
                    />
                    <span className="flex flex-col gap-0.5 min-w-0">
                      <span
                        className={`font-body text-[14px] font-semibold truncate ${
                          t.status === 'completed'
                            ? 'line-through text-light-on-surface-variant'
                            : 'text-light-on-surface'
                        }`}
                      >
                        {t.title}
                      </span>
                      {t.relatedLabel && (
                        <span className="font-body text-[12px] text-light-on-surface-variant truncate">
                          {t.relatedLabel}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="font-mono text-[12px] text-light-on-surface-variant shrink-0 tabular-nums">
                    {formatISTTime(t.dueAt)}
                  </span>
                </label>
              ))}
            </div>
          )}
        </article>
      </section>
    </div>
  );
}
