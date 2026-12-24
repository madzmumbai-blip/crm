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
export type CompanyTier = 'Enterprise' | 'Mid-Market' | 'Growth' | 'Starter';
export type ActivityType = 'call' | 'email' | 'meeting' | 'note' | 'stage_change';
export type RelatedType = 'lead' | 'contact' | 'deal' | 'company';

export interface BaseRecord {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredUser extends BaseRecord {
  email: string;
  name: string;
  role: UserRole;
  approved: boolean;
  title: string;
  passwordHash: string | null;
}

export interface CompanyRecord extends BaseRecord {
  name: string;
  industry: string;
  employees: number;
  annualRevenue: number;
  tier: CompanyTier;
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
  value?: number;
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
  value: number;
  stage: DealStage;
  closeDate: string;
}

export interface TaskRecord extends BaseRecord {
  title: string;
  dueAt: string;
  status: 'open' | 'completed';
  relatedType?: RelatedType;
  relatedId?: string;
  relatedLabel?: string;
}

export interface ActivityRecord extends BaseRecord {
  type: ActivityType;
  title: string;
  body: string;
  relatedType: RelatedType;
  relatedId: string;
  relatedLabel?: string;
  occurredAt: string;
}

export interface StoredApiKey {
  id: string;
  name: string;
  scope: 'Read/Write' | 'Read Only';
  maskedKey: string;
  keyHash: string;
  revoked: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  createdBy: string;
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

export interface StoredSession {
  id: string; // SHA-256 hash of opaque bearer token
  userId: string;
  email: string;
  createdAt: string;
  expiresAt: string;
  expiresAtMs: number;
}

export interface StoredRateLimit {
  windowStartMs: number;
  count: number;
  updatedAtMs: number;
}

export type CrmCollectionName =
  | 'users'
  | 'companies'
  | 'leads'
  | 'contacts'
  | 'deals'
  | 'tasks'
  | 'activities';

export interface CrmSnapshot {
  users: StoredUser[];
  companies: CompanyRecord[];
  leads: LeadRecord[];
  contacts: ContactRecord[];
  deals: DealRecord[];
  tasks: TaskRecord[];
  activities: ActivityRecord[];
}

export interface BatchWriteOp {
  type: 'set' | 'delete';
  collection: CrmCollectionName | 'apiKeys' | 'apiLogs' | 'sessions';
  id: string;
  data?: Record<string, unknown>;
}
