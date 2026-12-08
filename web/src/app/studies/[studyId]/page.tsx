'use client';

import Link from 'next/link';
import { use, useEffect, useRef, useState } from 'react';
import XrayCanvas from '../../../components/editor/XrayCanvas.tsx';
import StudyGrid from '../../../components/fmx/StudyGrid.tsx';
import Odontogram from '../../../components/teeth/Odontogram.tsx';
import { normaliseAnnotations } from '../../../lib/ds-viewer/annotations.ts';
import { openViewerDb } from '../../../lib/ds-viewer/db.ts';
import { buildPatientHref, decodeRouteParam } from '../../../lib/ds-viewer/deeplinks.ts';
import { flushPendingSync } from '../../../lib/ds-viewer/flushSync.ts';
import { formatClinicalDateTime } from '../../../lib/ds-viewer/format.ts';
import { createDentalClient } from '../../../lib/ds-viewer/supabase.ts';
import { filterVisibleImages, filterVisibleStudies } from '../../../lib/ds-viewer/sync.ts';
import { queueAnnotationSave } from '../../../lib/ds-viewer/syncAnnotations.ts';
import type { ClinicImage, ClinicStudy, ImageAnnotations } from '../../../lib/ds-viewer/types.ts';

type LoadState = 'loading' | 'ready' | 'unavailable';

export default function StudyPage({ params }: { params: Promise<{ studyId: string }> }) {
  const { studyId: routeStudyId } = use(params);
  const studyId = decodeRouteParam(routeStudyId);
  const [study, setStudy] = useState<ClinicStudy | null>(null);
  const [images, setImages] = useState<ClinicImage[]>([]);
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  const [selectedImageIds, setSelectedImageIds] = useState<Set<string>>(new Set());
  const [state, setState] = useState<LoadState>('loading');
  const [commentDraft, setCommentDraft] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(1);
  const [gamma, setGamma] = useState(1);
  const [clahe, setClahe] = useState(false);
  const [sharpen, setSharpen] = useState(false);
  const [invert, setInvert] = useState(false);
  const [colorR, setColorR] = useState(0);
  const [colorG, setColorG] = useState(0);
  const [colorB, setColorB] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [turns, setTurns] = useState(0);
  const [editorMode, setEditorMode] = useState<'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis' | 'text'>('pan');
  const [magnifierActive, setMagnifierActive] = useState(false);
  const [magnifierRate, setMagnifierRate] = useState<2 | 3>(2);
  const [magnifierArea, setMagnifierArea] = useState<'small' | 'medium' | 'large'>('medium');
  const [activeDiagnosisTool, setActiveDiagnosisTool] = useState<'saprodontia' | 'root-canal' | 'periodontal' | 'crown' | 'diagnosis' | null>(null);
  const flushInFlight = useRef(false);
  const selectedImage = images.find(image => image.imageId === selectedImageId) ?? null;

  async function commitAnnotations(imageId: string, annotations: ImageAnnotations) {
    setSaveError(null);
    try {
      await queueAnnotationSave(openViewerDb(), imageId, annotations);
      setImages(previous => previous.map(image =>
        image.imageId === imageId ? { ...image, annotations } : image));
    } catch {
      setSaveError('No se pudo guardar la anotación sin conexión. Intente de nuevo.');
    }
  }

  async function commitTeeth(imageId: string, raw: string, teeth: number[]) {
    const image = images.find(row => row.imageId === imageId);
    if (!image) return;
    setSaveError(null);
    try {
      const db = openViewerDb();
      await db.images.update(imageId, { tLocationRaw: raw, teethUniversal: teeth });
      await queueAnnotationSave(db, imageId, image.annotations);
      setImages(previous => previous.map(row =>
        row.imageId === imageId ? { ...row, tLocationRaw: raw, teethUniversal: teeth } : row));
    } catch {
      setSaveError('No se pudo guardar la selección dental sin conexión. Intente de nuevo.');
    }
  }

  async function commitComment(imageId: string) {
    const image = images.find(row => row.imageId === imageId);
    if (!image) return;
    setSaveError(null);
    try {
      const db = openViewerDb();
      await db.images.update(imageId, { iComments: commentDraft });
      await queueAnnotationSave(db, imageId, image.annotations);
      setImages(previous => previous.map(row =>
        row.imageId === imageId ? { ...row, iComments: commentDraft } : row));
    } catch {
      setSaveError('No se pudo guardar el comentario sin conexión. Intente de nuevo.');
    }
  }

  useEffect(() => {
    let active = true;
    const db = openViewerDb();
    Promise.all([
      db.studies.get(studyId),
      db.images.where('studyId').equals(studyId).toArray(),
    ])
      .then(([row, rows]) => {
        if (!active) return;
        const visible = row ? filterVisibleStudies([row]) : [];
        setStudy(visible[0] ?? null);
        setImages(visible.length
          ? filterVisibleImages(rows).map(row => ({
              ...row,
              annotations: normaliseAnnotations(row.annotations),
            }))
          : []);
        setState('ready');
      })
      .catch(() => {
        if (active) setState('unavailable');
      });
    return () => {
      active = false;
    };
  }, [studyId]);

  // Drain queued annotations on mount and whenever connectivity returns. With
  // no Supabase config or no Clerk token this is a silent no-op.
  useEffect(() => {
    const db = openViewerDb();
    const flush = async () => {
      // A mount flush and an `online` event must not overlap: a duplicate push
      // would delete the same queue row twice.
      if (flushInFlight.current) return;
      const client = createDentalClient();
      if (!client) return;
      flushInFlight.current = true;
      try {
        // Failed writes stay queued for the next flush; never crash the page.
        try {
          await flushPendingSync(client, db);
        } catch {
          // Best effort only.
        }
      } finally {
        flushInFlight.current = false;
      }
    };
    void flush().catch(() => {});
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, []);

  return (
    <main className="min-h-screen bg-clinical-canvas px-5 py-10 sm:px-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="ds-floating-label">DS Viewer · Estudio</p>
            <h1 className="mt-1 break-all text-2xl font-semibold tracking-tight text-clinical-ink">
              {study?.sDescription || studyId || 'Estudio no especificado'}
            </h1>
            <p className="mt-2 text-sm text-clinical-muted">Índice de radiografías sin conexión para este estudio.</p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="ds-rim rounded-xl bg-clinical-surface/50 px-4 py-2 text-sm text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
            >
              Volver
            </Link>
            <Link
              href={study ? buildPatientHref(study.patientNo) : '/'}
              className="ds-rim rounded-xl bg-clinical-surface/50 px-4 py-2 text-sm text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
            >
              {study ? 'Estudios del paciente' : 'Todos los estudios'}
            </Link>
          </div>
        </header>

        {state === 'loading' ? (
          <p role="status" aria-live="polite" className="ds-floating-label">
            Cargando…
          </p>
        ) : state === 'unavailable' ? (
          <p role="alert" className="ds-rim rounded-xl bg-clinical-surface/60 p-4 text-sm text-clinical-ink">
            El almacenamiento sin conexión no está disponible en este dispositivo.
          </p>
        ) : !study ? (
          <p className="ds-glass rounded-2xl p-5 text-sm text-clinical-muted">
            Estudio no encontrado o metadatos aún no sincronizados. Inicie sesión y sincronice desde la página principal, luego abra este enlace de nuevo.
          </p>
        ) : (
          <>
            <section className="ds-glass rounded-2xl p-5 sm:p-6" aria-label="Detalles del estudio">
              <dl className="grid gap-4 sm:grid-cols-2">
                <div>
                  <dt className="ds-floating-label">Paciente</dt>
                  <dd className="mt-1 break-words text-sm text-clinical-ink">
                    {study.patientName || study.patientNo || 'Paciente sin nombre'}
                  </dd>
                </div>
                <div>
                  <dt className="ds-floating-label">Fecha del estudio</dt>
                  <dd className="mt-1 text-sm text-clinical-ink">
                    <time dateTime={study.studyDate || undefined}>
                      {formatClinicalDateTime(study.studyDate) || 'No disponible'}
                    </time>
                  </dd>
                </div>
                <div>
                  <dt className="ds-floating-label">Descripción</dt>
                  <dd className="mt-1 break-words text-sm text-clinical-ink">
                    {study.sDescription || 'Sin descripción'}
                  </dd>
                </div>
              </dl>
              <p className="ds-floating-label mt-4 break-all">ID del estudio: {study.studyId}</p>
            </section>

            <StudyGrid
              study={study}
              images={images}
              selectedImageId={selectedImageId}
              selectedImageIds={selectedImageIds}
              onSelect={imageId => {
                setSelectedImageId(imageId);
                setCommentDraft(images.find(image => image.imageId === imageId)?.iComments ?? '');
              }}
              onSelectMultiple={setSelectedImageIds}
            />

            {selectedImage ? (
              <>
                <XrayCanvas
                  key={selectedImage.imageId}
                  image={selectedImage}
                  annotations={selectedImage.annotations}
                  onChange={annotations => void commitAnnotations(selectedImage.imageId, annotations)}
                  brightness={brightness}
                  contrast={contrast}
                  gamma={gamma}
                  clahe={clahe}
                  sharpen={sharpen}
                  invert={invert}
                  colorize={false}
                  embossment={false}
                  normalize={false}
                  denoise={false}
                  soft={false}
                  colorR={colorR}
                  colorG={colorG}
                  colorB={colorB}
                  onBrightnessChange={setBrightness}
                  onContrastChange={setContrast}
                  onGammaChange={setGamma}
                  onClaheChange={setClahe}
                  onSharpenChange={setSharpen}
                  onInvertChange={setInvert}
                  onColorizeChange={() => {}}
                  onEmbossmentChange={() => {}}
                  onNormalizeChange={() => {}}
                  onDenoiseChange={() => {}}
                  onSoftChange={() => {}}
                  onColorRChange={setColorR}
                  onColorGChange={setColorG}
                  onColorBChange={setColorB}
                  f34={0}
                  f38={4095}
                  onF34Change={() => {}}
                  onF38Change={() => {}}
                  zoom={zoom}
                  pan={pan}
                  turns={turns}
                  onZoomChange={setZoom}
                  onPanChange={setPan}
                  onTurnsChange={setTurns}
                  mode={editorMode}
                  onModeChange={setEditorMode}
                  magnifierActive={magnifierActive}
                  onMagnifierToggle={() => setMagnifierActive(!magnifierActive)}
                  magnifierRate={magnifierRate}
                  onMagnifierRateChange={setMagnifierRate}
                  magnifierArea={magnifierArea}
                  onMagnifierAreaChange={setMagnifierArea}
                  activeDiagnosisTool={activeDiagnosisTool}
                  onDiagnosisToolChange={setActiveDiagnosisTool}
                  onResetView={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                    setTurns(0);
                  }}
                  onResetFilters={() => {
                    setBrightness(0);
                    setContrast(1);
                    setGamma(1);
                    setClahe(false);
                    setSharpen(false);
                    setInvert(false);
                  }}
                  onResetSensorWindow={() => {}}
                  onClearRulers={() => {
                    commitAnnotations(selectedImage.imageId, {
                      ...selectedImage.annotations,
                      rulerLines: [],
                      drawings: [],
                      diagnosisMarkers: [],
                      texts: [],
                      mmPerPixel: null,
                    });
                  }}
                  onUndo={() => {}}
                  onRedo={() => {}}
                  onReload={() => {}}
                  onMirrorHorizontal={() => {}}
                  onFlipVertical={() => {}}
                  onRotateLeft={() => {}}
                  onRotateRight={() => {}}
                  onSave={() => {}}
                  onPartitionChange={() => {}}
                />
                <Odontogram
                  tLocationRaw={selectedImage.tLocationRaw}
                  notation="universal"
                  onCommit={(raw, teeth) => void commitTeeth(selectedImage.imageId, raw, teeth)}
                />
                <section className="ds-glass rounded-2xl p-5 sm:p-6" aria-label="Comentarios de la imagen">
                  <h2 className="text-sm font-semibold text-clinical-ink">Comentarios</h2>
                  <textarea
                    value={commentDraft}
                    onChange={event => setCommentDraft(event.target.value)}
                    rows={3}
                    aria-label="Comentarios de la imagen"
                    placeholder="Añada una nota clínica para esta radiografía"
                    className="ds-rim mt-3 w-full rounded-lg bg-clinical-surface/60 p-3 text-sm text-clinical-ink outline-none focus:ring-2 focus:ring-clinical-accent"
                  />
                  <button
                    type="button"
                    onClick={() => void commitComment(selectedImage.imageId)}
                    className="ds-rim mt-2 rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
                  >
                    Guardar comentario
                  </button>
                </section>
              </>
            ) : (
              <p className="ds-glass rounded-2xl p-5 text-sm text-clinical-muted">
                Seleccione una radiografía arriba para abrir el editor.
              </p>
            )}

            {saveError && (
              <p role="alert" className="ds-rim rounded-xl bg-clinical-surface/60 p-4 text-sm text-clinical-ink">
                {saveError}
              </p>
            )}
          </>
        )}
      </div>
    </main>
  );
}
