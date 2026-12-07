'use client';

import { useState } from 'react';
import { openViewerDb, softDeleteStudy, type CaptureOutboxRecord } from '../../lib/ds-viewer/db.ts';
import { requestCaptureOutboxDrain } from '../../lib/ds-viewer/captureSync.ts';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import type { CockpitMode } from './Toolbar.actions.ts';

export interface DeleteStudyModalProps {
  study: ClinicStudy;
  images: readonly ClinicImage[];
  mode: CockpitMode;
  onClose: () => void;
  onStudyDeleted: () => void;
}

const BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none transition ' +
  'hover:bg-clinical-accent/10 focus-visible:ring-2 focus-visible:ring-clinical-accent';
const PRIMARY_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-white bg-clinical-accent outline-none transition ' +
  'hover:bg-clinical-accent/90 focus-visible:ring-2 focus-visible:ring-clinical-accent';

export default function DeleteStudyModal({
  study,
  images,
  mode,
  onClose,
  onStudyDeleted,
}: DeleteStudyModalProps) {
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  const legacyImageIds = images.map(image => image.legacyImageId).filter((id): id is number => Number.isFinite(id));

  async function performSoftDelete(): Promise<void> {
    const db = openViewerDb();

    try {
      // Local Dexie mirror first: study + all its images are soft-deleted.
      await softDeleteStudy(db, study.studyId);

      if (mode === 'remote') {
        const now = Date.now();

        // If the study was created locally and never synced (no remoteId),
        // cancel its pending study-create outbox job instead of queueing a
        // study-delete for a nonexistent remote row.
        if (!study.remoteId) {
          await db.syncOutbox.delete(`study-create:${study.studyId}`);
        } else {
          // Queue a study-delete job so the study is marked is_deleted on Supabase.
          const studyJob: CaptureOutboxRecord = {
            id: `study-delete:${study.studyId}`,
            kind: 'study-delete',
            imageId: undefined,
            study,
            status: 'queued',
            attempts: 0,
            nextAttemptAt: now,
            lastError: null,
            createdAt: now,
            updatedAt: now,
          };
          await db.syncOutbox.put(studyJob);
        }

        // Queue image soft-delete jobs for synced images only.
        for (const image of images) {
          if (image.remoteId) {
            const imageJob: CaptureOutboxRecord = {
              id: `image-delete:${image.imageId}`,
              kind: 'soft-delete',
              imageId: image.imageId,
              study,
              status: 'queued',
              attempts: 0,
              nextAttemptAt: now,
              lastError: null,
              createdAt: now,
              updatedAt: now,
            };
            await db.syncOutbox.put(imageJob);
          }
        }

        void requestCaptureOutboxDrain();
      }

      setSaving(false);
      setMessage(
        mode === 'remote'
          ? 'Estudio e imágenes eliminados localmente; en cola para sincronizar.'
          : 'Estudio e imágenes eliminados localmente.',
      );
      onStudyDeleted();
    } catch (cause) {
      setSaving(false);
      setMessage(`No se pudo eliminar el estudio — ${cause instanceof Error ? cause.message : 'error desconocido'}.`);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Eliminar estudio"
    >
      <div className="ds-glass ds-rim flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-3 py-2">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">Eliminar Estudio</h2>
            <p className="ds-floating-label">
              {study.patientName || study.patientNo} · {images.length} {images.length === 1 ? 'imagen' : 'imágenes'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ds-rim rounded-lg px-3 py-1 text-xs text-clinical-ink outline-none hover:border-clinical-accent"
          >
            Cancelar
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
          {!confirmed ? (
            <>
              <p className="text-xs text-clinical-ink">
                Esto elimina lógicamente el estudio y sus {images.length} imágenes
                al establecer `is_deleted = true` en el espejo local y en Supabase
                `dental_studies` / `dental_images`.
              </p>
              <p className="text-xs text-clinical-ink">
                No se elimina ninguna fila de `patients` y no se quitan bytes de
                imagen del almacenamiento.
              </p>
              <div className="mt-4 rounded-lg bg-clinical-surface/40 p-3 text-xs text-clinical-muted">
                <div><strong>Estudio:</strong> {study.sDescription || '—'}</div>
                <div><strong>Paciente:</strong> {study.patientName || study.patientNo}</div>
                <div><strong>Imágenes a eliminar lógicamente:</strong> {images.length}</div>
              </div>
              <div className="mt-4 flex items-center gap-2">
                <input
                  id="confirm-delete"
                  type="checkbox"
                  checked={confirmed}
                  onChange={event => setConfirmed(event.target.checked)}
                  className="accent-clinical-accent h-4 w-4"
                />
                <label htmlFor="confirm-delete" className="text-xs text-clinical-ink ml-1">
                  Confirmo, eliminar lógicamente este estudio
                </label>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-clinical-ink">Eliminando lógicamente… no se puede deshacer desde esta vista.</p>
              {message && <p className="ds-floating-label mt-2 min-h-4" aria-live="polite">{message}</p>}
            </>
          )}
        </div>

        <div className="border-t border-clinical-rim/30 px-3 py-2 flex items-center justify-between gap-2">
          <p className="ds-floating-label text-xs text-clinical-muted">
            Solo borrado lógico — escribe `is_deleted = true` en `dental_studies` /
            `dental_images`, nunca en `patients`.
          </p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} disabled={saving} className={BUTTON_CLASSES}>
              Cancelar
            </button>
            <button
              type="button"
              onClick={performSoftDelete}
              disabled={saving || !confirmed}
              className={PRIMARY_CLASSES}
            >
              {saving ? 'Eliminando…' : 'Eliminar estudio'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
