'use client';

import { useState } from 'react';
import XrayCanvas from '../editor/XrayCanvas.tsx';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { saveImageAnnotations } from '../../lib/ds-viewer/localFixtures.ts';
import { queueAnnotationSave } from '../../lib/ds-viewer/syncAnnotations.ts';
import type { ClinicImage, ImageAnnotations } from '../../lib/ds-viewer/types.ts';
import type { CockpitMode } from './Toolbar.actions.ts';

export interface EditorDrawerProps {
  image: ClinicImage;
  mode: CockpitMode;
  onClose: () => void;
  onSaved?: (annotations: ImageAnnotations) => void;
  readOnly?: boolean;
}

/** Full-screen glass editor wrapper; persistence choice depends on mode. */
export default function EditorDrawer({
  image,
  mode,
  onClose,
  onSaved,
  readOnly = false,
}: EditorDrawerProps) {
  const [annotations, setAnnotations] = useState<ImageAnnotations>(image.annotations);
  const [message, setMessage] = useState('');

  async function persist(next: ImageAnnotations) {
    if (readOnly) return;
    setAnnotations(next);
    const db = openViewerDb();
    try {
      if (mode === 'local') await saveImageAnnotations(db, image.imageId, next);
      else await queueAnnotationSave(db, image.imageId, next);
      setMessage(mode === 'local' ? 'Saved to this device.' : 'Saved offline; queued for sync.');
      onSaved?.(next);
    } catch (cause) {
      setMessage(`Could not save annotations — ${cause instanceof Error ? cause.message : 'unknown error'}.`);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`X-ray editor: ${image.imageId}`}
    >
      <div className="ds-glass flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">X-ray editor</h2>
            <p className="ds-floating-label">
              {image.imageId} · {readOnly ? 'Preview only' : mode === 'local' ? 'Local fixture mode' : 'Synced workstation'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
          >
            Close
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
          <XrayCanvas
            image={image}
            annotations={annotations}
            onChange={(next) => {
              if (!readOnly) void persist(next);
            }}
          />
        </div>

        <p className="ds-floating-label border-t border-clinical-rim/30 px-4 py-2" aria-live="polite">
          {readOnly
            ? 'Preview only — not saved'
            : message || 'Filters are transient; ruler lines, calibration and presets are saved.'}
        </p>
      </div>
    </div>
  );
}
