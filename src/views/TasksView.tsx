import { CheckSquare, Download, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { formatISTDateTime, getISTDayKey } from '../lib/format';
import type { TaskRecord, UserRecord } from '../types/crm';

interface TasksViewProps {
  user: UserRecord;
  onDataChanged: () => void;
  refreshSignal: number;
}

interface OwnerOption {
  id: string;
  name: string;
  role: string;
}

type TaskSortOption = 'dueAt-asc' | 'dueAt-desc' | 'title' | 'status';

function toISTDateAndTime(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return { date: getISTDayKey(new Date()), time: '15:00' };
  }
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const timeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const part = (list: Intl.DateTimeFormatPart[], type: string) =>
    list.find((p) => p.type === type)?.value || '00';
  return {
    date: `${part(dateParts, 'year')}-${part(dateParts, 'month')}-${part(dateParts, 'day')}`,
    time: `${part(timeParts, 'hour')}:${part(timeParts, 'minute')}`,
  };
}

export function TasksView({
  user,
  onDataChanged,
  refreshSignal,
}: TasksViewProps) {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [ownerNames, setOwnerNames] = useState<Record<string, string>>({});
  const [owners, setOwners] = useState<OwnerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [statusTab, setStatusTab] = useState<'all' | 'open' | 'completed'>('open');
  const [search, setSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<TaskSortOption>('dueAt-asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskRecord | null>(null);
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(() => getISTDayKey(new Date()));
  const [dueTime, setDueTime] = useState('15:00');
  const [status, setStatus] = useState<'open' | 'completed'>('open');
  const [relatedLabel, setRelatedLabel] = useState('');
  const [ownerId, setOwnerId] = useState(user.id);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<TaskRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [tasksRes, ownersRes] = await Promise.all([
        apiRequest<{ items: TaskRecord[]; ownerNames: Record<string, string> }>('/api/tasks'),
        apiRequest<{ owners: OwnerOption[] }>('/api/owners'),
      ]);
      setTasks(tasksRes.items || []);
      setOwnerNames(tasksRes.ownerNames || {});
      setOwners(ownersRes.owners || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load tasks.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  function openCreateModal() {
    setEditingTask(null);
    setTitle('');
    setDueDate(getISTDayKey(new Date()));
    setDueTime('15:00');
    setStatus('open');
    setRelatedLabel('');
    setOwnerId(user.id);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(task: TaskRecord) {
    const dt = toISTDateAndTime(task.dueAt);
    setEditingTask(task);
    setTitle(task.title);
    setDueDate(dt.date);
    setDueTime(dt.time);
    setStatus(task.status);
    setRelatedLabel(task.relatedLabel || '');
    setOwnerId(task.ownerId);
    setFormError(null);
    setModalOpen(true);
  }

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tasks.filter((t) => {
      const matchTab = statusTab === 'all' || t.status === statusTab;
      const matchQ =
        !q ||
        t.title.toLowerCase().includes(q) ||
        (t.relatedLabel || '').toLowerCase().includes(q);
      const matchOwner = ownerFilter === 'all' || t.ownerId === ownerFilter;
      return matchTab && matchQ && matchOwner;
    });

    return list.sort((a, b) => {
      if (sortBy === 'dueAt-desc') return b.dueAt.localeCompare(a.dueAt);
      if (sortBy === 'title') return a.title.toLowerCase().localeCompare(b.title.toLowerCase());
      if (sortBy === 'status') return a.status.localeCompare(b.status);
      return a.dueAt.localeCompare(b.dueAt);
    });
  }, [tasks, statusTab, search, ownerFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAndSorted.slice(start, start + pageSize);
  }, [filteredAndSorted, safePage, pageSize]);

  const openCount = tasks.filter((t) => t.status === 'open').length;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (title.trim().length < 2) {
      setFormError('Enter a task title.');
      return;
    }
    if (!dueDate || !dueTime) {
      setFormError('Select a due date and time (IST).');
      return;
    }
    const parsedDue = new Date(`${dueDate}T${dueTime}:00+05:30`);
    if (Number.isNaN(parsedDue.getTime())) {
      setFormError('Invalid due date or time.');
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      const isoDue = parsedDue.toISOString();
      if (editingTask) {
        await apiRequest(`/api/tasks/${editingTask.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: title.trim(),
            dueAt: isoDue,
            status,
            relatedLabel: relatedLabel.trim(),
            ...(user.role !== 'Sales' ? { ownerId } : {}),
          }),
        });
      } else {
        await apiRequest('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            dueAt: isoDue,
            relatedLabel: relatedLabel.trim() || undefined,
            ownerId,
          }),
        });
      }
      setModalOpen(false);
      await load();
      onDataChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save task.');
    } finally {
      setSaving(false);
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
      setError(err instanceof Error ? err.message : 'Failed to update task.');
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/tasks/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await load();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete task.');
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
            Tasks
          </h1>
          <p className="font-body text-[14px] text-light-on-surface-variant">
            Follow-ups and reminders scheduled in Asia/Kolkata (IST).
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
                params.set('tab', statusTab);
                if (ownerFilter !== 'all') params.set('ownerId', ownerFilter);
                params.set('sortBy', sortBy);
                await downloadAuthenticatedFile(
                  `/api/export/tasks.xlsx?${params.toString()}`,
                  `meridian-tasks-${getISTDayKey(new Date())}.xlsx`
                );
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to export tasks.');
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
            <span>Add Task</span>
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
          <div className="inline-flex items-center gap-1 p-1 bg-light-surface-container-low border border-light-outline-variant rounded-[8px]">
            {(['open', 'completed', 'all'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setStatusTab(tab);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-[6px] font-body text-[13px] font-semibold capitalize transition-colors ${
                  statusTab === tab
                    ? 'bg-light-surface text-light-on-surface border border-light-outline-variant'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <label className="relative flex items-center w-full sm:w-64">
            <span className="sr-only">Search tasks</span>
            <Search className="w-4 h-4 text-light-on-surface-variant absolute left-3 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search task or account..."
              className="w-full pl-9 pr-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          {user.role !== 'Sales' && (
            <select
              aria-label="Filter tasks by owner"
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

          <select
            aria-label="Sort tasks"
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as TaskSortOption);
              setPage(1);
            }}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
          >
            <option value="dueAt-asc">Sort: Due Soonest</option>
            <option value="dueAt-desc">Sort: Due Latest</option>
            <option value="title">Sort: Title (A–Z)</option>
            <option value="status">Sort: Status</option>
          </select>
        </div>

        <span className="font-body text-[12px] text-light-on-surface-variant tabular-nums">
          {openCount} open of {tasks.length} total
        </span>
      </section>

      {loading ? (
        <div className="h-56 bg-light-surface border border-light-outline-variant rounded-md animate-pulse" />
      ) : tasks.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title="No tasks scheduled"
          description="Create follow-up tasks with IST due times so nothing slips through the cracks."
          actionLabel="Create First Task"
          onAction={openCreateModal}
        />
      ) : filteredAndSorted.length === 0 ? (
        <EmptyState
          icon={Search}
          title={`No matching ${statusTab === 'all' ? '' : `${statusTab} `}tasks`}
          description="Try clearing your search, changing the owner filter, or switching tabs."
          actionLabel="Clear Filters"
          onAction={() => {
            setSearch('');
            setOwnerFilter('all');
            setStatusTab('all');
            setPage(1);
          }}
        />
      ) : (
        <div className="bg-light-surface border border-light-outline-variant rounded-md overflow-hidden">
          <div className="divide-y divide-light-outline-variant">
            {paginated.map((task) => (
              <div
                key={task.id}
                className="px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-light-surface-container-low transition-colors"
              >
                <label className="flex items-start gap-3 min-w-0 flex-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={task.status === 'completed'}
                    onChange={() => toggleTask(task)}
                    className="mt-1 w-4 h-4 rounded-[4px] border-light-outline-variant text-light-primary focus:ring-light-primary"
                  />
                  <span className="flex flex-col gap-0.5 min-w-0">
                    <span
                      className={`font-body text-[14px] font-semibold ${
                        task.status === 'completed'
                          ? 'line-through text-light-on-surface-variant'
                          : 'text-light-on-surface'
                      }`}
                    >
                      {task.title}
                    </span>
                    <span className="font-body text-[12px] text-light-on-surface-variant">
                      {task.relatedLabel ? `${task.relatedLabel} · ` : ''}
                      Owner: {ownerNames[task.ownerId] || 'Assigned'}
                    </span>
                  </span>
                </label>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[12px] text-light-on-surface-variant tabular-nums whitespace-nowrap mr-1">
                    {formatISTDateTime(task.dueAt)}
                  </span>
                  <button
                    type="button"
                    aria-label={`Edit ${task.title}`}
                    onClick={() => openEditModal(task)}
                    className="inline-flex items-center justify-center w-7 h-7 rounded-[6px] text-light-on-surface-variant hover:text-light-primary hover:bg-light-surface-container transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${task.title}`}
                    onClick={() => setDeleteTarget(task)}
                    className="inline-flex items-center justify-center w-7 h-7 rounded-[6px] text-light-on-surface-variant hover:text-light-error hover:bg-light-error-container/50 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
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
        title={editingTask ? 'Edit Task' : 'Add Task'}
        subtitle="Due date and time use Asia/Kolkata (IST)."
      >
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
          {formError && (
            <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {formError}
            </div>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Task title *
            </span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Send revised proposal quote"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Due date *
              </span>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Time (IST) *
              </span>
              <input
                type="time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>
          </div>
          {editingTask && (
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Status
              </span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'open' | 'completed')}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                <option value="open">Open</option>
                <option value="completed">Completed</option>
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-body text-[12px] font-semibold text-light-on-surface">
              Related account or deal (optional)
            </span>
            <input
              type="text"
              value={relatedLabel}
              onChange={(e) => setRelatedLabel(e.target.value)}
              placeholder="e.g. Deccan Logistics"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>
          {user.role !== 'Sales' && owners.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Owner
              </span>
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
              {saving ? 'Saving...' : editingTask ? 'Save Changes' : 'Save Task'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Task"
        message={
          deleteTarget
            ? `Permanently delete "${deleteTarget.title}"? This action cannot be undone.`
            : ''
        }
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
