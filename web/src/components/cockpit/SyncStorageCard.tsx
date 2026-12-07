'use client';

import { useState } from 'react';
import { useCaptureOutbox } from './useCaptureOutbox.ts';
import { filterVisibleStudies, filterVisibleImages } from '../../lib/ds-viewer/sync.ts';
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
  const [recycleBinOpen, setRecycleBinOpen] = useState(false);

  // Calculate deleted counts from props (avoid DB query for boolean index issue)
  const deletedStudiesCount = studies.filter(s => s.isDeleted).length;
  const deletedImagesCount = images.filter(i => i.isDeleted).length;

  const visibleStudies = studies.filter(s => !s.isDeleted);
  const visibleImages = images.filter(i => !i.isDeleted);

  const totalDeleted = deletedStudiesCount + deletedImagesCount;

  return (
    <div className="ds-glass ds-rim mt-4 rounded-2xl p-4 border border-white/10 bg-white/5">
      <div className="space-y-3">
        {/* Sync Status */}
        <div className="grid gap-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-clinical-muted">Estado de Sincronización</span>
            <span className="font-mono text-clinical-ink">
              {studies.length > 0 ? 'Sincronizado' : 'Sin estudios'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-clinical-muted">Estudios (activos)</span>
            <span className="font-mono text-clinical-ink">
              {studies.filter(s => !s.isDeleted).length}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-clinical-muted">Imágenes (activas)</span>
            <span className="font-mono text-clinical-ink">
              {images.filter(i => !i.isDeleted).length}
            </span>
          </div>
        </div>

        {/* Outbox Status */}
        {outbox && (
          <div className="pt-3 border-t border-white/10 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-clinical-muted">Cola de salida</span>
              <span className="font-mono text-clinical-ink">
                {outbox.syncing ? 'Sincronizando…' : `${outbox.pending} pendientes · ${outbox.failed} fallidas`}
              </span>
            </div>
            {(outbox.pending > 0 || outbox.failed > 0) && (
              <button
                type="button"
                onClick={outbox.onRetry}
                disabled={outbox.syncing}
                className="w-full rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-xs font-medium text-clinical-ink outline-none transition hover:bg-white/20 disabled:opacity-50"
              >
                Reintentar Sincronización
              </button>
            )}
          </div>
        )}

        {/* Recycle Bin */}
        {(() => {
          const totalDeleted = deletedStudiesCount + deletedImagesCount;
          if (totalDeleted === 0) return null;
          return (
            <div className="pt-3 border-t border-white/10">
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('open-recycle-bin'))}
                className="w-full flex items-center justify-between rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-sm font-medium text-clinical-ink outline-none transition hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-clinical-accent"
              >
                <span className="flex items-center gap-2">
                  <span className="text-xl">🗑</span>
                  <span className="font-medium">Papelera de Reciclaje</span>
                </span>
                <span className="rounded-full bg-rose-500/20 text-rose-400 px-2 py-0.5 text-[0.65rem] font-mono">
                  {deletedStudiesCount + deletedImagesCount}
                </span>
              </button>
            </div>
          )})()}
      </div>
    </div>
  );
}