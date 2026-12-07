'use client';

import type { ReactNode } from 'react';

export interface DrawerProps {
  side: 'left' | 'right';
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** Tablet/phone slide-over for the left and right cockpit panes. */
export default function Drawer({ side, open, title, onClose, children }: DrawerProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={title}>
      <button
        type="button"
        aria-label={`Cerrar ${title}`}
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-slate-950/60 backdrop-blur-sm"
      />
      <aside
        className={`ds-glass absolute inset-y-0 flex w-[min(22rem,88vw)] flex-col gap-3 overflow-y-auto p-4 ${
          side === 'left' ? 'left-0 rounded-r-2xl' : 'right-0 rounded-l-2xl'
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-clinical-ink">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Cerrar ${title}`}
            className="ds-rim rounded-lg px-2 py-1 text-xs text-clinical-muted outline-none hover:text-clinical-ink"
          >
            Cerrar
          </button>
        </div>
        {children}
      </aside>
    </div>
  );
}
