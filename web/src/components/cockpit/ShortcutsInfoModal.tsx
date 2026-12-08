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
  { key: 'F1', label: 'Abrir Atajos e Información' },
  { key: 'F / Ctrl+F', label: 'Buscar estudios (búsqueda de la barra)' },
  { key: 'N', label: 'Nuevo Paciente / Estudio' },
  { key: 'E', label: 'Editar Paciente / Estudio' },
  { key: 'Delete', label: 'Eliminar Estudio (borrado lógico)' },
  { key: 'P', label: 'Pretratamiento / abrir editor' },
  { key: 'R', label: 'Restablecer vista' },
  { key: 'O', label: 'Girar radiografía 90°' },
  { key: 'Z / Shift+Z', label: 'Alejar / Acercar' },
  { key: 'Escape', label: 'Cerrar diálogo o panel abierto' },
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
      aria-label="Atajos e información"
    >
      <div className="ds-glass ds-rim flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-3 py-2">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">Atajos e Información</h2>
            <p className="ds-floating-label">
              Referencia de teclado y diagnóstico de la estación de trabajo
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ds-rim rounded-lg px-3 py-1 text-xs text-clinical-ink outline-none hover:border-clinical-accent"
          >
            Cerrar
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 space-y-6">
          <section>
            <h3 className="text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted mb-3">
              Atajos de teclado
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
              Diagnóstico en vivo
            </h3>
            <div className="space-y-2">
              {loading ? (
                <p className="text-xs text-clinical-muted">Cargando diagnóstico…</p>
              ) : diagnostics === null ? (
                <p className="text-xs text-clinical-muted">Diagnóstico no disponible.</p>
              ) : (
                <>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Estudios (Dexie)</span>
                    <span className="font-mono text-clinical-ink">{diagnostics.studies}</span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Imágenes (Dexie)</span>
                    <span className="font-mono text-clinical-ink">{diagnostics.images}</span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Blobs de captura (Dexie)</span>
                    <span className="font-mono text-clinical-ink">{diagnostics.blobs}</span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Cola de salida pendiente</span>
                    <span className={`font-mono text-xs ${diagnostics.pending > 0 ? 'text-amber-400' : 'text-clinical-ink'}`}>
                      {diagnostics.pending}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Cola de salida fallida</span>
                    <span className={`font-mono text-xs ${diagnostics.failed > 0 ? 'text-rose-400' : 'text-clinical-ink'}`}>
                      {diagnostics.failed}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                    <span className="text-clinical-muted">Cliente Supabase</span>
                    <span className={`font-mono text-xs ${diagnostics.supabase === 'configured' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {diagnostics.supabase === 'configured' ? 'Configurado' : 'No configurado'}
                    </span>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>

        <div className="border-t border-clinical-rim/30 px-3 py-2 flex items-center justify-between gap-2">
          <p className="ds-floating-label text-xs text-clinical-muted">
            El diagnóstico solo lee el espejo local Dexie; Supabase se consulta únicamente a través
            del cliente dental autenticado por Clerk.
          </p>
          <button type="button" onClick={refresh} disabled={loading} className={BUTTON_CLASSES}>
            {loading ? 'Cargando…' : 'Actualizar'}
          </button>
        </div>
      </div>
    </div>
  );
}
