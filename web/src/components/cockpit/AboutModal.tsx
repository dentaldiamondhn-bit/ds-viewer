'use client';

import pkg from '../../../package.json' assert { type: 'json' };

export interface AboutModalProps {
  onClose: () => void;
}

const BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-white bg-clinical-accent outline-none transition ' +
  'hover:bg-clinical-accent/90 focus-visible:ring-2 focus-visible:ring-clinical-accent';

export default function AboutModal({ onClose }: AboutModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="About DS Viewer"
    >
      <div className="ds-glass ds-rim flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-3 py-2">
          <div className="flex items-center gap-2">
            <img src="/icon.svg" alt="DS Viewer" className="h-5 w-5" />
            <div>
              <h2 className="text-sm font-semibold text-clinical-ink">About DS Viewer</h2>
              <p className="ds-floating-label">
                Clínica Dental Diamond workstation · v{pkg.version}
              </p>
            </div>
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
          <section>
            <h3 className="text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted mb-3">
              Application
            </h3>
            <div className="space-y-2">
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">Product</span>
                <span className="text-clinical-ink">DS Viewer</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">Version</span>
                <span className="font-mono text-clinical-ink">{pkg.version}</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">Workstation</span>
                <span className="text-clinical-ink">Clínica Dental Diamond</span>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted mb-3">
              Supported sensor hardware
            </h3>
            <div className="space-y-2">
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">Intraoral X-Ray sensor</span>
                <span className="text-clinical-ink">Handy(UK) Digital Intraoral Imaging Sensor</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">Vendor ID</span>
                <span className="font-mono text-clinical-ink">0x04b4</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">Product ID</span>
                <span className="font-mono text-clinical-ink">0x0042</span>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted mb-3">
              Architecture
            </h3>
            <div className="space-y-2 text-xs text-clinical-ink">
              <p className="leading-relaxed">
                Local-first: all patient/study/image metadata and image bytes live in a local Dexie
                (IndexedDB) mirror. Supabase is reached only through the Clerk-authenticated dental
                client (anon key) and writes to `dental_studies`, `dental_images` and the
                `diamond_xrays` Storage bucket. No service-role key runs in the browser and no
                writes are ever made to the `patients` table.
              </p>
            </div>
          </section>
        </div>

        <div className="border-t border-clinical-rim/30 px-3 py-2 flex items-center justify-between gap-2">
          <p className="ds-floating-label text-xs text-clinical-muted">
            Runyes DS Viewer rebuild — cross-platform web workstation.
          </p>
          <button type="button" onClick={onClose} className={BUTTON_CLASSES}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
