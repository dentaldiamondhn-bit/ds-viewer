'use client';

import { useState } from 'react';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { saveImageAnnotations } from '../../lib/ds-viewer/localFixtures.ts';
import { queueAnnotationSave } from '../../lib/ds-viewer/syncAnnotations.ts';
import { applyClinicalPreset, CLINICAL_PRESETS } from '../../lib/ds-viewer/clinicalPresets.ts';
import type { ClinicImage } from '../../lib/ds-viewer/types.ts';
import type { CockpitMode } from './Toolbar.actions.ts';

export interface FilterPresetsModalProps {
  image: ClinicImage;
  mode: CockpitMode;
  onClose: () => void;
  onPresetApplied?: (presetName: string) => void;
}

const BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none transition ' +
  'hover:bg-clinical-accent/10 focus-visible:ring-2 focus-visible:ring-clinical-accent';
const PRIMARY_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-white bg-clinical-accent outline-none transition ' +
  'hover:bg-clinical-accent/90 focus-visible:ring-2 focus-visible:ring-clinical-accent';

export default function FilterPresetsModal({
  image,
  mode,
  onClose,
  onPresetApplied,
}: FilterPresetsModalProps) {
  const [message, setMessage] = useState('');
  const [applying, setApplying] = useState(false);

  async function applyPreset(preset: typeof CLINICAL_PRESETS[number]): Promise<void> {
    if (applying) return;
    setApplying(true);
    setMessage('');
    try {
      const next = applyClinicalPreset(image.annotations, preset);
      const db = openViewerDb();
      if (mode === 'local') {
        await saveImageAnnotations(db, image.imageId, next);
      } else {
        await queueAnnotationSave(db, image.imageId, next);
      }
      setMessage(`Se aplicó «${preset.name}» — guardado en las anotaciones de esta imagen.`);
      onPresetApplied?.(preset.name);
    } catch (cause) {
      setMessage(
        `No se pudo aplicar el preestablecido — ${cause instanceof Error ? cause.message : 'error desconocido'}.`,
      );
    } finally {
      setApplying(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Filtros preestablecidos"
    >
      <div className="ds-glass ds-rim flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-3 py-2">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">Filtros Preestablecidos</h2>
            <p className="ds-floating-label">
              Preestablecidos clínicos no destructivos — aplicados solo al visor.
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

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
          <fieldset className="ds-rim rounded-lg p-3 border border-clinical-rim/30">
            <legend className="px-2 text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted">
              Preestablecido clínico
            </legend>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {CLINICAL_PRESETS.map(preset => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() => void applyPreset(preset)}
                  disabled={applying}
                  className={`flex flex-col items-center gap-1 rounded-lg border px-3 py-2 text-xs text-clinical-ink outline-none transition ${
                    applying
                      ? 'opacity-60 cursor-not-allowed'
                      : 'hover:bg-clinical-accent/10 hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent'
                  }`}
                >
                  <span className="font-semibold">{preset.name}</span>
                  <span className="text-[0.55rem] text-clinical-muted leading-none">
                    {`γ ${preset.gamma.toFixed(2)} · C ${preset.contrast.toFixed(2)} · B ${preset.brightness}`}{preset.clahe ? ' · CLAHE' : ''}{preset.sharpen ? ' · Nitidez' : ''}{preset.invert ? ' · Negativo' : ''}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>

          {message && (
            <p className="ds-floating-label mt-2 min-h-4" aria-live="polite">{message}</p>
          )}
        </div>

        <div className="border-t border-clinical-rim/30 px-3 py-2 flex items-center justify-between gap-2">
          <p className="ds-floating-label text-xs text-clinical-muted">
            El preestablecido se agrega a `annotations_json`; los bytes originales de la imagen no cambian.
          </p>
          <button type="button" onClick={onClose} disabled={applying} className={PRIMARY_CLASSES}>
            {applying ? 'Aplicando…' : 'Listo'}
          </button>
        </div>
      </div>
    </div>
  );
}
