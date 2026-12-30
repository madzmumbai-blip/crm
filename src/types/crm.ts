export type UserRole = 'Admin' | 'Manager' | 'Sales';

export type LeadStatus = 'New' | 'Contacted' | 'Qualified' | 'Unqualified';
export type LeadSource =
  | 'Inbound Web'
  | 'Outbound SDR'
  | 'Partner Referral'
  | 'Events & Webinars';

export type DealStage =
  | 'New'
  | 'Qualified'
  | 'Proposal'
  | 'Negotiation'
  | 'Won'
  | 'Lost';

export type ActivityType = 'call' | 'email' | 'meeting' | 'note' | 'stage_change';
export type TaskStatus = 'open' | 'completed';

export interface BaseRecord {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserRecord extends BaseRecord {
  email: string;
  name: string;
  role: UserRole;
  approved: boolean;
  title: string;
  activated: boolean;
}

export interface CompanyRecord extends BaseRecord {
  name: string;
  industry: string;
  employees: number;
  annualRevenue: number; // INR
  tier: 'Enterprise' | 'Mid-Market' | 'Growth' | 'Starter';
  location: string;
  website: string;
}

export interface LeadRecord extends BaseRecord {
  externalId?: string;
  name: string;
  company: string;
  phone: string;
  email: string;
  source: LeadSource;
  sourceLabel?: string;
  status: LeadStatus;
  value?: number; // INR
  notes?: string;
  location: string;
  role: string;
  companyId?: string;
  convertedAt?: string;
  convertedContactId?: string;
}

export interface ContactRecord extends BaseRecord {
  name: string;
  email: string;
  phone: string;
  role: string;
  location: string;
  companyId: string;
  companyName: string;
  source: LeadSource;
  status: LeadStatus;
}

export interface DealRecord extends BaseRecord {
  title: string;
  companyId: string;
  companyName: string;
  contactId?: string;
  value: number; // INR
  stage: DealStage;
  closeDate: string; // YYYY-MM-DD
}

export interface TaskRecord extends BaseRecord {
  title: string;
  dueAt: string; // ISO string or YYYY-MM-DDTHH:mm
  status: TaskStatus;
  relatedType?: 'lead' | 'contact' | 'deal' | 'company';
  relatedId?: string;
  relatedLabel?: string;
}

export interface ActivityRecord extends BaseRecord {
  type: ActivityType;
  title: string;
  body: string;
  relatedType: 'lead' | 'contact' | 'deal' | 'company';
  relatedId: string;
  relatedLabel?: string;
  occurredAt: string;
}

export interface ApiKeySummary {
  id: string;
  name: string;
  scope: 'Read/Write' | 'Read Only';
  maskedKey: string;
  revoked: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ApiLogEntry {
  id: string;
  timestamp: string;
  method: string;
  endpoint: string;
  status: number;
  latencyMs: number;
  actor: string;
  channel?: 'v1-api' | 'internal';
  totalCount?: number;
  createdCount?: number;
  updatedCount?: number;
  rejectedCount?: number;
  errorSummary?: string;
}

export interface AuthBootstrapStatus {
  adminEmail: string;
  adminClaimed: boolean;
  envPasscodeConfigured: boolean;
  authMode: 'local-email-password';
  currency: 'INR';
  timezone: 'Asia/Kolkata';
}

export type DashboardRange = 'all' | 'last-30' | 'last-90' | 'this-quarter' | 'ytd' | 'custom';

export interface DashboardData {
  range: {
    key: DashboardRange;
    label: string;
    from?: string;
    to?: string;
  };
  metrics: {
    totalLeads: number;
    convertedLeads: number;
    openDeals: number;
    lostDeals: number;
    pipelineValue: number;
    wonRevenue: number;
    conversionRate: number; // convertedLeads / totalLeads (%)
    winRate: number; // wonDeals / (wonDeals + lostDeals) (%)
    openTasks: number;
    totalContacts: number;
    totalCompanies: number;
  };
  monthlyRevenue: Array<{ month: string; label: string; value: number }>;
  funnel: Array<{ stage: string; count: number; percent: number }>;
  leadsBySource: Array<{ source: LeadSource; count: number; percent: number }>;
  tasksDueToday: TaskRecord[];
  ownerNames: Record<string, string>;
}

export interface SearchResultItem {
  type: 'Lead' | 'Contact' | 'Company' | 'Deal';
  id: string;
  title: string;
  sub: string;
}

export type ReportType = 'revenue-by-owner' | 'pipeline-velocity' | 'lead-source';
export type ReportRange = 'all' | 'last-30' | 'last-90' | 'this-quarter' | 'ytd';

export interface ReportResponse {
  headers: string[];
  rows: Array<{ cells: string[]; highlightIndex?: number }>;
}

export type RouteView =
  | 'dashboard'
  | 'leads'
  | 'deals'
  | 'contacts'
  | 'contact-detail'
  | 'companies'
  | 'tasks'
  | 'reports-settings'
  | 'api-webhooks'
  | 'api-logs';

export const LEAD_STATUSES: LeadStatus[] = ['New', 'Contacted', 'Qualified', 'Unqualified'];
export const LEAD_SOURCES: LeadSource[] = [
  'Inbound Web',
  'Outbound SDR',
  'Partner Referral',
  'Events & Webinars',
];
export const DEAL_STAGES: DealStage[] = [
  'New',
  'Qualified',
  'Proposal',
  'Negotiation',
  'Won',
  'Lost',
];
export const COMPANY_TIERS: CompanyRecord['tier'][] = [
  'Enterprise',
  'Mid-Market',
  'Growth',
  'Starter',
];
export const USER_ROLES: UserRole[] = ['Admin', 'Manager', 'Sales'];
