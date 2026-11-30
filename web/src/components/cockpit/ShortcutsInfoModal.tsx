'use client';

import { useCallback, useEffect, useState } from 'react';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { captureQueueCounts } from '../../lib/ds-viewer/captureSync.ts';
import { createDentalClient } from '../../lib/ds-viewer/supabase.ts';

export interface ShortcutsInfoModalProps {
  onClose: () => void;
}

const BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-white bg-clinical-accent outline-none transition ' +
  'hover:bg-clinical-accent/90 focus-visible:ring-2 focus-visible:ring-clinical-accent';

const SHORTCUTS: Array<{ key: string; label: string }> = [
  { key: 'F1', label: 'Open Shortcuts & Info' },
  { key: 'F / Ctrl+F', label: 'Search studies (toolbar search)' },
  { key: 'N', label: 'New Patient / Study' },
  { key: 'E', label: 'Edit Patient / Study' },
  { key: 'Delete', label: 'Delete Study (soft-delete)' },
  { key: 'P', label: 'Pretreatment / open editor' },
  { key: 'R', label: 'Reset view' },
  { key: 'O', label: 'Rotate radiograph 90°' },
  { key: 'Z / Shift+Z', label: 'Zoom out / Zoom in' },
  { key: 'Escape', label: 'Close open dialog or panel' },
];

export default function ShortcutsInfoModal({ onClose }: ShortcutsInfoModalProps) {
  const [diagnostics, setDiagnostics] = useState<{
    studies: number;
    images: number;
    blobs: number;
    pending: number;
    failed: number;
    syncing: boolean;
    supabase: 'configured' | 'not-configured';
  } | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const db = openViewerDb();
      const [studies, images, blobs] = await Promise.all([
        db.studies.count(),
        db.images.count(),
        db.captureBlobs.count(),
      ]);
      const { pending, failed } = await captureQueueCounts(db);
      const client = createDentalClient();
      setDiagnostics({
        studies,
        images,
        blobs,
        pending,
        failed,
        syncing: pending + failed > 0,
        supabase: client ? 'configured' : 'not-configured',
      });
    } catch {
      // Diagnostics are best-effort; IndexedDB may be blocked.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Shortcuts & info"
    >
      <div className="ds-glass ds-rim flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-3 py-2">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">Shortcuts & Info</h2>
            <p className="ds-floating-label">
              Keyboard reference and live workstation diagnostics
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ds-rim rounded-lg px-3 py-1 text-xs text-clinical-ink outline-none hover:border-clinical-accent"
          >
            Close
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 space-y-6">
          <section>
            <h3 className="text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted mb-3">
              Keyboard shortcuts
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {SHORTCUTS.map(({ key, label }) => (
                <div key={key} className="flex items-center gap-3 px-2 py-1.5 rounded-lg border border-clinical-rim/30 bg-clinical-surface/50">
                  <span className="shrink-0 font-mono text-[0.6rem] text-clinical-accent bg-white/10 px-1.5 py-0.5 rounded border border-clinical-accent/30">
                    {key}
                  </span>
                  <span className="text-xs text-clinical-ink">{label}</span>
                </div>
              ))}
            </div>
          </section>

          <section>
            <h3 className="text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted mb-3">
              Live diagnostics
            </h3>
            <div className="space-y-2">
              {loading ? (
                <p className="text-xs text-clinical-muted">Loading diagnostics…</p>
              ) : diagnostics === null ? (
                <p className="text-xs text-clinical-muted">Diagnostics unavailable.</p>
              ) : (
                <>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Studies (Dexie)</span>
                    <span className="font-mono text-clinical-ink">{diagnostics.studies}</span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Images (Dexie)</span>
                    <span className="font-mono text-clinical-ink">{diagnostics.images}</span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Capture blobs (Dexie)</span>
                    <span className="font-mono text-clinical-ink">{diagnostics.blobs}</span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Outbox queued</span>
                    <span className={`font-mono text-xs ${diagnostics.pending > 0 ? 'text-amber-400' : 'text-clinical-ink'}`}>
                      {diagnostics.pending}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Outbox failed</span>
                    <span className={`font-mono text-xs ${diagnostics.failed > 0 ? 'text-rose-400' : 'text-clinical-ink'}`}>
                      {diagnostics.failed}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Supabase client</span>
                    <span className={`font-mono text-xs ${diagnostics.supabase === 'configured' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {diagnostics.supabase}
                    </span>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>

        <div className="border-t border-clinical-rim/30 px-3 py-2 flex items-center justify-between gap-2">
          <p className="ds-floating-label text-xs text-clinical-muted">
            Diagnostics read only from the local Dexie mirror; Supabase is contacted only through
            the Clerk-authenticated dental client.
          </p>
          <button type="button" onClick={refresh} disabled={loading} className={BUTTON_CLASSES}>
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>
    </div>
  );
}
