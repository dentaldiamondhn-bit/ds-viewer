'use client';

import { useCallback, useRef, useState } from 'react';
import { WIDTH, HEIGHT, type Frame16 } from '../../../../packages/handy-sensor/src/index.ts';
import type { Window } from '../../../../packages/handy-sensor/src/tonemap.ts';
import {
  type ClinicalCaptureResult,
  type PreviewSliders,
} from '../../lib/ds-viewer/sensorAdapter.ts';
import { saveCapturedRadiograph } from '../../lib/ds-viewer/localCapture.ts';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import type { ClinicStudy } from '../../lib/ds-viewer/types.ts';
import type { CockpitMode } from './Toolbar.actions.ts';

export interface ScanPanoramaModalProps {
  study: ClinicStudy | null;
  mode: CockpitMode;
  onClose: () => void;
  onSaved?: (count: number) => void;
}

const DEFAULT_SLIDERS: PreviewSliders = { f34: 73, f38: 1488, gamma: 0.8 };
const DEFAULT_WINDOW: Window = {
  f34: 73,
  f38: 1488,
  threshold: 3840,
  cumulativeBelow: 0,
  cumulativeAbove: 0,
};

const ALIGNMENT_TEMPLATES = [
  { code: 2, label: '1 row, 2 columns' },
  { code: 4, label: '2 rows, 2 columns' },
  { code: 5, label: '1 upper, 4 below' },
  { code: 6, label: '1 row, 4 columns' },
  { code: 18, label: '18 pictures (FMX)' },
  { code: 20, label: '4 rows, 5 columns' },
];

const BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none transition ' +
  'hover:bg-clinical-accent/10 focus-visible:ring-2 focus-visible:ring-clinical-accent';
const PRIMARY_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-white bg-clinical-accent outline-none transition ' +
  'hover:bg-clinical-accent/90 focus-visible:ring-2 focus-visible:ring-clinical-accent';

function toCorrectedFrame(gray: Uint8ClampedArray): Frame16 {
  const corrected = new Uint16Array(gray.length);
  for (let i = 0; i < gray.length; i++) corrected[i] = gray[i]! * 16;
  return corrected;
}

function synthesizeResult(gray: Uint8ClampedArray, sliders: PreviewSliders): ClinicalCaptureResult {
  const corrected = toCorrectedFrame(gray);
  return {
    wire: new Uint8Array(0),
    decoded: {
      unpacked: corrected.slice(),
      corrected,
      windowed: Uint8Array.from(gray),
      tonemapped: Uint8Array.from(gray),
      window: DEFAULT_WINDOW,
    },
    luma8: Uint8Array.from(gray),
    mode: 'immediate',
    sliders,
    calibrationApplied: false,
  };
}

async function imageToLuma(file: File): Promise<Uint8ClampedArray> {
  const arrayBuffer = await file.arrayBuffer();
  const bitmap = await createImageBitmap(new Blob([arrayBuffer]));
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');
  ctx.drawImage(bitmap, 0, 0);
  const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  const gray = new Uint8ClampedArray(bitmap.width * bitmap.height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = Math.round(
      0.299 * imageData.data[p]! + 0.587 * imageData.data[p + 1]! + 0.114 * imageData.data[p + 2]!,
    );
  }
  // Resize to the canonical 1200x1600 sensor frame for storage.
  const fitCanvas = document.createElement('canvas');
  fitCanvas.width = WIDTH;
  fitCanvas.height = HEIGHT;
  const fitCtx = fitCanvas.getContext('2d');
  if (!fitCtx) throw new Error('Fit canvas context unavailable');
  fitCtx.drawImage(canvas, 0, 0, WIDTH, HEIGHT);
  const fitGray = new Uint8ClampedArray(WIDTH * HEIGHT);
  const fitData = fitCtx.getImageData(0, 0, WIDTH, HEIGHT).data;
  for (let i = 0; i < WIDTH * HEIGHT; i++) fitGray[i] = fitData[i * 4]!;
  return fitGray;
}

export default function ScanPanoramaModal({
  study,
  mode,
  onClose,
  onSaved,
}: ScanPanoramaModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [sAlignment, setSAlignment] = useState(String(ALIGNMENT_TEMPLATES[0].code));
  const [tLocationRaw, setTLocationRaw] = useState('');
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState(0);
  const [message, setMessage] = useState('');

  const pickFiles = () => fileInputRef.current?.click();

  const handleFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const next = event.target.files ? Array.from(event.target.files) : [];
    setFiles(next);
    setMessage('');
  };

  const removeFile = (index: number) => {
    setFiles(current => current.filter((_, i) => i !== index));
  };

  const clear = () => {
    setFiles([]);
    setMessage('');
    setImported(0);
    fileInputRef.current!.value = '';
  };

  const runImport = useCallback(async () => {
    if (!study) return;
    if (files.length === 0) return;
    setImporting(true);
    setImported(0);
    setMessage('');
    try {
      const db = openViewerDb();
      let count = 0;
      for (const file of files) {
        try {
          const gray = await imageToLuma(file);
          const result = synthesizeResult(gray, DEFAULT_SLIDERS);
          const images = await db.images.where('studyId').equals(study.studyId).toArray();
          const saved = await saveCapturedRadiograph(db, {
            study,
            existingImages: images,
            result,
            sliders: DEFAULT_SLIDERS,
            invert: false,
            targetSlot: undefined,
          });
          // Tag panoramic/scan alignment and tooth location on the image.
          await db.images.update(saved.imageId, {
            iComments: `SCAN/Panorama · sAlignment ${sAlignment}${tLocationRaw ? ` · teeth ${tLocationRaw}` : ''}`,
            tLocationRaw,
          });
          count++;
          setImported(count);
        } catch (cause) {
          setMessage(prev =>
            prev
              ? `${prev}\n${file.name}: ${cause instanceof Error ? cause.message : 'failed'}`
              : `${file.name}: ${cause instanceof Error ? cause.message : 'failed'}`,
          );
        }
      }
      setMessage(
        count === files.length
          ? `Imported ${count} radiograph(s) into the study.`
          : `Imported ${count} of ${files.length} radiograph(s).`,
      );
      onSaved?.(count);
    } catch (cause) {
      setMessage(`Import failed — ${cause instanceof Error ? cause.message : 'unknown error'}.`);
    } finally {
      setImporting(false);
    }
  }, [files, study, sAlignment, tLocationRaw, onSaved]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="SCAN / Panorama import"
    >
      <div className="ds-glass ds-rim flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-3 py-2">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">SCAN / Panorama</h2>
            <p className="ds-floating-label">
              Multi-file radiograph import · {mode === 'local' ? 'Local fixture mode' : 'Clinical mode'}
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

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
          {!study && (
            <p className="text-xs text-clinical-ink">
              Select a patient study before importing so images have a study to save into.
            </p>
          )}

          <fieldset className="ds-rim rounded-lg p-3 border border-clinical-rim/30">
            <legend className="px-2 text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted">
              Source files
            </legend>
            <div className="mt-3">
              <button
                type="button"
                onClick={pickFiles}
                disabled={!study || importing}
                className={PRIMARY_CLASSES}
              >
                {importing ? 'Importing…' : 'Choose radiographs…'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/bmp,image/tiff,image/*"
                multiple
                onChange={handleFiles}
                className="hidden"
                aria-label="Select radiographs"
              />
              <p className="ds-floating-label mt-1 text-[0.6rem] text-clinical-muted">
                JPEG, PNG, BMP, TIFF or DICOM-converted images. {files.length} selected.
              </p>
              {files.length > 0 && (
                <div className="mt-2 max-h-40 overflow-y-auto space-y-1">
                  {files.map((file, index) => (
                    <div
                      key={`${file.name}-${index}`}
                      className="flex items-center gap-2 px-2 py-1 rounded bg-clinical-surface/40 text-[0.6rem] text-clinical-ink"
                    >
                      <span className="truncate w-24">{file.name}</span>
                      <span className="font-mono text-[0.55rem] text-clinical-muted">
                        {file.size} B
                      </span>
                      <button
                        type="button"
                        onClick={() => removeFile(index)}
                        className="rounded px-1 text-xs text-clinical-muted hover:text-clinical-ink"
                        aria-label={`Remove ${file.name}`}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={clear}
                    className="text-[0.6rem] text-clinical-muted underline hover:text-clinical-ink mt-1"
                  >
                    Clear all
                  </button>
                </div>
              )}
            </div>
          </fieldset>

          <fieldset className="ds-rim rounded-lg p-3 border border-clinical-rim/30">
            <legend className="px-2 text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted">
              Tagging
            </legend>
            <div className="mt-3 space-y-3">
              <div>
                <label className="ds-floating-label text-[0.65rem] text-clinical-muted block mb-1">
                  Layout template (sAlignment)
                </label>
                <select
                  value={sAlignment}
                  onChange={event => setSAlignment(event.target.value)}
                  disabled={importing}
                  className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                >
                  {ALIGNMENT_TEMPLATES.map(template => (
                    <option key={template.code} value={String(template.code)}>
                      {template.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="ds-floating-label text-[0.65rem] text-clinical-muted block mb-1">
                  Tooth location bitstring (TLocation)
                </label>
                <input
                  type="text"
                  value={tLocationRaw}
                  onChange={event => setTLocationRaw(event.target.value)}
                  placeholder="e.g. 000000000100000000000000000000000"
                  disabled={importing}
                  className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                />
                <p className="ds-floating-label mt-1 text-[0.6rem] text-clinical-muted">
                  0/1 flags per Universal tooth position; optional.
                </p>
              </div>
            </div>
          </fieldset>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={runImport}
              disabled={importing || files.length === 0 || !study}
              className={PRIMARY_CLASSES}
            >
              {importing ? 'Importing…' : 'Import into study'}
            </button>
          </div>
          {imported > 0 && (
            <p className="ds-floating-label text-xs text-clinical-ink">
              Imported {imported} of {files.length} image(s); queued in the local outbox.
            </p>
          )}
          {message && (
            <p className="ds-floating-label mt-1 min-h-4 text-xs text-clinical-ink" aria-live="polite">
              {message}
            </p>
          )}
        </div>

        <div className="border-t border-clinical-rim/30 px-3 py-2 flex items-center justify-between gap-2">
          <p className="ds-floating-label text-xs text-clinical-muted">
            Each image is written to local Dexie and queued in the outbox — no image bytes leave this
            browser until sync runs.
          </p>
          <button type="button" onClick={onClose} disabled={importing} className={BUTTON_CLASSES}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
