import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryAction?: ReactNode;
  compact?: boolean;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryAction,
  compact = false,
}: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center bg-light-surface border border-light-outline-variant rounded-md ${
        compact ? 'px-5 py-8 gap-2.5' : 'px-6 py-14 gap-3.5'
      }`}
    >
      <span
        className={`${
          compact ? 'w-10 h-10' : 'w-12 h-12'
        } rounded-md bg-light-surface-container-low text-light-primary border border-light-outline-variant flex items-center justify-center`}
      >
        <Icon className={compact ? 'w-5 h-5' : 'w-6 h-6'} aria-hidden="true" />
      </span>
      <div className="flex flex-col gap-1 max-w-md">
        <h3 className="font-headline text-[16px] leading-[24px] font-semibold text-light-on-surface">
          {title}
        </h3>
        <p className="font-body text-[14px] leading-[20px] text-light-on-surface-variant">
          {description}
        </p>
      </div>
      {(actionLabel || secondaryAction) && (
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors whitespace-nowrap"
            >
              {actionLabel}
            </button>
          )}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}
