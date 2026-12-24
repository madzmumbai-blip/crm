import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationProps {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}

export function Pagination({
  page,
  pageSize,
  totalItems,
  onPageChange,
  onPageSizeChange,
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-light-surface-container-low border-t border-light-outline-variant">
      <div className="flex items-center gap-3 text-[12px] text-light-on-surface-variant tabular-nums">
        <span>
          Showing {start}–{end} of {totalItems}
        </span>
        <label className="inline-flex items-center gap-1.5">
          <span>Rows</span>
          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(e) => {
              onPageSizeChange(Number(e.target.value));
              onPageChange(1);
            }}
            className="px-2 py-1 rounded-[6px] bg-light-surface border border-light-outline-variant text-[12px] text-light-on-surface focus:border-light-primary focus:outline-none"
          >
            <option value={5}>5</option>
            <option value={10}>10</option>
            <option value={25}>25</option>
            <option value={50}>50</option>
          </select>
        </label>
      </div>

      <div className="flex items-center gap-2">
        <span className="font-body text-[12px] text-light-on-surface-variant tabular-nums">
          Page {safePage} of {totalPages}
        </span>
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Previous page"
          className="inline-flex items-center justify-center w-8 h-8 rounded-[6px] bg-light-surface border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container disabled:opacity-40 transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Next page"
          className="inline-flex items-center justify-center w-8 h-8 rounded-[6px] bg-light-surface border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container disabled:opacity-40 transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

interface SortButtonProps {
  label: string;
  active: boolean;
  direction: 'asc' | 'desc';
  onClick: () => void;
  align?: 'left' | 'right';
}

export function SortButton({
  label,
  active,
  direction,
  onClick,
  align = 'left',
}: SortButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1 font-body text-[12px] font-semibold transition-colors whitespace-nowrap ${
        active ? 'text-light-primary' : 'text-light-on-surface-variant hover:text-light-on-surface'
      } ${align === 'right' ? 'ml-auto flex-row-reverse' : ''}`}
    >
      <span>{label}</span>
      {!active ? (
        <ArrowUpDown className="w-3 h-3 opacity-60" aria-hidden="true" />
      ) : direction === 'asc' ? (
        <ArrowUp className="w-3 h-3" aria-hidden="true" />
      ) : (
        <ArrowDown className="w-3 h-3" aria-hidden="true" />
      )}
    </button>
  );
}
