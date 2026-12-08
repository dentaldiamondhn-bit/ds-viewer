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
      aria-label="Acerca de DS Viewer"
    >
      <div className="ds-glass ds-rim flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-3 py-2">
          <div className="flex items-center gap-2">
            <img src="/icon.svg" alt="DS Viewer" className="h-5 w-5" />
            <div>
              <h2 className="text-sm font-semibold text-clinical-ink">Acerca de DS Viewer</h2>
              <p className="ds-floating-label">
                Estación de trabajo Clínica Dental Diamond · v{pkg.version}
              </p>
            </div>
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
          <section>
            <h3 className="text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted mb-3">
              Aplicación
            </h3>
            <div className="space-y-2">
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">Producto</span>
                <span className="text-clinical-ink">DS Viewer</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">Versión</span>
                <span className="font-mono text-clinical-ink">{pkg.version}</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">Estación de trabajo</span>
                <span className="text-clinical-ink">Clínica Dental Diamond</span>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted mb-3">
              Hardware de sensor compatible
            </h3>
            <div className="space-y-2">
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">Sensor de rayos X intraoral</span>
                <span className="text-clinical-ink">Handy(UK) Digital Intraoral Imaging Sensor</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">ID de proveedor</span>
                <span className="font-mono text-clinical-ink">0x04b4</span>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded bg-clinical-surface/50 text-xs">
                <span className="text-clinical-muted">ID de producto</span>
                <span className="font-mono text-clinical-ink">0x0042</span>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted mb-3">
              Arquitectura
            </h3>
            <div className="space-y-2 text-xs text-clinical-ink">
              <p className="leading-relaxed">
                Local primero: todos los metadatos de pacientes, estudios e imágenes y los bytes
                de imagen viven en un espejo local Dexie (IndexedDB). Supabase se consulta solo a
                través del cliente dental autenticado por Clerk (clave anon) y escribe en
                `dental_studies`, `dental_images` y el bucket de Storage `diamond_xrays`. Ninguna
                service-role key se ejecuta en el navegador y nunca se escribe en la tabla
                `patients`.
              </p>
            </div>
          </section>
        </div>

        <div className="border-t border-clinical-rim/30 px-3 py-2 flex items-center justify-between gap-2">
          <p className="ds-floating-label text-xs text-clinical-muted">
            Reconstrucción Runyes DS Viewer — estación de trabajo web multiplataforma.
          </p>
          <button type="button" onClick={onClose} className={BUTTON_CLASSES}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
