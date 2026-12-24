import type { DealStage, LeadStatus, UserRole } from '../types/crm';

export function StatusText({ status }: { status: LeadStatus | DealStage | string }) {
  const colorMap: Record<string, string> = {
    Qualified: 'text-success',
    Won: 'text-success',
    Active: 'text-success',
    New: 'text-info',
    Proposal: 'text-info',
    Contacted: 'text-warning',
    Negotiation: 'text-warning',
    Unqualified: 'text-light-error',
    Lost: 'text-light-error',
    Revoked: 'text-light-error',
  };
  const cls = colorMap[status] || 'text-light-on-surface-variant';
  return (
    <span className={`font-body text-[12px] leading-[16px] font-semibold ${cls}`}>
      {status}
    </span>
  );
}

export function StatusBadge({ status }: { status: LeadStatus | DealStage | string }) {
  const styleMap: Record<string, string> = {
    Qualified: 'bg-success-container text-on-success-container',
    Won: 'bg-success-container text-on-success-container',
    Active: 'bg-success-container text-on-success-container',
    Approved: 'bg-success-container text-on-success-container',
    New: 'bg-info-container text-on-info-container',
    Proposal: 'bg-info-container text-on-info-container',
    Pending: 'bg-info-container text-on-info-container',
    Contacted: 'bg-warning-container text-on-warning-container',
    Negotiation: 'bg-warning-container text-on-warning-container',
    Unqualified: 'bg-light-error-container text-light-on-error-container',
    Lost: 'bg-light-error-container text-light-on-error-container',
    Revoked: 'bg-light-error-container text-light-on-error-container',
  };
  const cls = styleMap[status] || 'bg-light-surface-container text-light-on-surface-variant';
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-body text-[12px] leading-[16px] font-semibold whitespace-nowrap ${cls}`}
    >
      {status}
    </span>
  );
}

export function RoleLabel({ role }: { role: UserRole }) {
  const colorMap: Record<UserRole, string> = {
    Admin: 'bg-info-container text-on-info-container',
    Manager: 'bg-warning-container text-on-warning-container',
    Sales: 'bg-light-surface-container text-light-on-surface-variant',
  };
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-body text-[12px] leading-[16px] font-semibold whitespace-nowrap ${colorMap[role]}`}
    >
      {role}
    </span>
  );
}
