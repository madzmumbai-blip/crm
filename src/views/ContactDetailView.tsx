import {
  ArrowLeft,
  Building2,
  Mail,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ActivityTimeline } from '../components/ActivityTimeline';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';
import { apiRequest } from '../lib/api';
import {
  formatINR,
  formatISTDate,
  formatISTDateTime,
  getInitials,
} from '../lib/format';
import {
  LEAD_SOURCES,
  LEAD_STATUSES,
  type ActivityRecord,
  type CompanyRecord,
  type ContactRecord,
  type DealRecord,
  type LeadSource,
  type LeadStatus,
  type RouteView,
  type TaskRecord,
} from '../types/crm';

interface ContactDetailViewProps {
  contactId: string;
  onNavigate: (view: RouteView, entityId?: string) => void;
  onDataChanged: () => void;
  refreshSignal: number;
}

interface DetailResponse {
  contact: ContactRecord;
  company: CompanyRecord | null;
  deals: DealRecord[];
  activities: ActivityRecord[];
  tasks: TaskRecord[];
  ownerNames: Record<string, string>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ContactDetailView({
  contactId,
  onNavigate,
  onDataChanged,
  refreshSignal,
}: ContactDetailViewProps) {
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editCompanyName, setEditCompanyName] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editSource, setEditSource] = useState<LeadSource>('Inbound Web');
  const [editStatus, setEditStatus] = useState<LeadStatus>('New');
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [taskTitle, setTaskTitle] = useState('');
  const [savingTask, setSavingTask] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await apiRequest<DetailResponse>(`/api/contacts/${contactId}`);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load contact.');
    } finally {
      setLoading(false);
    }
  }, [contactId]);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  function openEdit() {
    if (!detail) return;
    const c = detail.contact;
    setEditName(c.name);
    setEditEmail(c.email);
    setEditPhone(c.phone || '');
    setEditRole(c.role || '');
    setEditCompanyName(c.companyName || '');
    setEditLocation(c.location || '');
    setEditSource(c.source);
    setEditStatus(c.status);
    setEditError(null);
    setEditOpen(true);
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    if (editName.trim().length < 2) {
      setEditError('Enter the contact’s full name.');
      return;
    }
    if (!EMAIL_RE.test(editEmail.trim())) {
      setEditError('Enter a valid email address.');
      return;
    }
    if (editPhone.trim() && editPhone.replace(/\D/g, '').length < 7) {
      setEditError('Phone number looks too short.');
      return;
    }
    setEditError(null);
    setEditSaving(true);
    try {
      await apiRequest(`/api/contacts/${detail.contact.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          email: editEmail.trim(),
          phone: editPhone.trim(),
          role: editRole.trim(),
          companyName: editCompanyName.trim(),
          location: editLocation.trim(),
          source: editSource,
          status: editStatus,
        }),
      });
      setEditOpen(false);
      await load();
      onDataChanged();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update contact.');
    } finally {
      setEditSaving(false);
    }
  }

  async function handleDeleteConfirm() {
    if (!detail) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/contacts/${detail.contact.id}`, { method: 'DELETE' });
      setDeleteOpen(false);
      onDataChanged();
      onNavigate('contacts');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete contact.');
      setDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  }

  async function handleAddTask(e: FormEvent) {
    e.preventDefault();
    if (!detail || !taskTitle.trim()) return;
    setSavingTask(true);
    try {
      await apiRequest('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: taskTitle.trim(),
          dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          relatedType: 'contact',
          relatedId: detail.contact.id,
          relatedLabel: detail.contact.name,
        }),
      });
      setTaskTitle('');
      await load();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create task.');
    } finally {
      setSavingTask(false);
    }
  }

  async function toggleTask(task: TaskRecord) {
    try {
      await apiRequest(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: task.status === 'completed' ? 'open' : 'completed',
        }),
      });
      await load();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update task.');
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-6">
        <div className="h-16 bg-light-surface-container-low rounded-md animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 h-96 bg-light-surface border border-light-outline-variant rounded-md animate-pulse" />
          <div className="lg:col-span-8 h-96 bg-light-surface border border-light-outline-variant rounded-md animate-pulse" />
        </div>
      </div>
    );
  }

  if (error && !detail) {
    return (
      <div className="flex flex-col gap-4">
        <button
          type="button"
          onClick={() => onNavigate('contacts')}
          className="inline-flex items-center gap-2 text-light-primary font-body text-[14px] font-semibold hover:underline w-fit"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Contacts</span>
        </button>
        <div className="px-4 py-3 rounded-[8px] bg-light-error-container text-light-on-error-container text-[14px]">
          {error || 'Contact not found.'}
        </div>
      </div>
    );
  }

  if (!detail) return null;

  const { contact, company, deals, activities, tasks, ownerNames } = detail;
  const openTasksCount = tasks.filter((t) => t.status === 'open').length;

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <div role="alert" className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
          {error}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('contacts')}
            aria-label="Back to Contacts"
            className="w-9 h-9 rounded-[8px] border border-light-outline-variant bg-light-surface flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="w-12 h-12 rounded-full bg-info-container text-on-info-container font-headline text-[18px] font-semibold flex items-center justify-center shrink-0">
            {getInitials(contact.name)}
          </div>
          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface truncate">
                {contact.name}
              </h1>
              <StatusBadge status={contact.status} />
            </div>
            <p className="font-body text-[14px] text-light-on-surface-variant truncate">
              {contact.role} · {contact.companyName}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href={`mailto:${contact.email}`}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-[8px] bg-light-surface text-light-on-surface border border-light-outline-variant font-body text-[14px] font-semibold hover:bg-light-surface-container-low transition-colors whitespace-nowrap"
          >
            <Mail className="w-4 h-4" aria-hidden="true" />
            <span>Email</span>
          </a>
          <button
            type="button"
            onClick={openEdit}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-[8px] bg-light-surface text-light-on-surface border border-light-outline-variant font-body text-[14px] font-semibold hover:bg-light-surface-container-low transition-colors whitespace-nowrap"
          >
            <Pencil className="w-4 h-4" aria-hidden="true" />
            <span>Edit</span>
          </button>
          <button
            type="button"
            onClick={() => setDeleteOpen(true)}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-[8px] bg-light-surface text-light-error border border-light-outline-variant font-body text-[14px] font-semibold hover:bg-light-error-container/50 transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
            <span>Delete</span>
          </button>
        </div>
      </div>

      {/* Two-Column Detail Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column */}
        <div className="lg:col-span-4 flex flex-col gap-6">
          <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
            <h2 className="font-headline text-[16px] font-semibold text-light-on-surface">
              Contact Profile
            </h2>
            <dl className="flex flex-col gap-3">
              <div className="flex flex-col gap-0.5">
                <dt className="font-body text-[12px] font-semibold text-light-on-surface-variant">
                  Email
                </dt>
                <dd className="font-body text-[14px] text-light-primary break-all">
                  {contact.email}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="font-body text-[12px] font-semibold text-light-on-surface-variant">
                  Phone
                </dt>
                <dd className="font-mono text-[13px] text-light-on-surface tabular-nums">
                  {contact.phone || '—'}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="font-body text-[12px] font-semibold text-light-on-surface-variant">
                  Location
                </dt>
                <dd className="font-body text-[14px] text-light-on-surface">
                  {contact.location || '—'}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="font-body text-[12px] font-semibold text-light-on-surface-variant">
                  Owner
                </dt>
                <dd className="font-body text-[14px] text-light-on-surface">
                  {ownerNames[contact.ownerId] || 'Assigned'}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="font-body text-[12px] font-semibold text-light-on-surface-variant">
                  Lead Source
                </dt>
                <dd className="font-body text-[14px] text-light-on-surface">
                  {contact.source} · {formatISTDate(contact.createdAt)}
                </dd>
              </div>
            </dl>
          </section>

          <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-headline text-[16px] font-semibold text-light-on-surface">
                Linked Company
              </h2>
              <Building2 className="w-4 h-4 text-light-on-surface-variant" aria-hidden="true" />
            </div>
            {company ? (
              <>
                <div className="flex flex-col gap-1">
                  <p className="font-body text-[14px] font-semibold text-light-on-surface">
                    {company.name}
                  </p>
                  <p className="font-body text-[12px] text-light-on-surface-variant">
                    {company.industry}
                    {company.employees ? ` · ${company.employees.toLocaleString('en-IN')} employees` : ''}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-3 border-t border-light-outline-variant">
                  <div>
                    <span className="font-body text-[12px] text-light-on-surface-variant block">
                      Annual Revenue
                    </span>
                    <span className="font-headline text-[14px] font-semibold text-light-on-surface tabular-nums">
                      {company.annualRevenue ? formatINR(company.annualRevenue) : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="font-body text-[12px] text-light-on-surface-variant block">
                      Account Tier
                    </span>
                    <span className="font-body text-[14px] font-semibold text-light-on-surface">
                      {company.tier}
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <p className="font-body text-[13px] text-light-on-surface-variant">
                {contact.companyName}
              </p>
            )}
          </section>

          <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-headline text-[16px] font-semibold text-light-on-surface">
                Linked Deals
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('deals')}
                className="font-body text-[12px] font-semibold text-light-primary hover:underline"
              >
                View board
              </button>
            </div>
            {deals.length === 0 ? (
              <p className="font-body text-[13px] text-light-on-surface-variant">
                No deals linked to this account yet.
              </p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {deals.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onNavigate('deals')}
                    className="text-left p-3 rounded-[8px] border border-light-outline-variant hover:border-light-primary transition-colors flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="font-body text-[13px] font-semibold text-light-on-surface truncate">
                        {d.title}
                      </span>
                      <StatusBadge status={d.stage} />
                    </div>
                    <div className="flex items-center justify-between text-[12px] text-light-on-surface-variant tabular-nums w-full">
                      <span
                        className={`font-headline text-[13px] font-semibold ${
                          d.stage === 'Won' ? 'text-success' : 'text-light-on-surface'
                        }`}
                      >
                        {formatINR(d.value)}
                      </span>
                      <span>Close: {formatISTDate(d.closeDate)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column */}
        <div className="lg:col-span-8 flex flex-col gap-6">
          <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
            <header className="flex items-center justify-between gap-2">
              <h2 className="font-headline text-[16px] font-semibold text-light-on-surface">
                Activity Timeline
              </h2>
              <span className="font-body text-[12px] text-light-on-surface-variant">
                Calls, emails, meetings, notes &amp; stage changes (IST)
              </span>
            </header>
            <ActivityTimeline
              relatedType="contact"
              relatedId={contact.id}
              relatedLabel={contact.name}
              activities={activities}
              ownerNames={ownerNames}
              onLogged={() => {
                load();
                onDataChanged();
              }}
            />
          </section>

          <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-headline text-[16px] font-semibold text-light-on-surface">
                Follow-up Tasks
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-info-container text-on-info-container font-body text-[12px] font-semibold tabular-nums">
                {openTasksCount} open
              </span>
            </div>

            {tasks.length === 0 ? (
              <p className="font-body text-[13px] text-light-on-surface-variant">
                No follow-ups assigned to this contact.
              </p>
            ) : (
              <div className="flex flex-col divide-y divide-light-outline-variant">
                {tasks.map((t) => (
                  <label key={t.id} className="py-2.5 flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={t.status === 'completed'}
                      onChange={() => toggleTask(t)}
                      className="mt-0.5 w-4 h-4 rounded-[4px] border-light-outline-variant text-light-primary focus:ring-light-primary"
                    />
                    <span className="flex flex-col gap-0.5">
                      <span
                        className={`font-body text-[13px] font-semibold ${
                          t.status === 'completed'
                            ? 'line-through text-light-on-surface-variant'
                            : 'text-light-on-surface'
                        }`}
                      >
                        {t.title}
                      </span>
                      <span className="font-body text-[11px] text-light-on-surface-variant tabular-nums">
                        {formatISTDateTime(t.dueAt)}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            )}

            <form
              onSubmit={handleAddTask}
              className="flex items-center gap-2 pt-2 border-t border-light-outline-variant"
            >
              <input
                type="text"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Quick follow-up task (due tomorrow IST)..."
                className="flex-1 min-w-0 px-3 py-1.5 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingTask || !taskTitle.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] border border-light-outline-variant font-body text-[13px] font-semibold text-light-on-surface hover:bg-light-surface-container-low disabled:opacity-50 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </form>
          </section>
        </div>
      </div>

      {/* Edit Contact Modal */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit Contact"
        subtitle={`Update details for ${contact.name}.`}
      >
        <form onSubmit={handleSaveEdit} noValidate className="flex flex-col gap-3.5">
          {editError && (
            <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {editError}
            </div>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">Full name *</span>
            <input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Email *</span>
              <input
                type="email"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Phone</span>
              <input
                type="tel"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">Company</span>
            <input
              type="text"
              value={editCompanyName}
              onChange={(e) => setEditCompanyName(e.target.value)}
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Role / Title</span>
              <input
                type="text"
                value={editRole}
                onChange={(e) => setEditRole(e.target.value)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Location</span>
              <input
                type="text"
                value={editLocation}
                onChange={(e) => setEditLocation(e.target.value)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">Source</span>
              <select
                value={editSource}
                onChange={(e) => setEditSource(e.target.value as LeadSource)}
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
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as LeadStatus)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                {LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditOpen(false)}
              className="px-4 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={editSaving}
              className="px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container disabled:opacity-60"
            >
              {editSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        title="Delete Contact"
        message={`Permanently delete "${contact.name}" (${contact.email})? This action cannot be undone.`}
        busy={deleting}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
}
