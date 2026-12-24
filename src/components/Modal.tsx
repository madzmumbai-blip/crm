import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  variant?: 'dialog' | 'drawer';
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  variant = 'dialog',
  children,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  if (variant === 'drawer') {
    return (
      <div
        className="fixed inset-0 z-50 bg-light-on-surface/40 flex justify-end"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="w-full max-w-md bg-light-surface border-l border-light-outline-variant h-full flex flex-col justify-between overflow-y-auto p-4 sm:p-6 gap-6"
        >
          <div className="flex flex-col gap-5">
            <header className="flex items-start justify-between gap-3 pb-4 border-b border-light-outline-variant">
              <div className="flex flex-col gap-0.5">
                <h2 className="font-headline text-[20px] leading-[28px] font-semibold text-light-on-surface">
                  {title}
                </h2>
                {subtitle && (
                  <p className="font-body text-[13px] leading-[18px] text-light-on-surface-variant">
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close drawer"
                className="w-8 h-8 rounded-[8px] flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </header>
            {children}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-light-on-surface/40 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md bg-light-surface border border-light-outline-variant rounded-md p-4 sm:p-6 flex flex-col gap-4 max-h-[90vh] overflow-y-auto"
      >
        <header className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-[20px] leading-[28px] font-semibold text-light-on-surface">
              {title}
            </h2>
            {subtitle && (
              <p className="font-body text-[13px] leading-[18px] text-light-on-surface-variant">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
