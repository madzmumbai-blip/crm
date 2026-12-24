import { Building2, Eye, Plus, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ActivityTimeline } from '../components/ActivityTimeline';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Pagination, SortButton } from '../components/Pagination';
import { StatusBadge } from '../components/StatusBadge';
import { apiRequest } from '../lib/api';
import { formatINR, formatISTDate } from '../lib/format';
import {
  COMPANY_TIERS,
  type ActivityRecord,
  type CompanyRecord,
  type ContactRecord,
  type DealRecord,
  type UserRecord,
} from '../types/crm';

interface CompaniesViewProps {
  user: UserRecord;
  onDataChanged: () => void;
  refreshSignal: number;
}

interface OwnerOption {
  id: string;
  name: string;
  role: string;
}

type CompanySortKey =
  | 'name'
  | 'industry'
  | 'tier'
  | 'employees'
  | 'annualRevenue'
  | 'createdAt';

function validateCompanyForm(fields: {
  name: string;
  employees: string;
  annualRevenue: string;
  website: string;
}): string | null {
  if (fields.name.trim().length < 2) return 'Enter a company name.';
  if (fields.employees.trim() !== '') {
    const emp = Number(fields.employees);
    if (!Number.isFinite(emp) || emp < 0) return 'Employees must be 0 or greater.';
  }
  if (fields.annualRevenue.trim() !== '') {
    const rev = Number(fields.annualRevenue);
    if (!Number.isFinite(rev) || rev < 0) return 'Annual revenue must be 0 or greater.';
  }
  const site = fields.website.trim();
  if (site) {
    try {
      const url = new URL(site.startsWith('http') ? site : `https://${site}`);
      if (!url.hostname.includes('.')) return 'Enter a valid website URL.';
    } catch {
      return 'Enter a valid website URL.';
    }
  }
  return null;
}

export function CompaniesView({
  user,
  onDataChanged,
  refreshSignal,
}: CompaniesViewProps) {
  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [ownerNames, setOwnerNames] = useState<Record<string, string>>({});
  const [owners, setOwners] = useState<OwnerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | CompanyRecord['tier']>('all');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [sortKey, setSortKey] = useState<CompanySortKey>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('');
  const [employees, setEmployees] = useState('');
  const [annualRevenue, setAnnualRevenue] = useState('');
  const [tier, setTier] = useState<CompanyRecord['tier']>('Mid-Market');
  const [location, setLocation] = useState('Mumbai, MH');
  const [website, setWebsite] = useState('');
  const [ownerId, setOwnerId] = useState(user.id);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // View / edit drawer
  const [activeCompany, setActiveCompany] = useState<CompanyRecord | null>(null);
  const [linkedContacts, setLinkedContacts] = useState<ContactRecord[]>([]);
  const [linkedDeals, setLinkedDeals] = useState<DealRecord[]>([]);
  const [companyActivities, setCompanyActivities] = useState<ActivityRecord[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [editName, setEditName] = useState('');
  const [editIndustry, setEditIndustry] = useState('');
  const [editEmployees, setEditEmployees] = useState('');
  const [editRevenue, setEditRevenue] = useState('');
  const [editTier, setEditTier] = useState<CompanyRecord['tier']>('Mid-Market');
  const [editLocation, setEditLocation] = useState('');
  const [editWebsite, setEditWebsite] = useState('');
  const [editOwnerId, setEditOwnerId] = useState(user.id);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<CompanyRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [compRes, ownersRes] = await Promise.all([
        apiRequest<{ items: CompanyRecord[]; ownerNames: Record<string, string> }>(
          '/api/companies'
        ),
        apiRequest<{ owners: OwnerOption[] }>('/api/owners'),
      ]);
      setCompanies(compRes.items || []);
      setOwnerNames(compRes.ownerNames || {});
      setOwners(ownersRes.owners || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load companies.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const loadCompanyDetail = useCallback(async (companyId: string) => {
    setLoadingDetail(true);
    setEditError(null);
    try {
      const res = await apiRequest<{
        company: CompanyRecord;
        contacts: ContactRecord[];
        deals: DealRecord[];
        activities: ActivityRecord[];
        ownerNames: Record<string, string>;
      }>(`/api/companies/${companyId}`);
      const co = res.company;
      setActiveCompany(co);
      setLinkedContacts(res.contacts || []);
      setLinkedDeals(res.deals || []);
      setCompanyActivities(res.activities || []);
      setOwnerNames((prev) => ({ ...prev, ...(res.ownerNames || {}) }));
      setEditName(co.name);
      setEditIndustry(co.industry || '');
      setEditEmployees(co.employees ? String(co.employees) : '');
      setEditRevenue(co.annualRevenue ? String(co.annualRevenue) : '');
      setEditTier(co.tier);
      setEditLocation(co.location || '');
      setEditWebsite(co.website || '');
      setEditOwnerId(co.ownerId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load company details.');
      setActiveCompany(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  function openCompanyDrawer(co: CompanyRecord) {
    setActiveCompany(co);
    setEditName(co.name);
    setEditIndustry(co.industry || '');
    setEditEmployees(co.employees ? String(co.employees) : '');
    setEditRevenue(co.annualRevenue ? String(co.annualRevenue) : '');
    setEditTier(co.tier);
    setEditLocation(co.location || '');
    setEditWebsite(co.website || '');
    setEditOwnerId(co.ownerId);
    setEditError(null);
    loadCompanyDetail(co.id);
  }

  function handleSort(key: CompanySortKey) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(
        key === 'createdAt' || key === 'employees' || key === 'annualRevenue'
          ? 'desc'
          : 'asc'
      );
    }
    setPage(1);
  }

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = companies.filter((c) => {
      const matchQ =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.industry.toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q) ||
        c.tier.toLowerCase().includes(q);
      const matchTier = tierFilter === 'all' || c.tier === tierFilter;
      const matchOwner = ownerFilter === 'all' || c.ownerId === ownerFilter;
      return matchQ && matchTier && matchOwner;
    });

    return list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'employees' || sortKey === 'annualRevenue') {
        cmp = (a[sortKey] || 0) - (b[sortKey] || 0);
      } else {
        cmp = String(a[sortKey] || '').toLowerCase().localeCompare(
          String(b[sortKey] || '').toLowerCase()
        );
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [companies, search, tierFilter, ownerFilter, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAndSorted.slice(start, start + pageSize);
  }, [filteredAndSorted, safePage, pageSize]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const validationErr = validateCompanyForm({ name, employees, annualRevenue, website });
    if (validationErr) {
      setFormError(validationErr);
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      await apiRequest('/api/companies', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          industry: industry.trim() || 'General',
          employees: Number(employees) || 0,
          annualRevenue: Number(annualRevenue) || 0,
          tier,
          location: location.trim(),
          website: website.trim(),
          ownerId,
        }),
      });
      setCreateOpen(false);
      setName('');
      setIndustry('');
      setEmployees('');
      setAnnualRevenue('');
      setWebsite('');
      await load();
      onDataChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save company.');
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdate(e: FormEvent) {
    e.preventDefault();
    if (!activeCompany) return;
    const validationErr = validateCompanyForm({
      name: editName,
      employees: editEmployees,
      annualRevenue: editRevenue,
      website: editWebsite,
    });
    if (validationErr) {
      setEditError(validationErr);
      return;
    }
    setEditError(null);
    setEditSaving(true);
    try {
      await apiRequest(`/api/companies/${activeCompany.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          industry: editIndustry.trim() || 'General',
          employees: Number(editEmployees) || 0,
          annualRevenue: Number(editRevenue) || 0,
          tier: editTier,
          location: editLocation.trim(),
          website: editWebsite.trim(),
          ...(user.role !== 'Sales' ? { ownerId: editOwnerId } : {}),
        }),
      });
      await Promise.all([load(), loadCompanyDetail(activeCompany.id)]);
      onDataChanged();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update company.');
    } finally {
      setEditSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/companies/${deleteTarget.id}`, { method: 'DELETE' });
      if (activeCompany?.id === deleteTarget.id) setActiveCompany(null);
      setDeleteTarget(null);
      await load();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete company.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
            Companies
          </h1>
          <p className="font-body text-[14px] text-light-on-surface-variant">
            Manage customer organizations, account tiers, linked deals, and annual revenue in INR.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setOwnerId(user.id);
            setFormError(null);
            setCreateOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add Company</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
          {error}
        </div>
      )}

      <section className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative flex items-center w-full sm:w-72">
            <span className="sr-only">Search companies</span>
            <Search className="w-4 h-4 text-light-on-surface-variant absolute left-3 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search company, industry, city..."
              className="w-full pl-9 pr-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <select
            aria-label="Filter companies by tier"
            value={tierFilter}
            onChange={(e) => {
              setTierFilter(e.target.value as 'all' | CompanyRecord['tier']);
              setPage(1);
            }}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
          >
            <option value="all">Tier: All</option>
            {COMPANY_TIERS.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>

          {user.role !== 'Sales' && (
            <select
              aria-label="Filter companies by owner"
              value={ownerFilter}
              onChange={(e) => {
                setOwnerFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            >
              <option value="all">Owner: All</option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          )}
        </div>

        <span className="font-body text-[12px] text-light-on-surface-variant tabular-nums">
          {filteredAndSorted.length} of {companies.length} companies
        </span>
      </section>

      {loading ? (
        <div className="h-64 bg-light-surface border border-light-outline-variant rounded-md animate-pulse" />
      ) : companies.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No companies yet"
          description="Add accounts to organize linked contacts, deals, and revenue metrics in INR."
          actionLabel="Add First Company"
          onAction={() => {
            setOwnerId(user.id);
            setCreateOpen(true);
          }}
        />
      ) : filteredAndSorted.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching companies"
          description="Try clearing your search or adjusting the tier or owner filters."
          actionLabel="Clear Filters"
          onAction={() => {
            setSearch('');
            setTierFilter('all');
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
                      label="Company"
                      active={sortKey === 'name'}
                      direction={sortDir}
                      onClick={() => handleSort('name')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <SortButton
                      label="Industry"
                      active={sortKey === 'industry'}
                      direction={sortDir}
                      onClick={() => handleSort('industry')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <SortButton
                      label="Tier"
                      active={sortKey === 'tier'}
                      direction={sortDir}
                      onClick={() => handleSort('tier')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    <SortButton
                      label="Employees"
                      active={sortKey === 'employees'}
                      direction={sortDir}
                      onClick={() => handleSort('employees')}
                      align="right"
                    />
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    <SortButton
                      label="Annual Revenue"
                      active={sortKey === 'annualRevenue'}
                      direction={sortDir}
                      onClick={() => handleSort('annualRevenue')}
                      align="right"
                    />
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Location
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
                  <th scope="col" className="px-4 py-3 text-right font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {paginated.map((co) => (
                  <tr key={co.id} className="hover:bg-light-surface-container-low transition-colors">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openCompanyDrawer(co)}
                        className="font-body text-[14px] font-semibold text-light-primary hover:underline text-left"
                      >
                        {co.name}
                      </button>
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface-variant whitespace-nowrap">
                      {co.industry}
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface whitespace-nowrap">
                      {co.tier}
                    </td>
                    <td className="px-4 py-3 font-mono text-[13px] text-light-on-surface text-right tabular-nums whitespace-nowrap">
                      {co.employees ? co.employees.toLocaleString('en-IN') : '—'}
                    </td>
                    <td className="px-4 py-3 font-headline text-[13px] font-semibold text-light-on-surface text-right tabular-nums whitespace-nowrap">
                      {co.annualRevenue ? formatINR(co.annualRevenue) : '—'}
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface-variant whitespace-nowrap">
                      {co.location || '—'}
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface whitespace-nowrap">
                      {ownerNames[co.ownerId] || 'Assigned'}
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface-variant tabular-nums whitespace-nowrap">
                      {formatISTDate(co.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`View ${co.name}`}
                          onClick={() => openCompanyDrawer(co)}
                          className="inline-flex items-center justify-center w-7 h-7 rounded-[6px] text-light-on-surface-variant hover:text-light-primary hover:bg-light-surface-container transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${co.name}`}
                          onClick={() => setDeleteTarget(co)}
                          className="inline-flex items-center justify-center w-7 h-7 rounded-[6px] text-light-on-surface-variant hover:text-light-error hover:bg-light-error-container/50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      {/* Create Company Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add New Company"
        subtitle="Annual revenue is tracked in Indian Rupees (INR)."
      >
        <form onSubmit={handleCreate} noValidate className="flex flex-col gap-3.5">
          {formError && (
            <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {formError}
            </div>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">Company name *</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Western Freight Solutions"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Industry</span>
              <input
                type="text"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="Logistics & Freight"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Account Tier</span>
              <select
                value={tier}
                onChange={(e) => setTier(e.target.value as CompanyRecord['tier'])}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                {COMPANY_TIERS.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Employees</span>
              <input
                type="number"
                min="0"
                value={employees}
                onChange={(e) => setEmployees(e.target.value)}
                placeholder="250"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Annual Revenue (INR)</span>
              <input
                type="number"
                min="0"
                value={annualRevenue}
                onChange={(e) => setAnnualRevenue(e.target.value)}
                placeholder="50000000"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">City / Location</span>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Bengaluru, KA"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Website</span>
              <input
                type="text"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="https://example.in"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>
          {user.role !== 'Sales' && owners.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Owner</span>
              <select
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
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
              {saving ? 'Saving...' : 'Save Company'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View / Edit Company Drawer */}
      <Modal
        open={Boolean(activeCompany)}
        onClose={() => setActiveCompany(null)}
        variant="drawer"
        title={activeCompany ? activeCompany.name : 'Company Details'}
        subtitle={
          activeCompany
            ? `${activeCompany.industry} · ${activeCompany.tier}`
            : undefined
        }
      >
        {activeCompany && (
          <div className="flex flex-col gap-6">
            <form onSubmit={handleUpdate} noValidate className="flex flex-col gap-3">
              {editError && (
                <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
                  {editError}
                </div>
              )}
              <label className="flex flex-col gap-1">
                <span className="font-body text-[12px] font-semibold text-light-on-surface">Company name *</span>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">Industry</span>
                  <input
                    type="text"
                    value={editIndustry}
                    onChange={(e) => setEditIndustry(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">Account Tier</span>
                  <select
                    value={editTier}
                    onChange={(e) => setEditTier(e.target.value as CompanyRecord['tier'])}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  >
                    {COMPANY_TIERS.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">Employees</span>
                  <input
                    type="number"
                    min="0"
                    value={editEmployees}
                    onChange={(e) => setEditEmployees(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">Annual Revenue (INR)</span>
                  <input
                    type="number"
                    min="0"
                    value={editRevenue}
                    onChange={(e) => setEditRevenue(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">Location</span>
                  <input
                    type="text"
                    value={editLocation}
                    onChange={(e) => setEditLocation(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">Website</span>
                  <input
                    type="text"
                    value={editWebsite}
                    onChange={(e) => setEditWebsite(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
              </div>
              {user.role !== 'Sales' && owners.length > 0 && (
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">Owner</span>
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

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(activeCompany)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] border border-light-outline-variant text-light-error font-body text-[13px] font-semibold hover:bg-light-error-container/50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-1.5 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[13px] font-semibold hover:bg-light-primary-container disabled:opacity-60"
                >
                  {editSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>

            {loadingDetail ? (
              <div className="h-24 bg-light-surface-container-low rounded-[8px] animate-pulse" />
            ) : (
              <>
                <section className="pt-4 border-t border-light-outline-variant flex flex-col gap-2.5">
                  <h3 className="font-headline text-[14px] font-semibold text-light-on-surface">
                    Linked Contacts ({linkedContacts.length})
                  </h3>
                  {linkedContacts.length === 0 ? (
                    <p className="font-body text-[12px] text-light-on-surface-variant">
                      No contacts linked yet.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {linkedContacts.map((c) => (
                        <div
                          key={c.id}
                          className="px-3 py-2 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-body text-[13px] font-semibold text-light-on-surface truncate">
                              {c.name}
                            </p>
                            <p className="font-body text-[11px] text-light-on-surface-variant truncate">
                              {c.role} · {c.email}
                            </p>
                          </div>
                          <StatusBadge status={c.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="pt-4 border-t border-light-outline-variant flex flex-col gap-2.5">
                  <h3 className="font-headline text-[14px] font-semibold text-light-on-surface">
                    Linked Deals ({linkedDeals.length})
                  </h3>
                  {linkedDeals.length === 0 ? (
                    <p className="font-body text-[12px] text-light-on-surface-variant">
                      No deals linked yet.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {linkedDeals.map((d) => (
                        <div
                          key={d.id}
                          className="px-3 py-2 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-body text-[13px] font-semibold text-light-on-surface truncate">
                              {d.title}
                            </p>
                            <p className="font-body text-[11px] text-light-on-surface-variant tabular-nums">
                              {formatINR(d.value)} · Close {formatISTDate(d.closeDate)}
                            </p>
                          </div>
                          <StatusBadge status={d.stage} />
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="pt-4 border-t border-light-outline-variant flex flex-col gap-3">
                  <h3 className="font-headline text-[14px] font-semibold text-light-on-surface">
                    Activity Timeline
                  </h3>
                  <ActivityTimeline
                    relatedType="company"
                    relatedId={activeCompany.id}
                    relatedLabel={activeCompany.name}
                    activities={companyActivities}
                    ownerNames={ownerNames}
                    onLogged={() => {
                      loadCompanyDetail(activeCompany.id);
                      onDataChanged();
                    }}
                    compact
                  />
                </section>
              </>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Company"
        message={
          deleteTarget
            ? `Permanently delete "${deleteTarget.name}"? This action cannot be undone.`
            : ''
        }
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
