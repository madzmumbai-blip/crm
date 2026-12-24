import {
  ChevronLeft,
  ChevronRight,
  Download,
  Kanban,
  Plus,
  Search,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ActivityTimeline } from '../components/ActivityTimeline';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import { formatINR, formatISTDate, getISTDayKey } from '../lib/format';
import {
  DEAL_STAGES,
  type ActivityRecord,
  type CompanyRecord,
  type ContactRecord,
  type DealRecord,
  type DealStage,
  type RouteView,
  type UserRecord,
} from '../types/crm';

interface DealsViewProps {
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

type DealSortOption = 'updatedAt' | 'value-desc' | 'value-asc' | 'closeDate';

const STAGE_BADGE_STYLE: Record<DealStage, string> = {
  New: 'bg-light-surface-container text-light-on-surface-variant',
  Qualified: 'bg-info-container text-on-info-container',
  Proposal: 'bg-info-container text-on-info-container',
  Negotiation: 'bg-warning-container text-on-warning-container',
  Won: 'bg-success-container text-on-success-container',
  Lost: 'bg-light-error-container text-light-on-error-container',
};

export function DealsView({
  user,
  onNavigate,
  onDataChanged,
  refreshSignal,
}: DealsViewProps) {
  const [deals, setDeals] = useState<DealRecord[]>([]);
  const [ownerNames, setOwnerNames] = useState<Record<string, string>>({});
  const [owners, setOwners] = useState<OwnerOption[]>([]);
  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [draggedDealId, setDraggedDealId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<DealStage | null>(null);

  // Filters & sort
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<'all' | DealStage>('all');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<DealSortOption>('updatedAt');

  // Create drawer
  const [createOpen, setCreateOpen] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formCompanyName, setFormCompanyName] = useState('');
  const [formValue, setFormValue] = useState('');
  const [formStage, setFormStage] = useState<DealStage>('New');
  const [formCloseDate, setFormCloseDate] = useState(() =>
    getISTDayKey(new Date(Date.now() + 14 * 86400000))
  );
  const [formOwnerId, setFormOwnerId] = useState(user.id);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // View / Edit drawer
  const [activeDeal, setActiveDeal] = useState<DealRecord | null>(null);
  const [activeContact, setActiveContact] = useState<ContactRecord | null>(null);
  const [activeActivities, setActiveActivities] = useState<ActivityRecord[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editValue, setEditValue] = useState('');
  const [editStage, setEditStage] = useState<DealStage>('New');
  const [editCloseDate, setEditCloseDate] = useState('');
  const [editOwnerId, setEditOwnerId] = useState(user.id);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<DealRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [dealsRes, ownersRes, companiesRes] = await Promise.all([
        apiRequest<{ items: DealRecord[]; ownerNames: Record<string, string> }>('/api/deals'),
        apiRequest<{ owners: OwnerOption[] }>('/api/owners'),
        apiRequest<{ items: CompanyRecord[] }>('/api/companies'),
      ]);
      setDeals(dealsRes.items || []);
      setOwnerNames(dealsRes.ownerNames || {});
      setOwners(ownersRes.owners || []);
      setCompanies(companiesRes.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load deals.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const loadDealDetail = useCallback(async (dealId: string) => {
    setLoadingDetail(true);
    setEditError(null);
    try {
      const res = await apiRequest<{
        deal: DealRecord;
        contact: ContactRecord | null;
        activities: ActivityRecord[];
        ownerNames: Record<string, string>;
      }>(`/api/deals/${dealId}`);
      const d = res.deal;
      setActiveDeal(d);
      setActiveContact(res.contact);
      setActiveActivities(res.activities || []);
      setOwnerNames((prev) => ({ ...prev, ...(res.ownerNames || {}) }));
      setEditTitle(d.title);
      setEditValue(String(d.value));
      setEditStage(d.stage);
      setEditCloseDate(d.closeDate);
      setEditOwnerId(d.ownerId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load deal details.');
      setActiveDeal(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  function openDealDrawer(deal: DealRecord) {
    setActiveDeal(deal);
    setEditTitle(deal.title);
    setEditValue(String(deal.value));
    setEditStage(deal.stage);
    setEditCloseDate(deal.closeDate);
    setEditOwnerId(deal.ownerId);
    setEditError(null);
    loadDealDetail(deal.id);
  }

  const filteredDeals = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = deals.filter((d) => {
      const matchQ =
        !q ||
        d.title.toLowerCase().includes(q) ||
        d.companyName.toLowerCase().includes(q);
      const matchStage = stageFilter === 'all' || d.stage === stageFilter;
      const matchOwner = ownerFilter === 'all' || d.ownerId === ownerFilter;
      return matchQ && matchStage && matchOwner;
    });

    return list.sort((a, b) => {
      if (sortBy === 'value-desc') return b.value - a.value;
      if (sortBy === 'value-asc') return a.value - b.value;
      if (sortBy === 'closeDate') return a.closeDate.localeCompare(b.closeDate);
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [deals, search, stageFilter, ownerFilter, sortBy]);

  const totalFilteredValue = filteredDeals.reduce((acc, d) => acc + d.value, 0);
  const visibleStages =
    stageFilter === 'all' ? DEAL_STAGES : DEAL_STAGES.filter((s) => s === stageFilter);

  async function moveDeal(dealId: string, nextStage: DealStage) {
    const current = deals.find((d) => d.id === dealId);
    if (!current || current.stage === nextStage) return;
    setDeals((prev) =>
      prev.map((d) => (d.id === dealId ? { ...d, stage: nextStage } : d))
    );
    try {
      await apiRequest(`/api/deals/${dealId}`, {
        method: 'PATCH',
        body: JSON.stringify({ stage: nextStage }),
      });
      await load();
      if (activeDeal?.id === dealId) {
        await loadDealDetail(dealId);
      }
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to move deal.');
      await load();
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/deals/${deleteTarget.id}`, { method: 'DELETE' });
      if (activeDeal?.id === deleteTarget.id) setActiveDeal(null);
      setDeleteTarget(null);
      await load();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete deal.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const numericVal = Number(formValue);
    if (formTitle.trim().length < 2) {
      setFormError('Enter a deal title.');
      return;
    }
    if (formCompanyName.trim().length < 2) {
      setFormError('Enter a company name.');
      return;
    }
    if (formValue.trim() === '' || !Number.isFinite(numericVal) || numericVal < 0) {
      setFormError('Enter a valid non-negative INR value.');
      return;
    }
    if (!formCloseDate) {
      setFormError('Choose an expected close date.');
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      await apiRequest('/api/deals', {
        method: 'POST',
        body: JSON.stringify({
          title: formTitle.trim(),
          companyName: formCompanyName.trim(),
          value: numericVal,
          stage: formStage,
          closeDate: formCloseDate,
          ownerId: formOwnerId,
        }),
      });
      setCreateOpen(false);
      setFormTitle('');
      setFormCompanyName('');
      setFormValue('');
      setFormStage('New');
      await load();
      onDataChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create deal.');
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdate(e: FormEvent) {
    e.preventDefault();
    if (!activeDeal) return;
    const numericVal = Number(editValue);
    if (editTitle.trim().length < 2) {
      setEditError('Deal title cannot be empty.');
      return;
    }
    if (editValue.trim() === '' || !Number.isFinite(numericVal) || numericVal < 0) {
      setEditError('Enter a valid non-negative INR value.');
      return;
    }
    if (!editCloseDate) {
      setEditError('Choose an expected close date.');
      return;
    }
    setEditError(null);
    setEditSaving(true);
    try {
      await apiRequest(`/api/deals/${activeDeal.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTitle.trim(),
          value: numericVal,
          stage: editStage,
          closeDate: editCloseDate,
          ...(user.role !== 'Sales' ? { ownerId: editOwnerId } : {}),
        }),
      });
      await Promise.all([load(), loadDealDetail(activeDeal.id)]);
      onDataChanged();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update deal.');
    } finally {
      setEditSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
            Deals Pipeline
          </h1>
          <p className="font-body text-[14px] text-light-on-surface-variant tabular-nums">
            {filteredDeals.length} {filteredDeals.length === 1 ? 'deal' : 'deals'} ·{' '}
            {formatINR(totalFilteredValue)} total value
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={filteredDeals.length === 0 || exporting}
            onClick={async () => {
              setExporting(true);
              setError(null);
              try {
                const params = new URLSearchParams();
                if (search.trim()) params.set('q', search.trim());
                if (stageFilter !== 'all') params.set('stage', stageFilter);
                if (ownerFilter !== 'all') params.set('ownerId', ownerFilter);
                params.set('sortBy', sortBy);
                await downloadAuthenticatedFile(
                  `/api/export/deals.xlsx?${params.toString()}`,
                  `meridian-deals-${getISTDayKey(new Date())}.xlsx`
                );
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to export deals.');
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
            onClick={() => {
              setFormOwnerId(user.id);
              setFormError(null);
              setCreateOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>New Deal</span>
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

      {/* Search, Filters & Sort Toolbar */}
      <section
        aria-label="Deal filters"
        className="bg-light-surface border border-light-outline-variant rounded-md p-4 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative flex items-center w-full sm:w-64">
            <span className="sr-only">Search deals</span>
            <Search
              className="w-4 h-4 text-light-on-surface-variant absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search deal or company..."
              className="w-full pl-9 pr-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <select
            aria-label="Filter by stage"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value as 'all' | DealStage)}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
          >
            <option value="all">Stage: All (6)</option>
            {DEAL_STAGES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          {user.role !== 'Sales' && (
            <select
              aria-label="Filter by owner"
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            >
              <option value="all">Owner: All</option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Sort deals"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as DealSortOption)}
            className="px-3 py-2 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
          >
            <option value="updatedAt">Sort: Recently Updated</option>
            <option value="value-desc">Sort: Highest Value</option>
            <option value="value-asc">Sort: Lowest Value</option>
            <option value="closeDate">Sort: Soonest Close</option>
          </select>
        </div>

        <span className="font-body text-[12px] text-light-on-surface-variant">
          Drag cards between columns or click a deal to edit &amp; log activity
        </span>
      </section>

      {loading ? (
        <div className="h-80 bg-light-surface border border-light-outline-variant rounded-md animate-pulse" />
      ) : (
        <div className="flex flex-col gap-4">
          {deals.length === 0 && (
            <EmptyState
              compact
              icon={Kanban}
              title="Your pipeline is empty"
              description="Add a deal in INR to track progress across New, Qualified, Proposal, Negotiation, Won, and Lost."
              actionLabel="Create First Deal"
              onAction={() => {
                setFormOwnerId(user.id);
                setCreateOpen(true);
              }}
            />
          )}

          {/* Kanban Board */}
          <section
            aria-label="Deals Kanban board"
            className="-mx-4 px-4 sm:mx-0 sm:px-0 overflow-x-auto pb-2 snap-x snap-mandatory sm:snap-none"
          >
            <div
              className={`gap-4 items-start ${
                visibleStages.length === 1
                  ? 'grid grid-cols-1 max-w-md'
                  : 'flex lg:grid lg:grid-cols-6 lg:min-w-[1140px]'
              }`}
            >
              {visibleStages.map((stage) => {
                const globalStageIdx = DEAL_STAGES.indexOf(stage);
                const colDeals = filteredDeals.filter((d) => d.stage === stage);
                const colSum = colDeals.reduce((sum, d) => sum + d.value, 0);
                const isOver = dragOverStage === stage;

                return (
                  <div
                    key={stage}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverStage(stage);
                    }}
                    onDragLeave={() => {
                      if (dragOverStage === stage) setDragOverStage(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverStage(null);
                      const id = draggedDealId || e.dataTransfer.getData('text/plain');
                      if (id) moveDeal(id, stage);
                      setDraggedDealId(null);
                    }}
                    className={`rounded-md p-3 border flex flex-col gap-3 transition-colors ${
                      visibleStages.length > 1
                        ? 'w-[82vw] max-w-[300px] shrink-0 snap-start lg:w-auto lg:max-w-none lg:shrink'
                        : ''
                    } ${
                      isOver
                        ? 'bg-light-surface-container border-light-primary'
                        : 'bg-light-surface-container-low border-light-outline-variant'
                    }`}
                  >
                    <header className="flex items-center justify-between gap-2 px-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <h2 className="font-headline text-[14px] font-semibold text-light-on-surface truncate">
                          {stage}
                        </h2>
                        <span
                          className={`px-2 py-0.5 rounded-full font-body text-[12px] font-semibold tabular-nums ${STAGE_BADGE_STYLE[stage]}`}
                        >
                          {colDeals.length}
                        </span>
                      </div>
                      <span
                        className={`font-body text-[12px] tabular-nums shrink-0 ${
                          stage === 'Won'
                            ? 'text-success font-semibold'
                            : 'text-light-on-surface-variant'
                        }`}
                      >
                        {formatINR(colSum)}
                      </span>
                    </header>

                    <div className="flex flex-col gap-2.5 min-h-[140px]">
                      {colDeals.length === 0 ? (
                        <div className="flex-1 min-h-[120px] rounded-[8px] border border-dashed border-light-outline-variant/80 flex items-center justify-center px-3 text-center">
                          <span className="font-body text-[12px] text-light-on-surface-variant">
                            {draggedDealId ? 'Drop here' : 'No deals'}
                          </span>
                        </div>
                      ) : (
                        colDeals.map((deal) => (
                          <article
                            key={deal.id}
                            draggable
                            onDragStart={(e) => {
                              setDraggedDealId(deal.id);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', deal.id);
                            }}
                            onDragEnd={() => {
                              setDraggedDealId(null);
                              setDragOverStage(null);
                            }}
                            onClick={(e) => {
                              if ((e.target as HTMLElement).closest('button')) return;
                              openDealDrawer(deal);
                            }}
                            className={`bg-light-surface border border-light-outline-variant rounded-[8px] p-3.5 hover:border-light-primary transition-colors cursor-grab active:cursor-grabbing ${
                              draggedDealId === deal.id ? 'opacity-50' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-1.5 mb-1">
                              <button
                                type="button"
                                onClick={() => openDealDrawer(deal)}
                                className="text-left font-body text-[14px] font-semibold text-light-on-surface hover:text-light-primary leading-snug"
                              >
                                {deal.title}
                              </button>
                              <div className="flex items-center shrink-0">
                                <button
                                  type="button"
                                  disabled={globalStageIdx === 0}
                                  aria-label={`Move ${deal.title} to previous stage`}
                                  onClick={() =>
                                    moveDeal(deal.id, DEAL_STAGES[globalStageIdx - 1])
                                  }
                                  className="w-6 h-6 rounded-[6px] flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low disabled:opacity-30"
                                >
                                  <ChevronLeft className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={globalStageIdx === DEAL_STAGES.length - 1}
                                  aria-label={`Move ${deal.title} to next stage`}
                                  onClick={() =>
                                    moveDeal(deal.id, DEAL_STAGES[globalStageIdx + 1])
                                  }
                                  className="w-6 h-6 rounded-[6px] flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low disabled:opacity-30"
                                >
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <p className="font-body text-[12px] text-light-on-surface-variant mb-1 truncate">
                              {deal.companyName}
                            </p>
                            <p className="font-body text-[11px] text-light-on-surface-variant mb-2.5 tabular-nums">
                              Close: {formatISTDate(deal.closeDate)}
                            </p>
                            <div className="flex items-center justify-between pt-2 border-t border-light-outline-variant gap-2">
                              <span
                                className={`font-headline text-[13px] font-semibold tabular-nums ${
                                  stage === 'Won'
                                    ? 'text-success'
                                    : stage === 'Lost'
                                    ? 'text-light-on-surface-variant'
                                    : 'text-light-on-surface'
                                }`}
                              >
                                {formatINR(deal.value)}
                              </span>
                              <div className="flex items-center gap-1 min-w-0">
                                <span className="font-body text-[11px] text-light-on-surface-variant truncate max-w-[82px]">
                                  {ownerNames[deal.ownerId] || 'Owner'}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Delete ${deal.title}`}
                                  onClick={() => setDeleteTarget(deal)}
                                  className="w-5 h-5 rounded flex items-center justify-center text-light-on-surface-variant hover:text-light-error shrink-0"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          </article>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* New Deal Slide-Over Drawer */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        variant="drawer"
        title="Create New Deal"
        subtitle="Add an opportunity in INR directly to a pipeline stage."
      >
        <form onSubmit={handleCreate} noValidate className="flex flex-col gap-4">
          {formError && (
            <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
              {formError}
            </div>
          )}

          <label className="flex flex-col gap-1.5">
            <span className="font-body text-[13px] font-semibold text-light-on-surface">
              Deal name *
            </span>
            <input
              type="text"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder="e.g. Annual Platform License"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-body text-[13px] font-semibold text-light-on-surface">
              Company *
            </span>
            <input
              type="text"
              list="crm-companies-datalist"
              value={formCompanyName}
              onChange={(e) => setFormCompanyName(e.target.value)}
              placeholder="e.g. Bharat Freight Systems"
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
            <datalist id="crm-companies-datalist">
              {companies.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="font-body text-[13px] font-semibold text-light-on-surface">
                Value (INR) *
              </span>
              <input
                type="number"
                min="0"
                step="100"
                value={formValue}
                onChange={(e) => setFormValue(e.target.value)}
                placeholder="250000"
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="font-body text-[13px] font-semibold text-light-on-surface">
                Stage
              </span>
              <select
                value={formStage}
                onChange={(e) => setFormStage(e.target.value as DealStage)}
                className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[14px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
              >
                {DEAL_STAGES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="font-body text-[13px] font-semibold text-light-on-surface">
              Expected close date *
            </span>
            <input
              type="date"
              value={formCloseDate}
              onChange={(e) => setFormCloseDate(e.target.value)}
              className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[14px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
            />
          </label>

          {user.role !== 'Sales' && owners.length > 0 && (
            <label className="flex flex-col gap-1.5">
              <span className="font-body text-[13px] font-semibold text-light-on-surface">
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

          <footer className="pt-4 mt-2 border-t border-light-outline-variant flex items-center justify-end gap-3">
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
              {saving ? 'Adding...' : 'Add to Pipeline'}
            </button>
          </footer>
        </form>
      </Modal>

      {/* View / Edit Deal Drawer */}
      <Modal
        open={Boolean(activeDeal)}
        onClose={() => setActiveDeal(null)}
        variant="drawer"
        title={activeDeal ? activeDeal.title : 'Deal Details'}
        subtitle={
          activeDeal
            ? `${activeDeal.companyName} · ${formatINR(activeDeal.value)}`
            : undefined
        }
      >
        {activeDeal && (
          <div className="flex flex-col gap-6">
            {activeContact && (
              <button
                type="button"
                onClick={() => {
                  setActiveDeal(null);
                  onNavigate('contact-detail', activeContact.id);
                }}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant hover:border-light-primary transition-colors text-left"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <UserIcon className="w-4 h-4 text-light-primary shrink-0" />
                  <div className="min-w-0">
                    <p className="font-body text-[13px] font-semibold text-light-on-surface truncate">
                      {activeContact.name}
                    </p>
                    <p className="font-body text-[11px] text-light-on-surface-variant truncate">
                      {activeContact.email}
                    </p>
                  </div>
                </div>
                <span className="font-body text-[12px] font-semibold text-light-primary shrink-0">
                  Open Contact
                </span>
              </button>
            )}

            <form onSubmit={handleUpdate} noValidate className="flex flex-col gap-3">
              {editError && (
                <div role="alert" className="px-3 py-2 rounded-[8px] bg-light-error-container text-light-on-error-container text-[13px]">
                  {editError}
                </div>
              )}

              <label className="flex flex-col gap-1">
                <span className="font-body text-[12px] font-semibold text-light-on-surface">
                  Deal title *
                </span>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Value (INR) *
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Stage
                  </span>
                  <select
                    value={editStage}
                    onChange={(e) => setEditStage(e.target.value as DealStage)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant bg-light-surface font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                  >
                    {DEAL_STAGES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-body text-[12px] font-semibold text-light-on-surface">
                    Close date *
                  </span>
                  <input
                    type="date"
                    value={editCloseDate}
                    onChange={(e) => setEditCloseDate(e.target.value)}
                    className="px-3 py-2 rounded-[8px] border border-light-outline-variant font-body text-[13px] tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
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
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(activeDeal)}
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

            <section className="pt-4 border-t border-light-outline-variant flex flex-col gap-3">
              <h3 className="font-headline text-[15px] font-semibold text-light-on-surface">
                Activity &amp; Stage Timeline
              </h3>
              {loadingDetail ? (
                <div className="h-24 bg-light-surface-container-low rounded-[8px] animate-pulse" />
              ) : (
                <ActivityTimeline
                  relatedType="deal"
                  relatedId={activeDeal.id}
                  relatedLabel={activeDeal.title}
                  activities={activeActivities}
                  ownerNames={ownerNames}
                  onLogged={() => {
                    loadDealDetail(activeDeal.id);
                    onDataChanged();
                  }}
                  compact
                />
              )}
            </section>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Deal"
        message={
          deleteTarget
            ? `Permanently delete "${deleteTarget.title}" (${formatINR(deleteTarget.value)})? This action cannot be undone.`
            : ''
        }
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
