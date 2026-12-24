import { Download, Pencil, Plus, Search, Trash2, User } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Pagination, SortButton } from '../components/Pagination';
import { StatusBadge } from '../components/StatusBadge';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { formatISTDate, getISTDayKey, getInitials } from '../lib/format';
import {
  LEAD_SOURCES,
  LEAD_STATUSES,
  type CompanyRecord,
  type ContactRecord,
  type LeadSource,
  type LeadStatus,
  type RouteView,
  type UserRecord,
} from '../types/crm';

interface ContactsViewProps {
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

type ContactSortKey = 'name' | 'companyName' | 'status' | 'updatedAt';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateContactForm(fields: { name: string; email: string; phone: string }): string | null {
  if (fields.name.trim().length < 2) return 'Enter the contact’s full name.';
  if (!EMAIL_RE.test(fields.email.trim())) return 'Enter a valid email address.';
  const phone = fields.phone.trim();
  if (phone && phone.replace(/\D/g, '').length < 7) {
    return 'Phone number looks too short.';
  }
  return null;
}

export function ContactsView({
  user,
  onNavigate,
  onDataChanged,
  refreshSignal,
}: ContactsViewProps) {
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [ownerNames, setOwnerNames] = useState<Record<string, string>>({});
  const [owners, setOwners] = useState<OwnerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LeadStatus>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | LeadSource>('all');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [sortKey, setSortKey] = useState<ContactSortKey>('updatedAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<ContactRecord | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [location, setLocation] = useState('Mumbai, MH');
  const [source, setSource] = useState<LeadSource>('Inbound Web');
  const [status, setStatus] = useState<LeadStatus>('New');
  const [ownerId, setOwnerId] = useState<string>(user.id);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<ContactRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [contactsRes, companiesRes, ownersRes] = await Promise.all([
        apiRequest<{ items: ContactRecord[]; ownerNames: Record<string, string> }>('/api/contacts'),
        apiRequest<{ items: CompanyRecord[] }>('/api/companies'),
        apiRequest<{ owners: OwnerOption[] }>('/api/owners'),
      ]);
      setContacts(contactsRes.items || []);
      setOwnerNames(contactsRes.ownerNames || {});
      setCompanies(companiesRes.items || []);
      setOwners(ownersRes.owners || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load contacts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  function openCreateModal() {
    setEditingContact(null);
    setName('');
    setEmail('');
    setPhone('');
    setRole('');
    setCompanyName('');
    setLocation('Mumbai, MH');
    setSource('Inbound Web');
    setStatus('New');
    setOwnerId(user.id);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(c: ContactRecord) {
    setEditingContact(c);
    setName(c.name);
    setEmail(c.email);
    setPhone(c.phone || '');
    setRole(c.role || '');
    setCompanyName(c.companyName || '');
    setLocation(c.location || '');
    setSource(c.source);
    setStatus(c.status);
    setOwnerId(c.ownerId);
    setFormError(null);
    setModalOpen(true);
  }

  function handleSort(key: ContactSortKey) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'updatedAt' ? 'desc' : 'asc');
    }
    setPage(1);
  }

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = contacts.filter((c) => {
      const matchQ =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        c.role.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q);
      const matchStatus = statusFilter === 'all' || c.status === statusFilter;
      const matchSource = sourceFilter === 'all' || c.source === sourceFilter;
      const matchOwner = ownerFilter === 'all' || c.ownerId === ownerFilter;
      return matchQ && matchStatus && matchSource && matchOwner;
    });

    return list.sort((a, b) => {
      const av = String(a[sortKey] || '').toLowerCase();
      const bv = String(b[sortKey] || '').toLowerCase();
      const cmp = av.localeCompare(bv);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [contacts, search, statusFilter, sourceFilter, ownerFilter, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAndSorted.slice(start, start + pageSize);
  }, [filteredAndSorted, safePage, pageSize]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const validationErr = validateContactForm({ name, email, phone });
    if (validationErr) {
      setFormError(validationErr);
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      if (editingContact) {
        await apiRequest(`/api/contacts/${editingContact.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            phone: phone.trim(),
            role: role.trim(),
            companyName: companyName.trim(),
            location: location.trim(),
            source,
            status,
            ...(user.role !== 'Sales' ? { ownerId } : {}),
          }),
        });
        setModalOpen(false);
        await load();
        onDataChanged();
      } else {
        const res = await apiRequest<{ item: ContactRecord }>('/api/contacts', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            phone: phone.trim(),
            role: role.trim(),
            companyName: companyName.trim(),
            location: location.trim(),
            source,
            status,
            ownerId,
          }),
        });
        setModalOpen(false);
        await load();
        onDataChanged();
        onNavigate('contact-detail', res.item.id);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save contact.');
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/contacts/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await load();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete contact.');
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
            Contacts
          </h1>
          <p className="font-body text-[14px] text-light-on-surface-variant">
            Click any contact to open their full profile, linked deals, notes, and activity timeline.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={filteredAndSorted.length === 0 || exporting}
            onClick={async () => {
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
                  `/api/export/contacts.xlsx?${params.toString()}`,
                  `meridian-contacts-${getISTDayKey(new Date())}.xlsx`
                );
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to export contacts.');
              } finally {
                setExporting(false);
              }
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-surface text-light-on-surface border border-light-outline-variant font-body text-[14px] font-semibold hover:bg-light-surface-container-low disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{exporting ? 'Exporting…' : 'Export .xlsx'}</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Contact</span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
          {error}
        </div>
      )}

      <section className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative flex items-center w-full sm:w-72">
            <span className="sr-only">Search contacts</span>
            <Search className="w-4 h-4 text-light-on-surface-variant absolute left-3 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, company, email, title..."
              className="w-full pl-9 pr-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <select
            aria-label="Filter contacts by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'all' | LeadStatus);
              setPage(1);
            }}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
          >
            <option value="all">Status: All</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <select
            aria-label="Filter contacts by source"
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value as 'all' | LeadSource);
              setPage(1);
            }}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
          >
            <option value="all">Source: All</option>
            {LEAD_SOURCES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          {user.role !== 'Sales' && (
            <select
              aria-label="Filter contacts by owner"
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
          {filteredAndSorted.length} of {contacts.length} contacts
        </span>
      </section>

      {loading ? (
        <div className="h-64 bg-light-surface border border-light-outline-variant rounded-md animate-pulse" />
      ) : contacts.length === 0 ? (
        <EmptyState
          icon={User}
          title="No contacts yet"
          description="Add a contact directly or convert an existing lead to track calls, emails, notes, and deals."
          actionLabel="Add First Contact"
          onAction={openCreateModal}
          secondaryAction={
            <button
              type="button"
              onClick={() => onNavigate('leads')}
              className="px-4 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              Go to Leads
            </button>
          }
        />
      ) : filteredAndSorted.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching contacts"
          description="Try clearing your search or adjusting the status, source, or owner filters."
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
                      label="Contact"
                      active={sortKey === 'name'}
                      direction={sortDir}
                      onClick={() => handleSort('name')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <SortButton
                      label="Company"
                      active={sortKey === 'companyName'}
                      direction={sortDir}
                      onClick={() => handleSort('companyName')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Email
                  </th>
                  <th scope="col" className="px-4 py-3 font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Phone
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
                      label="Updated (IST)"
                      active={sortKey === 'updatedAt'}
                      direction={sortDir}
                      onClick={() => handleSort('updatedAt')}
                    />
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-body text-[12px] font-semibold text-light-on-surface-variant">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {paginated.map((c) => (
                  <tr
                    key={c.id}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('button')) return;
                      onNavigate('contact-detail', c.id);
                    }}
                    className="cursor-pointer hover:bg-light-surface-container-low transition-colors"
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-3">
                        <span className="w-8 h-8 rounded-full bg-info-container text-on-info-container font-headline text-[12px] font-semibold flex items-center justify-center shrink-0">
                          {getInitials(c.name)}
                        </span>
                        <div className="flex flex-col">
                          <span className="font-body text-[14px] font-semibold text-light-primary hover:underline">
                            {c.name}
                          </span>
                          <span className="font-body text-[12px] text-light-on-surface-variant">
                            {c.role}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-body text-[14px] text-light-on-surface whitespace-nowrap">
                      {c.companyName}
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface-variant whitespace-nowrap">
                      {c.email}
                    </td>
                    <td className="px-4 py-3 font-mono text-[12px] text-light-on-surface-variant tabular-nums whitespace-nowrap">
                      {c.phone || '—'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface whitespace-nowrap">
                      {ownerNames[c.ownerId] || 'Assigned'}
                    </td>
                    <td className="px-4 py-3 font-body text-[13px] text-light-on-surface-variant tabular-nums whitespace-nowrap">
                      {formatISTDate(c.updatedAt)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit ${c.name}`}
                          onClick={() => openEditModal(c)}
                          className="inline-flex items-center justify-center w-7 h-7 rounded-[6px] text-light-on-surface-variant hover:text-light-primary hover:bg-light-surface-container transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${c.name}`}
                          onClick={() => setDeleteTarget(c)}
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

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingContact ? 'Edit Contact' : 'Add New Contact'}
        subtitle={
          editingContact
            ? `Update profile details for ${editingContact.name}.`
            : 'Creates a contact and links it to an existing or new company.'
        }
      >
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
          {formError && (
            <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {formError}
            </div>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">Full name *</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Vikramaditya Rao"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Email *</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Phone</span>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98200 00000"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">Company</span>
            <input
              type="text"
              list="contact-company-list"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="e.g. Sahyadri Logistics"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
            <datalist id="contact-company-list">
              {companies.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Role / Title</span>
              <input
                type="text"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="Head of Procurement"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">City</span>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Mumbai, MH"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Source</span>
              <select
                value={source}
                onChange={(e) => setSource(e.target.value as LeadSource)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                {LEAD_SOURCES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Status</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as LeadStatus)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                {LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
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
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingContact ? 'Save Changes' : 'Save Contact'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Contact"
        message={
          deleteTarget
            ? `Permanently delete "${deleteTarget.name}" (${deleteTarget.email})? This action cannot be undone.`
            : ''
        }
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
