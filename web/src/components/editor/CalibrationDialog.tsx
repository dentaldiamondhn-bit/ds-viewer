'use client';

import { useState, type FormEvent } from 'react';
import { buildCalibration } from './calibration.ts';
import type { Calibration } from '../../lib/ds-viewer/types.ts';

export interface CalibrationDialogProps {
  /** Two-point pixel distance measured on the radiograph by the caller. */
  pixelDistance: number;
  onApply: (calibration: Calibration) => void;
  onCancel: () => void;
}

/** Collect the clinician's known mm distance and build the mm-per-pixel ratio. */
export default function CalibrationDialog({
  pixelDistance,
  onApply,
  onCancel,
}: CalibrationDialogProps) {
  const [pixels, setPixels] = useState(String(Math.round(pixelDistance * 100) / 100));
  const [mm, setMm] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const px = Number(pixels);
    const distance = Number(mm);
    if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(distance) || distance <= 0) return;
    onApply(buildCalibration(px, distance));
  }

  const px = Number(pixels);
  const distance = Number(mm);
  const valid = Number.isFinite(px) && px > 0 && Number.isFinite(distance) && distance > 0;
  const ratio = valid ? distance / px : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="calibration-title"
        onSubmit={submit}
        className="ds-glass w-full max-w-sm rounded-2xl p-5 sm:p-6"
      >
        <h2 id="calibration-title" className="text-sm font-semibold text-clinical-ink">
          Calibrate ruler
        </h2>
        <p className="ds-floating-label mt-1">
          Enter the true distance between the two points you marked on the image.
        </p>

        <label className="mt-4 block text-xs font-medium text-clinical-muted">
          Pixel distance
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={pixels}
            onChange={event => setPixels(event.target.value)}
            required
            className="ds-rim mt-1 w-full rounded-lg bg-clinical-surface/60 px-3 py-2 text-sm text-clinical-ink outline-none focus:ring-2 focus:ring-clinical-accent"
          />
        </label>

        <label className="mt-3 block text-xs font-medium text-clinical-muted">
          Known distance (mm)
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={mm}
            onChange={event => setMm(event.target.value)}
            placeholder="e.g. 12"
            required
            autoFocus
            className="ds-rim mt-1 w-full rounded-lg bg-clinical-surface/60 px-3 py-2 text-sm text-clinical-ink outline-none focus:ring-2 focus:ring-clinical-accent"
          />
        </label>

        <p className="ds-floating-label mt-3 tabular-nums">
          {ratio === null ? 'Enter two positive distances to continue.' : `${ratio.toFixed(4)} mm per pixel`}
        </p>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="ds-rim rounded-lg px-3 py-2 text-sm text-clinical-muted outline-none transition hover:text-clinical-ink focus-visible:ring-2 focus-visible:ring-clinical-accent"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!valid}
            className="rounded-lg bg-clinical-accent/20 px-3 py-2 text-sm font-medium text-clinical-ink outline-none transition hover:bg-clinical-accent/30 focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50"
          >
            Apply calibration
          </button>
        </div>
      </form>
    </div>
  );
}
