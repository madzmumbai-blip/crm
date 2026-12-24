import {
  ArrowRightLeft,
  CheckCircle2,
  Download,
  Eye,
  Plus,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ActivityTimeline } from '../components/ActivityTimeline';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Pagination, SortButton } from '../components/Pagination';
import { StatusBadge } from '../components/StatusBadge';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { formatISTDate, getISTDayKey } from '../lib/format';
import {
  DEAL_STAGES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  type ActivityRecord,
  type DealStage,
  type LeadRecord,
  type LeadSource,
  type LeadStatus,
  type RouteView,
  type UserRecord,
} from '../types/crm';

interface LeadsViewProps {
  user: UserRecord;
  onNavigate: (view: RouteView, entityId?: string) => void;
  onDataChanged: () => void;
  refreshSignal: number;
}

interface OwnerOption {
  id: string;
  name: string;
  role: string;
}

type LeadSortKey = 'name' | 'company' | 'source' | 'status' | 'createdAt';

interface ConvertBanner {
  companyName: string;
  companyCreated: boolean;
  contactId: string;
  contactName: string;
  contactCreated: boolean;
  dealTitle?: string;
  dealCreated?: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateLeadForm(fields: {
  name: string;
  company: string;
  email: string;
  phone: string;
  requireEmail?: boolean;
}): string | null {
  if (fields.name.trim().length < 2) return 'Enter the lead’s full name.';
  if (fields.company.trim().length < 2) return 'Enter a company name.';
  const email = fields.email.trim();
  const phone = fields.phone.trim();
  if (fields.requireEmail) {
    if (!EMAIL_RE.test(email)) return 'Enter a valid email address.';
  } else {
    if (!email && !phone) return 'Provide at least an email or phone number.';
    if (email && !EMAIL_RE.test(email)) return 'Enter a valid email address.';
  }
  if (phone && phone.replace(/\D/g, '').length < 7) {
    return 'Phone number looks too short.';
  }
  return null;
}

export function LeadsView({
  user,
  onNavigate,
  onDataChanged,
  refreshSignal,
}: LeadsViewProps) {
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [ownerNames, setOwnerNames] = useState<Record<string, string>>({});
  const [owners, setOwners] = useState<OwnerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [convertBanner, setConvertBanner] = useState<ConvertBanner | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LeadStatus>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | LeadSource>('all');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [sortKey, setSortKey] = useState<LeadSortKey>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [formName, setFormName] = useState('');
  const [formCompany, setFormCompany] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formRole, setFormRole] = useState('');
  const [formLocation, setFormLocation] = useState('Mumbai, MH');
  const [formSource, setFormSource] = useState<LeadSource>('Inbound Web');
  const [formStatus, setFormStatus] = useState<LeadStatus>('New');
  const [formOwnerId, setFormOwnerId] = useState<string>(user.id);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // View / edit drawer
  const [activeLead, setActiveLead] = useState<LeadRecord | null>(null);
  const [activeActivities, setActiveActivities] = useState<ActivityRecord[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [editName, setEditName] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editSource, setEditSource] = useState<LeadSource>('Inbound Web');
  const [editStatus, setEditStatus] = useState<LeadStatus>('New');
  const [editOwnerId, setEditOwnerId] = useState<string>(user.id);
  const [editExternalId, setEditExternalId] = useState('');
  const [editValue, setEditValue] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  // Convert modal
  const [convertTarget, setConvertTarget] = useState<LeadRecord | null>(null);
  const [convCompanyName, setConvCompanyName] = useState('');
  const [convIndustry, setConvIndustry] = useState('General');
  const [convCreateDeal, setConvCreateDeal] = useState(true);
  const [convDealTitle, setConvDealTitle] = useState('');
  const [convDealValue, setConvDealValue] = useState('');
  const [convDealStage, setConvDealStage] = useState<DealStage>('Qualified');
  const [convCloseDate, setConvCloseDate] = useState(() =>
    getISTDayKey(new Date(Date.now() + 21 * 86400000))
  );
  const [convError, setConvError] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<LeadRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [leadsRes, ownersRes] = await Promise.all([
        apiRequest<{ items: LeadRecord[]; ownerNames: Record<string, string> }>('/api/leads'),
        apiRequest<{ owners: OwnerOption[] }>('/api/owners'),
      ]);
      setLeads(leadsRes.items || []);
      setOwnerNames(leadsRes.ownerNames || {});
      setOwners(ownersRes.owners || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load leads.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const loadLeadDetail = useCallback(async (leadId: string) => {
    setLoadingDetail(true);
    setEditError(null);
    try {
      const res = await apiRequest<{
        lead: LeadRecord;
        activities: ActivityRecord[];
        ownerNames: Record<string, string>;
      }>(`/api/leads/${leadId}`);
      const l = res.lead;
      setActiveLead(l);
      setActiveActivities(res.activities || []);
      setOwnerNames((prev) => ({ ...prev, ...(res.ownerNames || {}) }));
      setEditName(l.name);
      setEditCompany(l.company);
      setEditEmail(l.email);
      setEditPhone(l.phone || '');
      setEditRole(l.role || '');
      setEditLocation(l.location || '');
      setEditSource(l.source);
      setEditStatus(l.status);
      setEditOwnerId(l.ownerId);
      setEditExternalId(l.externalId || '');
      setEditValue(l.value !== undefined ? String(l.value) : '');
      setEditNotes(l.notes || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load lead details.');
      setActiveLead(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  function openLeadDrawer(lead: LeadRecord) {
    setActiveLead(lead);
    setEditName(lead.name);
    setEditCompany(lead.company);
    setEditEmail(lead.email);
    setEditPhone(lead.phone || '');
    setEditRole(lead.role || '');
    setEditLocation(lead.location || '');
    setEditSource(lead.source);
    setEditStatus(lead.status);
    setEditOwnerId(lead.ownerId);
    setEditExternalId(lead.externalId || '');
    setEditValue(lead.value !== undefined ? String(lead.value) : '');
    setEditNotes(lead.notes || '');
    setEditError(null);
    loadLeadDetail(lead.id);
  }

  function openConvertModal(lead: LeadRecord) {
    setConvertTarget(lead);
    setConvCompanyName(lead.company);
    setConvIndustry('General');
    setConvCreateDeal(true);
    setConvDealTitle(`${lead.company} Opportunity`);
    setConvDealValue(lead.value !== undefined ? String(lead.value) : '');
    setConvDealStage('Qualified');
    setConvCloseDate(getISTDayKey(new Date(Date.now() + 21 * 86400000)));
    setConvError(null);
  }

  function handleSort(key: LeadSortKey) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'createdAt' ? 'desc' : 'asc');
    }
    setPage(1);
  }

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = leads.filter((lead) => {
      const matchQ =
        !q ||
        lead.name.toLowerCase().includes(q) ||
        lead.company.toLowerCase().includes(q) ||
        lead.email.toLowerCase().includes(q) ||
        lead.phone.toLowerCase().includes(q) ||
        lead.role.toLowerCase().includes(q) ||
        (lead.externalId || '').toLowerCase().includes(q);
      const matchStatus = statusFilter === 'all' || lead.status === statusFilter;
      const matchSource = sourceFilter === 'all' || lead.source === sourceFilter;
      const matchOwner = ownerFilter === 'all' || lead.ownerId === ownerFilter;
      return matchQ && matchStatus && matchSource && matchOwner;
    });

    return filtered.sort((a, b) => {
      const av = String(a[sortKey] || '').toLowerCase();
      const bv = String(b[sortKey] || '').toLowerCase();
      const cmp = av.localeCompare(bv);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [leads, search, statusFilter, sourceFilter, ownerFilter, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAndSorted.slice(start, start + pageSize);
  }, [filteredAndSorted, safePage, pageSize]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const validationErr = validateLeadForm({
      name: formName,
      company: formCompany,
      email: formEmail,
      phone: formPhone,
      requireEmail: true,
    });
    if (validationErr) {
      setFormError(validationErr);
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      await apiRequest('/api/leads', {
        method: 'POST',
        body: JSON.stringify({
          name: formName.trim(),
          company: formCompany.trim(),
          email: formEmail.trim(),
          phone: formPhone.trim(),
          role: formRole.trim(),
          location: formLocation.trim(),
          source: formSource,
          status: formStatus,
          ownerId: formOwnerId,
        }),
      });
      setCreateOpen(false);
      setFormName('');
      setFormCompany('');
      setFormEmail('');
      setFormPhone('');
      setFormRole('');
      setFormStatus('New');
      await load();
      onDataChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save lead.');
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdate(e: FormEvent) {
    e.preventDefault();
    if (!activeLead) return;
    const validationErr = validateLeadForm({
      name: editName,
      company: editCompany,
      email: editEmail,
      phone: editPhone,
      requireEmail: false,
    });
    if (validationErr) {
      setEditError(validationErr);
      return;
    }
    if (editValue.trim() !== '') {
      const parsedVal = Number(editValue);
      if (!Number.isFinite(parsedVal) || parsedVal < 0) {
        setEditError('Value must be a non-negative INR amount.');
        return;
      }
    }
    setEditError(null);
    setEditSaving(true);
    try {
      await apiRequest(`/api/leads/${activeLead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          company: editCompany.trim(),
          email: editEmail.trim(),
          phone: editPhone.trim(),
          role: editRole.trim(),
          location: editLocation.trim(),
          externalId: editExternalId.trim(),
          value: editValue.trim() === '' ? '' : Number(editValue),
          notes: editNotes.trim(),
          source: editSource,
          status: editStatus,
          ...(user.role !== 'Sales' ? { ownerId: editOwnerId } : {}),
        }),
      });
      await Promise.all([load(), loadLeadDetail(activeLead.id)]);
      onDataChanged();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update lead.');
    } finally {
      setEditSaving(false);
    }
  }

  async function handleConvertSubmit(e: FormEvent) {
    e.preventDefault();
    if (!convertTarget) return;
    if (convCompanyName.trim().length < 2) {
      setConvError('Enter a valid company name.');
      return;
    }
    const dealValueNum = convDealValue.trim() === '' ? 0 : Number(convDealValue);
    if (convCreateDeal) {
      if (convDealTitle.trim().length < 2) {
        setConvError('Enter a deal title.');
        return;
      }
      if (!Number.isFinite(dealValueNum) || dealValueNum < 0) {
        setConvError('Enter a non-negative INR deal value.');
        return;
      }
    }
    setConvError(null);
    setConverting(true);
    try {
      const res = await apiRequest<{
        company: { id: string; name: string };
        contact: { id: string; name: string };
        deal: { id: string; title: string } | null;
        created: { company: boolean; contact: boolean; deal: boolean };
      }>(`/api/leads/${convertTarget.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({
          companyName: convCompanyName.trim(),
          industry: convIndustry.trim() || 'General',
          createDeal: convCreateDeal,
          dealTitle: convDealTitle.trim(),
          dealValue: dealValueNum,
          dealStage: convDealStage,
          closeDate: convCloseDate,
        }),
      });
      setConvertBanner({
        companyName: res.company.name,
        companyCreated: res.created.company,
        contactId: res.contact.id,
        contactName: res.contact.name,
        contactCreated: res.created.contact,
        dealTitle: res.deal?.title,
        dealCreated: res.created.deal,
      });
      setConvertTarget(null);
      if (activeLead?.id === convertTarget.id) {
        await loadLeadDetail(convertTarget.id);
      }
      await load();
      onDataChanged();
    } catch (err) {
      setConvError(err instanceof Error ? err.message : 'Failed to convert lead.');
    } finally {
      setConverting(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/leads/${deleteTarget.id}`, { method: 'DELETE' });
      if (activeLead?.id === deleteTarget.id) setActiveLead(null);
      setDeleteTarget(null);
      await load();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete lead.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  async function handleStatusChange(leadId: string, status: LeadStatus) {
    try {
      await apiRequest(`/api/leads/${leadId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
      if (activeLead?.id === leadId) await loadLeadDetail(leadId);
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  }

  async function handleExport() {
    setExporting(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (sourceFilter !== 'all') params.set('source', sourceFilter);
      if (ownerFilter !== 'all') params.set('ownerId', ownerFilter);
      params.set('sortKey', sortKey);
      params.set('sortDir', sortDir);
      await downloadAuthenticatedFile(
        `/api/export/leads.xlsx?${params.toString()}`,
        `meridian-leads-${getISTDayKey(new Date())}.xlsx`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export leads.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
            Leads
          </h1>
          <p className="font-body text-[14px] text-light-on-surface-variant">
            Track incoming prospects, log activities, and convert into contacts, companies, and deals without duplicates.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={filteredAndSorted.length === 0 || exporting}
            onClick={handleExport}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-surface text-light-on-surface border border-light-outline-variant font-body text-[14px] font-semibold hover:bg-light-surface-container-low disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{exporting ? 'Exporting…' : 'Export .xlsx'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setFormOwnerId(user.id);
              setFormError(null);
              setCreateOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Lead</span>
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

      {convertBanner && (
        <div
          role="status"
          className="px-4 py-3 rounded-[8px] bg-success-container text-on-success-container flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <div className="font-body text-[13px]">
              <span className="font-semibold">Lead converted: </span>
              Company <strong>{convertBanner.companyName}</strong> ({convertBanner.companyCreated ? 'created' : 'reused existing'}),{' '}
              Contact <strong>{convertBanner.contactName}</strong> ({convertBanner.contactCreated ? 'created' : 'reused existing'})
              {convertBanner.dealTitle && (
                <>
                  , Deal <strong>{convertBanner.dealTitle}</strong> ({convertBanner.dealCreated ? 'created' : 'reused existing'})
                </>
              )}
              .
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('contact-detail', convertBanner.contactId)}
              className="px-3 py-1 rounded-[6px] bg-light-surface text-light-on-surface border border-light-outline-variant font-body text-[12px] font-semibold hover:bg-light-surface-container-low"
            >
              Open Contact
            </button>
            {convertBanner.dealTitle && (
              <button
                type="button"
                onClick={() => onNavigate('deals')}
                className="px-3 py-1 rounded-[6px] bg-light-surface text-light-on-surface border border-light-outline-variant font-body text-[12px] font-semibold hover:bg-light-surface-container-low"
              >
                Open Deals
              </button>
            )}
            <button
              type="button"
              onClick={() => setConvertBanner(null)}
              className="px-2 py-1 font-body text-[12px] font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Search & Filters Toolbar */}
      <section
        aria-label="Lead filters"
        className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative flex items-center w-full sm:w-72">
            <span className="sr-only">Filter leads</span>
            <Search
              className="w-4 h-4 text-light-on-surface-variant absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, company, email..."
              className="w-full pl-9 pr-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'all' | LeadStatus);
              setPage(1);
            }}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
          >
            <option value="all">Status: All</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by source"
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value as 'all' | LeadSource);
              setPage(1);
            }}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
          >
            <option value="all">Source: All</option>
            {LEAD_SOURCES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          {user.role !== 'Sales' && (
            <select
              aria-label="Filter by owner"
              value={ownerFilter}
              onChange={(e) => {
                setOwnerFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] text-light-on-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            >
              <option value="all">Owner: All</option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <span className="font-body text-[12px] text-light-on-surface-variant tabular-nums">
          {filteredAndSorted.length} of {leads.length} leads
        </span>
      </section>

      {/* Content */}
      {loading ? (
        <div className="h-64 bg-light-surface border border-light-outline-variant rounded-md animate-pulse" />
      ) : leads.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No leads yet"
          description="Add your first prospect to begin tracking status, source attribution, and conversion into contacts, companies, and deals."
          actionLabel="Add First Lead"
          onAction={() => {
            setFormOwnerId(user.id);
            setCreateOpen(true);
          }}
        />
      ) : filteredAndSorted.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching leads"
          description="Try clearing your search term or adjusting the status, source, or owner filters."
          actionLabel="Clear Filters"
          onAction={() => {
            setSearch('');
            setStatusFilter('all');
            setSourceFilter('all');
            setOwnerFilter('all');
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
                      label="Name"
                      active={sortKey === 'name'}
                      direction={sortDir}
                      onClick={() => handleSort('name')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <SortButton
                      label="Company"
                      active={sortKey === 'company'}
                      direction={sortDir}
                      onClick={() => handleSort('company')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Phone
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Email
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <SortButton
                      label="Source"
                      active={sortKey === 'source'}
                      direction={sortDir}
                      onClick={() => handleSort('source')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <SortButton
                      label="Status"
                      active={sortKey === 'status'}
                      direction={sortDir}
                      onClick={() => handleSort('status')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Owner
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <SortButton
                      label="Created (IST)"
                      active={sortKey === 'createdAt'}
                      direction={sortDir}
                      onClick={() => handleSort('createdAt')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {paginated.map((lead) => (
                  <tr
                    key={lead.id}
                    className="hover:bg-light-surface-container-low transition-colors"
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openLeadDrawer(lead)}
                        className="font-body text-[14px] font-semibold text-light-primary hover:underline text-left"
                      >
                        {lead.name}
                      </button>
                    </td>
                    <td className="px-4 py-3 font-body text-[14px] text-light-on-surface whitespace-nowrap">
                      {lead.company}
                    </td>
                    <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface-variant tabular-nums whitespace-nowrap">
                      {lead.phone || '—'}
                    </td>
                    <td className="px-4 py-3 font-body text-[14px] text-light-on-surface-variant whitespace-nowrap">
                      {lead.email || '—'}
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface-variant whitespace-nowrap">
                      {lead.sourceLabel || lead.source}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <StatusBadge status={lead.status} />
                        <select
                          aria-label={`Change status for ${lead.name}`}
                          value={lead.status}
                          onChange={(e) =>
                            handleStatusChange(lead.id, e.target.value as LeadStatus)
                          }
                          className="text-[12px] bg-transparent border border-light-outline-variant rounded-[6px] px-1.5 py-0.5 text-light-on-surface-variant focus:border-light-primary focus:outline-none"
                        >
                          {LEAD_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface whitespace-nowrap">
                      {ownerNames[lead.ownerId] || 'Assigned'}
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface-variant tabular-nums whitespace-nowrap">
                      {formatISTDate(lead.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openLeadDrawer(lead)}
                          title="View & edit lead"
                          aria-label={`View ${lead.name}`}
                          className="inline-flex items-center justify-center w-7 h-7 rounded-[6px] text-light-on-surface-variant hover:text-light-primary hover:bg-light-surface-container transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openConvertModal(lead)}
                          title="Convert to Contact, Company & Deal"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-primary hover:bg-info-container/40 transition-colors"
                        >
                          <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Convert</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${lead.name}`}
                          onClick={() => setDeleteTarget(lead)}
                          className="inline-flex items-center justify-center w-7 h-7 rounded-[6px] text-light-on-surface-variant hover:text-light-error hover:bg-light-error-container/50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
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

      {/* Add Lead Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add New Lead"
        subtitle="Creates a record owned by you or an assigned rep."
      >
        <form onSubmit={handleCreate} noValidate className="flex flex-col gap-3.5">
          {formError && (
            <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {formError}
            </div>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Full name *
            </span>
            <input
              type="text"
              required
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g. Ananya Deshmukh"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Company *
            </span>
            <input
              type="text"
              required
              value={formCompany}
              onChange={(e) => setFormCompany(e.target.value)}
              placeholder="e.g. Deccan Logistics Pvt Ltd"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Email *
              </span>
              <input
                type="email"
                required
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                placeholder="name@example.com"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Phone
              </span>
              <input
                type="tel"
                value={formPhone}
                onChange={(e) => setFormPhone(e.target.value)}
                placeholder="+91 98200 00000"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Role / Title
              </span>
              <input
                type="text"
                value={formRole}
                onChange={(e) => setFormRole(e.target.value)}
                placeholder="VP of Operations"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                City / Location
              </span>
              <input
                type="text"
                value={formLocation}
                onChange={(e) => setFormLocation(e.target.value)}
                placeholder="Mumbai, MH"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Source
              </span>
              <select
                value={formSource}
                onChange={(e) => setFormSource(e.target.value as LeadSource)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                {LEAD_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Status
              </span>
              <select
                value={formStatus}
                onChange={(e) => setFormStatus(e.target.value as LeadStatus)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                {LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {user.role !== 'Sales' && owners.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Owner
              </span>
              <select
                value={formOwnerId}
                onChange={(e) => setFormOwnerId(e.target.value)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                {owners.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.role})
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Lead'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View / Edit Lead Drawer */}
      <Modal
        open={Boolean(activeLead)}
        onClose={() => setActiveLead(null)}
        variant="drawer"
        title={activeLead ? activeLead.name : 'Lead Details'}
        subtitle={activeLead ? `${activeLead.company} · Created ${formatISTDate(activeLead.createdAt)}` : undefined}
      >
        {activeLead && (
          <div className="flex flex-col gap-6">
            <form onSubmit={handleUpdate} noValidate className="flex flex-col gap-3">
              {editError && (
                <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
                  {editError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Full name *
                  </span>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Company *
                  </span>
                  <input
                    type="text"
                    value={editCompany}
                    onChange={(e) => setEditCompany(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Email
                  </span>
                  <input
                    type="email"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Phone
                  </span>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Role / Title
                  </span>
                  <input
                    type="text"
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Location
                  </span>
                  <input
                    type="text"
                    value={editLocation}
                    onChange={(e) => setEditLocation(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Source
                  </span>
                  <select
                    value={editSource}
                    onChange={(e) => setEditSource(e.target.value as LeadSource)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  >
                    {LEAD_SOURCES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Status
                  </span>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as LeadStatus)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  >
                    {LEAD_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    External ID
                  </span>
                  <input
                    type="text"
                    value={editExternalId}
                    onChange={(e) => setEditExternalId(e.target.value)}
                    placeholder="Optional API ID"
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-mono text-[12px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Value (INR)
                  </span>
                  <input
                    type="number"
                    min="0"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    placeholder="0"
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1">
                <span className="font-body text-[12px] font-semibold text-light-on-surface">
                  Notes
                </span>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Lead notes..."
                  className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                />
              </label>
              {user.role !== 'Sales' && owners.length > 0 && (
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Owner
                  </span>
                  <select
                    value={editOwnerId}
                    onChange={(e) => setEditOwnerId(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  >
                    {owners.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} ({o.role})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-light-outline-variant">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openConvertModal(activeLead)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-light-primary text-light-primary font-body text-[13px] font-semibold hover:bg-info-container/40"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>Convert Lead</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(activeLead)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] border border-light-outline-variant text-light-error font-body text-[13px] font-semibold hover:bg-light-error-container/50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-1.5 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[13px] font-semibold hover:bg-light-primary-container disabled:opacity-60"
                >
                  {editSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>

            <section className="pt-4 border-t border-light-outline-variant flex flex-col gap-3">
              <h3 className="font-headline text-[15px] font-semibold text-light-on-surface">
                Activity Timeline
              </h3>
              {loadingDetail ? (
                <div className="h-24 bg-light-surface-container-low rounded-[8px] animate-pulse" />
              ) : (
                <ActivityTimeline
                  relatedType="lead"
                  relatedId={activeLead.id}
                  relatedLabel={activeLead.name}
                  activities={activeActivities}
                  ownerNames={ownerNames}
                  onLogged={() => {
                    loadLeadDetail(activeLead.id);
                    onDataChanged();
                  }}
                  compact
                />
              )}
            </section>
          </div>
        )}
      </Modal>

      {/* Convert Lead Modal */}
      <Modal
        open={Boolean(convertTarget)}
        onClose={() => setConvertTarget(null)}
        title="Convert Lead"
        subtitle={
          convertTarget
            ? `Creates or reuses matching Company, Contact, and Deal records without duplicates.`
            : undefined
        }
      >
        {convertTarget && (
          <form onSubmit={handleConvertSubmit} noValidate className="flex flex-col gap-3.5">
            {convError && (
              <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
                {convError}
              </div>
            )}
            <div className="p-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant text-[13px]">
              <p className="font-semibold text-light-on-surface">Contact: {convertTarget.name}</p>
              <p className="text-light-on-surface-variant">{convertTarget.email}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="font-body text-[12px] font-semibold text-light-on-surface">
                  Company name *
                </span>
                <input
                  type="text"
                  value={convCompanyName}
                  onChange={(e) => setConvCompanyName(e.target.value)}
                  className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-body text-[12px] font-semibold text-light-on-surface">
                  Industry
                </span>
                <input
                  type="text"
                  value={convIndustry}
                  onChange={(e) => setConvIndustry(e.target.value)}
                  placeholder="Logistics, SaaS..."
                  className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                />
              </label>
            </div>

            <label className="inline-flex items-center gap-2 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={convCreateDeal}
                onChange={(e) => setConvCreateDeal(e.target.checked)}
                className="w-4 h-4 rounded-[4px] border-light-outline-variant text-light-primary focus:ring-light-primary"
              />
              <span className="font-body text-[13px] font-semibold text-light-on-surface">
                Also create or link a Deal
              </span>
            </label>

            {convCreateDeal && (
              <div className="flex flex-col gap-3 p-3.5 rounded-[8px] border border-light-outline-variant bg-light-surface">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Deal title *
                  </span>
                  <input
                    type="text"
                    value={convDealTitle}
                    onChange={(e) => setConvDealTitle(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="font-body text-[12px] font-semibold text-light-on-surface">
                      Value (INR)
                    </span>
                    <input
                      type="number"
                      min="0"
                      value={convDealValue}
                      onChange={(e) => setConvDealValue(e.target.value)}
                      placeholder="0"
                      className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-body text-[12px] font-semibold text-light-on-surface">
                      Stage
                    </span>
                    <select
                      value={convDealStage}
                      onChange={(e) => setConvDealStage(e.target.value as DealStage)}
                      className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                    >
                      {DEAL_STAGES.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-body text-[12px] font-semibold text-light-on-surface">
                      Close date
                    </span>
                    <input
                      type="date"
                      value={convCloseDate}
                      onChange={(e) => setConvCloseDate(e.target.value)}
                      className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConvertTarget(null)}
                className="px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={converting}
                className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-60"
              >
                {converting ? 'Converting...' : 'Convert Lead'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Lead"
        message={
          deleteTarget
            ? `Permanently delete "${deleteTarget.name}" (${deleteTarget.company})? This action cannot be undone.`
            : ''
        }
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
