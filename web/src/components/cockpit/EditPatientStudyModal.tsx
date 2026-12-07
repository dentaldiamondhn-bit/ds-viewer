'use client';

import { useState } from 'react';
import { openViewerDb, type CaptureOutboxRecord } from '../../lib/ds-viewer/db.ts';
import { requestCaptureOutboxDrain } from '../../lib/ds-viewer/captureSync.ts';
import type { ClinicStudy } from '../../lib/ds-viewer/types.ts';
import type { CockpitMode } from './Toolbar.actions.ts';
import DentalSeriesSelector, { seriesLabel } from './DentalSeriesSelector.tsx';

export interface EditPatientStudyModalProps {
  study: ClinicStudy;
  mode: CockpitMode;
  onClose: () => void;
  onStudyUpdated: (study: ClinicStudy) => void;
}

const BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none transition ' +
  'hover:bg-clinical-accent/10 focus-visible:ring-2 focus-visible:ring-clinical-accent';
const PRIMARY_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-white bg-clinical-accent outline-none transition ' +
  'hover:bg-clinical-accent/90 focus-visible:ring-2 focus-visible:ring-clinical-accent';

export default function EditPatientStudyModal({
  study,
  mode,
  onClose,
  onStudyUpdated,
}: EditPatientStudyModalProps) {
  const [patientNo, setPatientNo] = useState(study.patientNo);
  const [patientName, setPatientName] = useState(study.patientName);
  const [sDescription, setSDescription] = useState(study.sDescription);
  const [sComments, setSComments] = useState(study.sComments);
  const [sAlignment, setSAlignment] = useState(study.sAlignment);
  const [lastAutoFilledLabel, setLastAutoFilledLabel] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  async function saveStudy(): Promise<void> {
    const next: ClinicStudy = {
      ...study,
      patientNo,
      patientName,
      sDescription,
      sComments,
      sAlignment,
      pendingSync: true,
      syncStatus: 'pending',
    };

    const db = openViewerDb();
    await db.studies.put(next);

    // Queue a durable outbox job so the study edit is upserted to Supabase
    // even if the network is unavailable right now.
    if (mode === 'remote') {
      const now = Date.now();
      const job: CaptureOutboxRecord = {
        id: `study-update:${next.studyId}`,
        kind: 'study-update',
        imageId: undefined,
        study: next,
        status: 'queued',
        attempts: 0,
        nextAttemptAt: now,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };
      await db.syncOutbox.put(job);
      void requestCaptureOutboxDrain();
    }

    setSaving(false);
    setMessage(
      mode === 'remote'
        ? 'Estudio actualizado localmente; en cola para sincronizar.'
        : 'Estudio actualizado localmente.',
    );
    onStudyUpdated(next);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setMessage('');
    void saveStudy();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Editar paciente / estudio"
    >
      <div className="ds-glass ds-rim flex max-h-full w-full max-w-2xl flex-col overflow-hidden overflow-x-hidden rounded-2xl p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-3 py-2">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">Editar Paciente / Estudio</h2>
            <p className="ds-floating-label">
              {study.patientName || study.patientNo} · {mode === 'local' ? 'Modo local de prueba' : 'Estación sincronizada'}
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

        <div className="min-h-0 flex-1 overflow-y-auto p-2 sm:p-3 space-y-3">
          <fieldset className="ds-rim rounded-lg p-2 border border-clinical-rim/30">
            <legend className="px-2 text-[0.6rem] font-semibold uppercase tracking-widest text-clinical-muted">
              Paciente
            </legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 grid gap-2">
              <div>
                <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                  ID de Paciente
                </label>
                <input
                  type="text"
                  value={patientNo}
                  onChange={event => setPatientNo(event.target.value)}
                  className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                />
              </div>
              <div>
                <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                  Nombre del paciente
                </label>
                <input
                  type="text"
                  value={patientName}
                  onChange={event => setPatientName(event.target.value)}
                  className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                />
              </div>
            </div>
          </fieldset>

          <fieldset className="ds-rim rounded-lg p-2 border border-clinical-rim/30">
            <legend className="px-2 text-[0.6rem] font-semibold uppercase tracking-widest text-clinical-muted">
              Estudio
            </legend>
            <div className="mt-2 space-y-2">
              <div>
                <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                  Plantilla de diseño (SAlignment)
                </label>
                <DentalSeriesSelector
                  value={sAlignment}
                  onChange={(nextAlignment, label) => {
                    setSAlignment(nextAlignment);
                    const isAutoFillable =
                      !sDescription ||
                      sDescription === lastAutoFilledLabel ||
                      sDescription === seriesLabel(sAlignment);
                    if (isAutoFillable) {
                      setSDescription(label);
                      setLastAutoFilledLabel(label);
                    }
                  }}
                />
              </div>
              <div>
                <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                  Descripción
                </label>
                <input
                  type="text"
                  value={sDescription}
                  onChange={event => {
                    setSDescription(event.target.value);
                    if (event.target.value !== lastAutoFilledLabel) {
                      setLastAutoFilledLabel(null);
                    }
                  }}
                  className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                />
              </div>
              <div>
                <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                  Comentarios
                </label>
                <textarea
                  value={sComments}
                  onChange={event => setSComments(event.target.value)}
                  rows={2}
                  className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                />
              </div>
            </div>
          </fieldset>

          {message && (
            <p className="ds-floating-label mt-2 min-h-4" aria-live="polite">{message}</p>
          )}
        </div>

        <div className="border-t border-white/10 px-3 py-2 flex items-center justify-between gap-2">
          <p className="ds-floating-label text-xs text-clinical-muted">
            Escribe solo en Dexie local y `dental_studies` — nunca en `patients`.
          </p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} disabled={saving} className={BUTTON_CLASSES}>
              Cancelar
            </button>
            <button type="button" onClick={handleSubmit} disabled={saving} className={PRIMARY_CLASSES}>
              {saving ? 'Guardando…' : 'Guardar cambios'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
