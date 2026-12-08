'use client';

import type { ClinicStudy, ClinicImage } from '../../lib/ds-viewer/types.ts';

interface SyncStorageCardProps {
  studies: ClinicStudy[];
  images: ClinicImage[];
  outbox?: {
    pending: number;
    failed: number;
    syncing: boolean;
    onRetry: () => void;
  };
}

export default function SyncStorageCard({ studies, images, outbox }: SyncStorageCardProps) {
  const deletedStudiesCount = studies.filter(s => s.isDeleted).length;
  const deletedImagesCount = images.filter(i => i.isDeleted).length;
  const visibleStudies = studies.filter(s => !s.isDeleted);
  const visibleImages = images.filter(i => !i.isDeleted);
  const totalDeleted = deletedStudiesCount + deletedImagesCount;

  return (
    <div className="ds-glass ds-rim mt-4 rounded-2xl p-4 border border-white/10 bg-white/5">
      <div className="space-y-3">
        <div className="grid gap-2 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="whitespace-nowrap text-clinical-muted">Sincronización</span>
            <span className="whitespace-nowrap font-mono text-clinical-ink">
              {studies.length > 0 ? 'Sincronizado' : 'Sin estudios'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="whitespace-nowrap text-clinical-muted">Estudios activos</span>
            <span className="font-mono text-clinical-ink">{visibleStudies.length}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="whitespace-nowrap text-clinical-muted">Imágenes activas</span>
            <span className="font-mono text-clinical-ink">{visibleImages.length}</span>
          </div>
        </div>

        {outbox && (
          <div className="space-y-2 border-t border-white/10 pt-3">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="whitespace-nowrap text-clinical-muted">Cola</span>
              <span className="whitespace-nowrap font-mono text-clinical-ink">
                {outbox.syncing ? 'Sincronizando…' : `${outbox.pending} en cola · ${outbox.failed} fallidas`}
              </span>
            </div>
            {(outbox.pending > 0 || outbox.failed > 0) && (
              <button
                type="button"
                onClick={outbox.onRetry}
                disabled={outbox.syncing}
                className="w-full rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-xs font-medium text-clinical-ink outline-none transition hover:bg-white/20 disabled:opacity-50"
              >
                Reintentar sincronización
              </button>
            )}
          </div>
        )}

        {totalDeleted > 0 && (
          <div className="border-t border-white/10 pt-3">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('open-recycle-bin'))}
              className="flex w-full items-center justify-between rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-clinical-ink outline-none transition hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-clinical-accent"
            >
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className="text-base">🗑</span>
                <span className="whitespace-nowrap">Papelera ({totalDeleted})</span>
              </span>
              <span className="rounded-full bg-rose-500/20 px-2 py-0.5 font-mono text-[0.65rem] text-rose-400">
                {totalDeleted}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
