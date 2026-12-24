import { Copy, Download, FileSpreadsheet, KeyRound, ShieldAlert, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { RoleLabel, StatusBadge } from '../components/StatusBadge';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { downloadCSV, formatISTDateTime, getISTDayKey } from '../lib/format';
import {
  USER_ROLES,
  type ApiKeySummary,
  type ApiLogEntry,
  type ReportRange,
  type ReportResponse,
  type ReportType,
  type UserRecord,
  type UserRole,
} from '../types/crm';

interface ReportsSettingsViewProps {
  user: UserRecord;
  refreshSignal: number;
}

export function ReportsSettingsView({
  user,
  refreshSignal,
}: ReportsSettingsViewProps) {
  const isAdmin = user.role === 'Admin';
  const canView = user.role === 'Admin' || user.role === 'Manager';

  const [reportRange, setReportRange] = useState<ReportRange>('this-quarter');
  const [reportType, setReportType] = useState<ReportType>('revenue-by-owner');
  const [report, setReport] = useState<ReportResponse | null>(null);

  const [team, setTeam] = useState<UserRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeySummary[]>([]);
  const [apiLogs, setApiLogs] = useState<ApiLogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [exportingFull, setExportingFull] = useState(false);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteTitle, setInviteTitle] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('Sales');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [keyScope, setKeyScope] = useState<'Read/Write' | 'Read Only'>('Read/Write');
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    if (!canView) return;
    try {
      const res = await apiRequest<ReportResponse>(
        `/api/reports?type=${encodeURIComponent(reportType)}&range=${encodeURIComponent(reportRange)}`
      );
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load report.');
    }
  }, [canView, reportType, reportRange]);

  const loadSettings = useCallback(async () => {
    if (!canView) return;
    try {
      const usersRes = await apiRequest<{ items: UserRecord[] }>('/api/users');
      setTeam(usersRes.items || []);

      if (isAdmin) {
        const [keysRes, logsRes] = await Promise.all([
          apiRequest<{ items: ApiKeySummary[] }>('/api/api-keys'),
          apiRequest<{ items: ApiLogEntry[] }>('/api/api-logs'),
        ]);
        setApiKeys(keysRes.items || []);
        setApiLogs(logsRes.items || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load settings.');
    }
  }, [canView, isAdmin]);

  useEffect(() => {
    loadReport();
  }, [loadReport, refreshSignal]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings, refreshSignal]);

  if (!canView) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title="Manager or Admin access required"
        description="Sales accounts can view and manage only their owned records on Dashboard, Leads, Deals, Contacts, Companies, and Tasks."
      />
    );
  }

  async function handleInvite(e: FormEvent) {
    e.preventDefault();
    setInviteError(null);
    setInviting(true);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          email: inviteEmail.trim(),
          name: inviteName.trim(),
          title: inviteTitle.trim() || undefined,
          role: inviteRole,
        }),
      });
      setInviteOpen(false);
      setInviteEmail('');
      setInviteName('');
      setInviteTitle('');
      setInviteRole('Sales');
      await loadSettings();
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Could not approve user.');
    } finally {
      setInviting(false);
    }
  }

  async function handleRoleChange(targetId: string, role: UserRole) {
    try {
      await apiRequest(`/api/users/${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      await loadSettings();
      await loadReport();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update role.');
    }
  }

  async function handleToggleApproved(target: UserRecord) {
    try {
      await apiRequest(`/api/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ approved: !target.approved }),
      });
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update approval.');
    }
  }

  async function handleGenerateKey(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ item: ApiKeySummary; secretOnce: string }>(
        '/api/api-keys',
        {
          method: 'POST',
          body: JSON.stringify({ name: keyName.trim(), scope: keyScope }),
        }
      );
      setCreatedSecret(res.secretOnce);
      setKeyName('');
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate key.');
    }
  }

  async function handleRevokeKey(id: string) {
    try {
      await apiRequest(`/api/api-keys/${id}/revoke`, { method: 'PATCH' });
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revoke key.');
    }
  }

  function handleCopyText(text: string, id: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
  }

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

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
          Reports &amp; Settings
        </h1>
        <p className="font-body text-[14px] text-light-on-surface-variant">
          Export INR revenue analytics, manage approved team roles, and monitor API access.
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
            <h2 className="font-headline text-[20px] font-semibold text-light-on-surface">
              Sales Reports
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

      {/* Users & Roles + API Keys */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section
          className={`${
            isAdmin ? 'lg:col-span-7' : 'lg:col-span-12'
          } bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4`}
        >
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-headline text-[16px] font-semibold text-light-on-surface">
                Approved Team Members &amp; Roles
              </h2>
              <p className="font-body text-[12px] text-light-on-surface-variant">
                {isAdmin
                  ? 'Approve emails and enforce Admin, Manager, or Sales access.'
                  : 'Read-only directory. Only Admins can approve emails or modify roles.'}
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setInviteError(null);
                  setInviteOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-light-outline-variant font-body text-[13px] font-semibold text-light-on-surface hover:bg-light-surface-container-low transition-colors whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                <span>Approve Email</span>
              </button>
            )}
          </header>

          <div className="w-full overflow-x-auto border border-light-outline-variant rounded-[8px]">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    User
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Role
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Access
                  </th>
                  {isAdmin && (
                    <th scope="col" className="px-4 py-2.5 text-right font-body text-[12px] font-semibold text-light-on-surface-variant">
                      Action
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {team.map((member) => (
                  <tr key={member.id}>
                    <td className="px-4 py-3">
                      <span className="font-body text-[14px] font-semibold text-light-on-surface block">
                        {member.name}
                      </span>
                      <span className="font-body text-[12px] text-light-on-surface-variant block">
                        {member.email}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {isAdmin ? (
                        <select
                          aria-label={`Role for ${member.email}`}
                          value={member.role}
                          onChange={(e) =>
                            handleRoleChange(member.id, e.target.value as UserRole)
                          }
                          className="px-2 py-1 rounded-[6px] border border-light-outline-variant bg-light-surface font-body text-[13px] focus:border-light-primary focus:outline-none"
                        >
                          {USER_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <RoleLabel role={member.role} />
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusBadge
                        status={
                          !member.approved
                            ? 'Revoked'
                            : member.activated
                            ? 'Active'
                            : 'Pending'
                        }
                      />
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleApproved(member)}
                          className={`px-2.5 py-1 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold transition-colors ${
                            member.approved
                              ? 'text-light-error hover:bg-light-error-container/50'
                              : 'text-success hover:bg-success-container/50'
                          }`}
                        >
                          {member.approved ? 'Revoke' : 'Approve'}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {isAdmin && (
          <section className="lg:col-span-5 bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
            <header className="flex items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <h2 className="font-headline text-[16px] font-semibold text-light-on-surface">
                  API Keys
                </h2>
                <p className="font-body text-[12px] text-light-on-surface-variant">
                  Admin-managed keys for external integrations
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCreatedSecret(null);
                  setKeyModalOpen(true);
                }}
                className="px-3 py-1.5 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[13px] font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap"
              >
                Generate Key
              </button>
            </header>

            {apiKeys.length === 0 ? (
              <EmptyState
                compact
                icon={KeyRound}
                title="No API keys yet"
                description="Generate a scoped key when connecting BI exports or external webhooks."
              />
            ) : (
              <div className="flex flex-col divide-y divide-light-outline-variant border border-light-outline-variant rounded-[8px]">
                {apiKeys.map((k) => (
                  <div key={k.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="font-body text-[14px] font-semibold text-light-on-surface truncate">
                        {k.name}
                      </span>
                      <span className="font-mono text-[12px] text-light-on-surface-variant truncate">
                        {k.maskedKey}
                      </span>
                      <span className="font-body text-[12px] text-light-on-surface-variant">
                        {k.revoked ? 'Revoked · Disabled' : `${k.scope} · Active`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopyText(k.maskedKey, k.id)}
                        className="px-2.5 py-1 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
                      >
                        {copiedId === k.id ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        disabled={k.revoked}
                        onClick={() => handleRevokeKey(k.id)}
                        className="px-2.5 py-1 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-error hover:bg-light-error-container/50 disabled:opacity-50"
                      >
                        {k.revoked ? 'Revoked' : 'Revoke'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Live API Log (Admin only) */}
      {isAdmin && (
        <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-headline text-[16px] font-semibold text-light-on-surface">
                API Request Log
              </h2>
              <p className="font-body text-[12px] text-light-on-surface-variant">
                Recent server API activity (timestamps in IST)
              </p>
            </div>
            <span className="font-mono text-[12px] text-light-on-surface-variant tabular-nums">
              {apiLogs.length} recent calls
            </span>
          </header>

          <div className="w-full overflow-x-auto border border-light-outline-variant rounded-[8px]">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Timestamp (IST)
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Endpoint
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Latency
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Actor
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-mono text-[12px] tabular-nums">
                {apiLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center font-body text-[13px] text-light-on-surface-variant">
                      No API calls logged yet.
                    </td>
                  </tr>
                ) : (
                  apiLogs.slice(0, 15).map((log) => (
                    <tr key={log.id}>
                      <td className="px-4 py-2.5 text-light-on-surface-variant whitespace-nowrap">
                        {formatISTDateTime(log.timestamp)}
                      </td>
                      <td className="px-4 py-2.5 text-light-on-surface whitespace-nowrap">
                        {log.method} {log.endpoint}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span
                          className={`font-body text-[12px] font-semibold ${
                            log.status >= 400
                              ? 'text-light-error'
                              : 'text-success'
                          }`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-light-on-surface-variant whitespace-nowrap">
                        {log.latencyMs} ms
                      </td>
                      <td className="px-4 py-2.5 font-body text-[12px] text-light-on-surface-variant whitespace-nowrap">
                        {log.actor}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Approve Email Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Approve Team Email"
        subtitle="Approved users can activate their account and sign in."
      >
        <form onSubmit={handleInvite} className="flex flex-col gap-3.5">
          {inviteError && (
            <div className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {inviteError}
            </div>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Full name
            </span>
            <input
              type="text"
              required
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              placeholder="e.g. Meera Iyer"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Email address
            </span>
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="meera@company.in"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Role
              </span>
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as UserRole)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:outline-none"
              >
                {USER_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Title
              </span>
              <input
                type="text"
                value={inviteTitle}
                onChange={(e) => setInviteTitle(e.target.value)}
                placeholder="Account Executive"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:outline-none"
              />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              className="px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={inviting}
              className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-60"
            >
              {inviting ? 'Saving...' : 'Approve User'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Generate API Key Modal */}
      <Modal
        open={keyModalOpen}
        onClose={() => {
          setKeyModalOpen(false);
          setCreatedSecret(null);
        }}
        title="Generate API Key"
        subtitle="Keys are hashed on the server. Copy the secret immediately after creation."
      >
        {createdSecret ? (
          <div className="flex flex-col gap-4">
            <div className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2">
              <code className="font-mono text-[12px] text-light-on-surface break-all">
                {createdSecret}
              </code>
              <button
                type="button"
                onClick={() => handleCopyText(createdSecret, 'new-secret')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-light-outline-variant bg-light-surface text-[12px] font-semibold shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedId === 'new-secret' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setKeyModalOpen(false);
                  setCreatedSecret(null);
                }}
                className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleGenerateKey} className="flex flex-col gap-3.5">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Key name
              </span>
              <input
                type="text"
                required
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="e.g. BI Warehouse Export"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Permission scope
              </span>
              <select
                value={keyScope}
                onChange={(e) =>
                  setKeyScope(e.target.value as 'Read/Write' | 'Read Only')
                }
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:outline-none"
              >
                <option value="Read/Write">Read/Write</option>
                <option value="Read Only">Read Only</option>
              </select>
            </label>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setKeyModalOpen(false)}
                className="px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container"
              >
                Create Key
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
