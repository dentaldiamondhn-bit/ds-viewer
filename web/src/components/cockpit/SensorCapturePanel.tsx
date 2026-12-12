'use client';

import { useEffect, useRef, useState } from 'react';
import {
  HEIGHT,
  TRIGGER_SENSITIVITY_MARGINS,
  WIDTH,
} from '../../../../packages/handy-sensor/src/index.ts';
import {
  acquireClinicalRadiograph,
  calibrateClinicalBaseline,
  connectExistingWebUsb,
  createPreviewRenderer,
  disconnect,
  requestWebUsbSensor,
  retoneMapFrame,
  setTriggerSensitivity,
  type ClinicalCaptureMode,
  type ClinicalCaptureResult,
  type ClinicalCaptureStatus,
  type PreviewSliders,
  type TriggerSensitivity,
  type TriggerTelemetry,
} from '../../lib/ds-viewer/sensorAdapter.ts';
import { TransferTimeoutError } from '../../../../packages/handy-sensor/src/errors.ts';
import { saveCapturedRadiograph } from '../../lib/ds-viewer/localCapture.ts';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { formatClinicalDateTime } from '../../lib/ds-viewer/format.ts';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import {
  STATUS_PRESENTATION,
  canAutoSave,
  captureFailureState,
  capturePrompt,
  mergeTelemetry,
  nextCaptureSlot,
  resolveCaptureSlot,
  type CapturePanelStatus,
} from './sensorCaptureState.ts';
import type { CockpitMode } from './Toolbar.actions.ts';

export interface SensorCapturePanelProps {
  study: ClinicStudy | null;
  images: readonly ClinicImage[];
  mode: CockpitMode;
  initialSlot?: number | null;
  onSaved: (image: ClinicImage) => void;
  onClose: () => void;
}

interface TelemetryState {
  peakSignal: number;
  bad: number;
  baseline: number | null;
}

interface UsbDebugState {
  connected: boolean;
  state: 'disconnected' | 'initializing' | 'armed' | 'triggered' | 'capturing' | 'ready' | 'error';
  lastStatusByte: number | null;
  lastDelta: number;
  lastError: string | null;
}

const BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-2 text-xs font-medium text-clinical-ink outline-none transition ' +
  'hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40';

const PRIMARY_BUTTON_CLASSES = `${BUTTON_CLASSES} bg-sky-600/80 text-white ring-sky-300/50 hover:bg-sky-500`;

// Compact variants keep every primary action above the fold on 1080p / Chromebook viewports.
const COMPACT_BUTTON_CLASSES = BUTTON_CLASSES.replace('py-2', 'py-1.5');
const COMPACT_PRIMARY_BUTTON_CLASSES = PRIMARY_BUTTON_CLASSES.replace('py-2', 'py-1.5');

const CONTROL_CLASSES = 'outline-none focus-visible:ring-2 focus-visible:ring-sky-400';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function metricText(value: number | null): string {
  return value == null ? '—' : value.toFixed(1);
}

/**
 * Hands-free Intraoral X-Ray Sensor capture panel.
 * Fully automatic: connect → initialize → arm (0xb5) → wait for hardware trigger (0xb8) →
 * capture (0xb6) → save → advance slot → re-arm. No manual buttons required.
 */
export default function SensorCapturePanel({
  study,
  images,
  mode,
  initialSlot = null,
  onSaved,
  onClose,
}: SensorCapturePanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<{ render(luma: Uint8Array): void } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const rezeroAbortRef = useRef<AbortController | null>(null);
  const rezeroPromiseRef = useRef<Promise<void> | null>(null);
  const startupPromiseRef = useRef<Promise<void> | null>(null);
  const teardownRef = useRef<Promise<void> | null>(null);
  const generationRef = useRef(0);
  const savingRef = useRef(false);
  const busyRef = useRef(false);
  const rezeroingRef = useRef(false);
  const savedResultRef = useRef<ClinicalCaptureResult | null>(null);
  const autoCaptureLoopRef = useRef<Promise<void> | null>(null);
  const autoCaptureAbortRef = useRef<AbortController | null>(null);

  const [status, setStatus] = useState<CapturePanelStatus>('idle');
  const [message, setMessage] = useState('No se encontró dispositivo USB');
  const [warning, setWarning] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryState>({
    peakSignal: 0,
    bad: 0,
    baseline: null,
  });
  const [result, setResult] = useState<ClinicalCaptureResult | null>(null);
  const [sliders, setSliders] = useState<PreviewSliders>({ f34: 73, f38: 1488, gamma: 0.8 });
  const [invert, setInvert] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rezeroing, setRezeroing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoSave, setAutoSave] = useState(true);
  const [savedImages, setSavedImages] = useState<ClinicImage[]>([]);
  const [selectedSlot, setSelectedSlot] = useState(() =>
    resolveCaptureSlot({
      sAlignment: study?.sAlignment,
      description: study?.sDescription,
      images,
      studyId: study?.studyId ?? '',
      selectedSlot: null,
    }).selectedSlot,
  );
  const selectedSlotRef = useRef(selectedSlot);
  const savedImagesRef = useRef<ClinicImage[]>([]);
  const imagesRef = useRef(images);
  const autoSaveRef = useRef(true);
  const slidersRef = useRef(sliders);
  const invertRef = useRef(invert);
  const resultRef = useRef<ClinicalCaptureResult | null>(null);
  useEffect(() => { selectedSlotRef.current = selectedSlot; }, [selectedSlot]);
  useEffect(() => { savedImagesRef.current = savedImages; }, [savedImages]);
  useEffect(() => { imagesRef.current = images; }, [images]);
  useEffect(() => { autoSaveRef.current = autoSave; }, [autoSave]);
  useEffect(() => { slidersRef.current = sliders; }, [sliders]);
  useEffect(() => { invertRef.current = invert; }, [invert]);
  useEffect(() => { resultRef.current = result; }, [result]);

  const [toneOpen, setToneOpen] = useState(true);
  const [sensitivity, setSensitivity] = useState<TriggerSensitivity>('normal');
  const [usbDebugOpen, setUsbDebugOpen] = useState(false);
  const [baseline, setBaseline] = useState<number | null>(null);
  const [peakSignal, setPeakSignal] = useState<number | null>(null);
  const [usbDebug, setUsbDebug] = useState<UsbDebugState>({
    connected: false,
    state: 'disconnected',
    lastStatusByte: null,
    lastDelta: 0,
    lastError: null,
  });

  const handleStatus = (next: ClinicalCaptureStatus) => {
    const mapped: CapturePanelStatus =
      next === 'armed' ? 'waiting'
      : next === 'capturing' ? 'transferring'
      : next;
    setStatus(mapped);
    setUsbDebug(prev => {
      let usbState: UsbDebugState['state'] = prev.state;
      if (next === 'connecting') usbState = 'initializing';
      else if (next === 'armed') usbState = 'armed';
      else if (next === 'capturing') usbState = 'triggered';
      else if (next === 'ready') usbState = 'ready';
      return { ...prev, state: usbState };
    });
    setMessage(
      next === 'ready'
        ? `Radiografía de ${WIDTH}?${HEIGHT} capturada.`
        : capturePrompt(mapped, 'immediate'),
    );
  };

  const handleTelemetry = (next: TriggerTelemetry) => {
    setTelemetry(previous => mergeTelemetry(previous, next));
    const delta = next.baseline != null ? next.signal - next.baseline : 0;
    if (next.triggered) {
      setUsbDebug(prev => ({ ...prev, state: 'triggered', lastStatusByte: next.signal, lastDelta: delta }));
    } else if (next.signal > 0) {
      setUsbDebug(prev => ({ ...prev, lastStatusByte: next.signal, lastDelta: delta }));
    }
  };

  const changeSensitivity = (next: TriggerSensitivity) => {
    setSensitivity(next);
    setTriggerSensitivity(next);
  };

  const slotState = resolveCaptureSlot({
    sAlignment: study?.sAlignment,
    description: study?.sDescription,
    images: [...images, ...savedImages],
    studyId: study?.studyId ?? '',
    selectedSlot,
  });
  const { layout, occupiedSlots } = slotState;
  const slotNumbers =
    layout.slots > 0
      ? Array.from({ length: layout.slots }, (_, slot) => slot)
      : [
          ...new Set([
            ...occupiedSlots,
            (occupiedSlots.size ? Math.max(...occupiedSlots) : -1) + 1,
          ]),
        ].sort((a, b) => a - b);
  const slotColumns = layout.cols > 0 ? layout.cols : Math.min(slotNumbers.length || 1, 4);

  function applyResult(next: ClinicalCaptureResult) {
    setResult(next);
    setSliders(next.sliders);
    setInvert(false);
    setStatus('ready');
    setMessage(`Radiografía de ${WIDTH}?${HEIGHT} capturada.`);
    setWarning(null);
    setUsbDebug(prev => ({ ...prev, state: 'ready' }));
    if (next.decoded && next.decoded.corrected) {
      const corrected = next.decoded.corrected;
      let peak = 0;
      for (let i = 0; i < corrected.length; i++) {
        if (corrected[i]! > peak) peak = corrected[i]!;
      }
      setPeakSignal(peak);
      if (baseline === null) {
        const sorted = [...corrected].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)] ?? null;
        setBaseline(median);
      }
    }
  }

  async function rezero() {
    if (
      busyRef.current ||
      rezeroingRef.current ||
      abortRef.current
    ) return;
    if (
      status === 'connecting' ||
      status === 'calibrating' ||
      status === 'transferring'
    ) {
      return;
    }
    const controller = new AbortController();
    rezeroAbortRef.current = controller;
    rezeroingRef.current = true;
    setRezeroing(true);
    setWarning(null);
    const pending = (async () => {
      try {
        await calibrateClinicalBaseline({
          signal: controller.signal,
          onTelemetry: handleTelemetry,
        });
      } catch (error) {
        if (controller.signal.aborted) setMessage('Reinicio de línea base cancelado.');
        else setWarning(errorMessage(error));
      } finally {
        if (rezeroAbortRef.current === controller) rezeroAbortRef.current = null;
        rezeroingRef.current = false;
        setRezeroing(false);
      }
    })();
    rezeroPromiseRef.current = pending;
    await pending;
    if (rezeroPromiseRef.current === pending) rezeroPromiseRef.current = null;
  }


  async function connectSensor() {
    try {
      setStatus('connecting');
      setMessage('Conectando al sensor...');
      const info = await requestWebUsbSensor();
      if (info) {
        setUsbDebug(prev => ({ ...prev, connected: true, state: 'initializing', lastError: null }));
        setStatus('waiting');
        setMessage('Esperando disparo de rayos X...');
      }
    } catch (error) {
      setStatus('idle');
      setUsbDebug(prev => ({ ...prev, connected: false, state: 'disconnected', lastError: errorMessage(error) }));
      setMessage('No se encontr\u00f3 dispositivo USB');
    }
  }
  async function runAutoCaptureLoop() {
    if (autoCaptureLoopRef.current) return;

    const controller = new AbortController();
    autoCaptureAbortRef.current = controller;

    const loop = (async () => {
      try {
        while (!controller.signal.aborted) {
          // Check if we can start a new capture cycle
          if (
            busyRef.current ||
            rezeroingRef.current ||
            savingRef.current
          ) {
            await controller.signal.reason
              ? Promise.reject(new Error('Aborted'))
              : new Promise(resolve => setTimeout(resolve, 100));
            continue;
          }

          // Capture using the EXACT working pipeline (mode: 'immediate')
          // This is the same path the old "Capture X-ray" button used:
          // it calls captureFullFrame directly, and the sensor hardware
          // blocks on the frame readout until X-ray flux arrives.
                busyRef.current = true;
          setBusy(true);
          setUsbDebug(prev => ({ ...prev, state: 'armed' }));

          try {
            setStatus('waiting');
            setMessage('Esperando disparo de rayos X...');
            const captureResult = await acquireClinicalRadiograph({
              mode: 'immediate',
              signal: controller.signal,
              onStatus: handleStatus,
              onTelemetry: handleTelemetry,
            });
            applyResult(captureResult);

            // Auto-save if enabled and study exists - save() handles slot advancement
            if (autoSaveRef.current && study) {
              await saveCapture(captureResult);
            } else if (study) {
              // Manual mode: leave preview ready for explicit Guardar.
              setStatus('ready');
              setMessage(`Radiografía de ${WIDTH}?${HEIGHT} capturada.`);
              while (!controller.signal.aborted && !autoSaveRef.current && resultRef.current !== null && savedResultRef.current !== resultRef.current) {
                await new Promise(resolve => setTimeout(resolve, 150));
              }
            }
          } catch (error) {
            if (!controller.signal.aborted) {
              // Silently ignore TransferTimeoutError (120s bulk timeout) —
              // just re-enter the wait loop without showing an error
              if (error instanceof TransferTimeoutError) {
                setUsbDebug(prev => ({ ...prev, state: 'armed' }));
                continue;
              }
              const failure = captureFailureState(controller.signal, error);
              setStatus(failure.status);
              setMessage(failure.message);
              setUsbDebug(prev => ({ ...prev, state: 'error', lastError: failure.message }));
            }
          } finally {
            if (autoCaptureAbortRef.current === controller) {
              busyRef.current = false;
              setBusy(false);
            }
          }

          // Brief pause before next capture to allow UI to settle
          if (!controller.signal.aborted) {
            await new Promise(resolve => setTimeout(resolve, 500));
          }
        }
      } finally {
        if (autoCaptureAbortRef.current === controller) {
          autoCaptureAbortRef.current = null;
        }
        autoCaptureLoopRef.current = null;
      }
    })();

    autoCaptureLoopRef.current = loop;
    await loop;
  }

  async function saveCapture(capture: ClinicalCaptureResult) {
    if (savingRef.current) return;
    if (!study) return;
    savingRef.current = true;
    setSaving(true);
    setStatus('saving');
    setMessage('Guardando imagen...');
    try {
      const currentSlot = selectedSlotRef.current;
      const currentImages = [...imagesRef.current, ...savedImagesRef.current];
      const saved = await saveCapturedRadiograph(openViewerDb(), {
        study,
        existingImages: currentImages,
        result: capture,
        sliders: slidersRef.current,
        invert: invertRef.current,
        targetSlot: currentSlot,
      });
      savedResultRef.current = capture;
      setSavedImages(current => {
        const next = [...current, saved];
        savedImagesRef.current = next;
        return next;
      });
      onSaved(saved);
      setWarning(null);
      const slotStateNow = resolveCaptureSlot({
        sAlignment: study.sAlignment,
        description: study.sDescription,
        images: [...imagesRef.current, ...savedImagesRef.current, saved],
        studyId: study.studyId,
        selectedSlot: currentSlot,
      });
      const occupiedWithSave = new Set(slotStateNow.occupiedSlots);
      if (saved.iArrayPos != null) occupiedWithSave.add(saved.iArrayPos);
      const nextSlot = nextCaptureSlot({
        occupiedSlots: occupiedWithSave,
        currentSlot,
        layout: slotStateNow.layout,
      });
      if (nextSlot !== null) {
        selectedSlotRef.current = nextSlot;
        setSelectedSlot(nextSlot);
        setResult(null);
        setStatus('waiting');
        setMessage('Esperando disparo de rayos X...');
        setUsbDebug(prev => ({ ...prev, state: 'armed', lastError: null }));
      } else {
        setResult(null);
        setStatus('complete');
        setMessage('Serie completa — todas las ranuras están ocupadas.');
        setUsbDebug(prev => ({ ...prev, state: 'ready' }));
        autoCaptureAbortRef.current?.abort();
      }
    } catch (error) {
      setStatus('error');
      setMessage(errorMessage(error));
      setUsbDebug(prev => ({ ...prev, state: 'error', lastError: errorMessage(error) }));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function save() {
    const current = resultRef.current ?? result;
    if (!current) return;
    await saveCapture(current);
  }

  function retake() {
    if (busy || saving) return;
    setResult(null);
    setStatus('idle');
    setMessage('');
    setWarning(null);
    setUsbDebug(prev => ({ ...prev, state: 'armed' }));
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const generation = ++generationRef.current;
    rendererRef.current = createPreviewRenderer(canvas, { width: WIDTH, height: HEIGHT });
    const pendingTeardown = teardownRef.current;
    const startup = (async () => {
      // A StrictMode remount must not connect while the previous teardown is
      // still releasing the shared controller.
      if (pendingTeardown) await pendingTeardown;
      const info = await connectExistingWebUsb();
      if (generationRef.current !== generation) return;
      if (!info) {
        setUsbDebug(prev => ({ ...prev, connected: false, state: 'disconnected' }));
        setStatus('idle');
        setMessage('No se encontró dispositivo USB');
        return;
      }
      setUsbDebug(prev => ({ ...prev, connected: true, state: 'initializing' }));
      setStatus('waiting');
      setMessage('Esperando disparo de rayos X...');
    })().catch(() => {
      setUsbDebug(prev => ({ ...prev, connected: false, state: 'disconnected' }));
      setStatus('idle');
      setMessage('No se encontró dispositivo USB');
    });
    startupPromiseRef.current = startup;
    return () => {
      generationRef.current += 1;
      abortRef.current?.abort();
      rezeroAbortRef.current?.abort();
      autoCaptureAbortRef.current?.abort();
      const pending = [
        startupPromiseRef.current,
        rezeroPromiseRef.current,
        autoCaptureLoopRef.current,
      ].filter((promise): promise is Promise<void> => promise !== null);
      teardownRef.current = (async () => {
        await Promise.allSettled(pending);
        await disconnect();
      })().catch(() => {
        // The shared controller may already be disconnected; never block unmount.
      });
    };
  }, []);

  // Auto-start capture loop once sensor is connected and initialized
  useEffect(() => {
    if ((status === 'idle' || status === 'waiting') && usbDebug.connected && !autoCaptureLoopRef.current) {
      if (status === 'idle') {
        setStatus('waiting');
        setMessage('Esperando disparo de rayos X...');
      }
      void runAutoCaptureLoop();
    } else if ((status === 'error' || status === 'complete' || !usbDebug.connected) && autoCaptureLoopRef.current) {
      autoCaptureAbortRef.current?.abort();
      autoCaptureLoopRef.current = null;
    }
  }, [status, usbDebug.connected]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!result || !rendererRef.current) return;
    const toned = retoneMapFrame(result.decoded, sliders).tonemapped;
    rendererRef.current.render(invert ? Uint8Array.from(toned, value => 255 - value) : toned);
  }, [result, sliders, invert]);

  useEffect(() => {
    // Auto-capture loop handles save+advance; this covers manual capture mode only.
    if (autoCaptureLoopRef.current) return;
    if (!canAutoSave({
      enabled: autoSave,
      hasStudy: study !== null,
      hasResult: result !== null,
      busy,
      saving,
      status,
      alreadySaved: savedResultRef.current === result,
    })) return;
    void save();
  }, [autoSave, result, busy, saving, status, study]);

  const autoSliders = result?.sliders;
  const canSave = study !== null && result !== null && !busy && !saving;
  const presentation = STATUS_PRESENTATION[status];
  const statusBoxTone =
    status === 'waiting' ? 'bg-emerald-950 border-emerald-500/60 text-emerald-100'
    : status === 'transferring' || status === 'saving' ? 'bg-amber-400 border-amber-300 text-slate-950'
    : status === 'error' ? 'bg-rose-950/70 border-rose-400/50 text-rose-100'
    : status === 'complete' ? 'bg-emerald-900/60 border-emerald-400/50 text-emerald-100'
    : 'bg-white/5 border-white/10 text-clinical-ink';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm">
      <section
        className="ds-glass ds-rim flex h-[94vh] max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sensor-capture-title"
      >
        <header className="flex flex-wrap items-center justify-between gap-3 pb-3">
          <div>
            <h2 id="sensor-capture-title" className="text-base font-semibold text-clinical-ink">
              Sensor de Rayos X Intraoral
            </h2>
            <p className="text-xs text-clinical-muted">
              {study
                ? `${study.patientName} · ${formatClinicalDateTime(study.studyDate)}`
                : 'Seleccione un estudio de paciente antes de guardar.'}
              {' · '}
              {mode === 'local' ? 'Modo local de prueba' : 'Modo clínico'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${presentation.toneClass}`}
              data-status-tone={presentation.ariaTone}
              role="status"
              aria-live="polite"
            >
              {presentation.label}
            </span>
            <button
              type="button"
              autoFocus
              className={BUTTON_CLASSES}
              onClick={onClose}
              aria-label="Cerrar captura por sensor"
            >
              Cerrar
            </button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[17rem_minmax(0,1fr)_16rem]">
          <div className="flex min-h-0 flex-col gap-2 overflow-y-auto" aria-label="Estado y acciones de captura">
            <div className="grid gap-1.5 rounded-xl bg-white/5 p-2 text-xs text-clinical-ink">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[0.7rem] uppercase tracking-wide text-clinical-muted">Información</span>
                <span className={`rounded-full border px-2 py-0.5 font-semibold ${presentation.toneClass}`} data-status-tone={presentation.ariaTone}>
                  {presentation.label}
                </span>
              </div>
              {!usbDebug.connected && status !== 'connecting' ? (
                <div className="grid gap-2">
                  <p className="min-h-[3rem] rounded-lg border border-red-500/60 bg-red-600 px-3 py-3 text-sm font-semibold text-white" role="status" aria-live="polite">
                    No se encontró dispositivo USB
                  </p>
                  <button
                    type="button"
                    className={COMPACT_PRIMARY_BUTTON_CLASSES}
                    onClick={() => { void connectSensor(); }}
                    aria-label="Conectar sensor USB"
                  >
                    Conectar Sensor USB
                  </button>
                </div>
              ) : (
                <p className={`min-h-[3rem] rounded-lg border px-3 py-3 text-sm font-semibold ${statusBoxTone}`} role="status" aria-live="polite">
                  {message || 'Inicializando sensor...'}
                </p>
              )}
              {warning && (
                <p className="rounded-lg border border-amber-400/40 bg-amber-500/10 p-2 text-amber-200" role="alert">
                  {warning}
                </p>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[0.7rem] uppercase tracking-wide text-clinical-muted">Calibraciones / Configuración Avanzada</span>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-slate-950/40 p-2">
                  <dt className="text-[0.65rem] uppercase text-clinical-muted">Línea base</dt>
                  <dd className="font-mono text-xs">{metricText(telemetry.baseline)}</dd>
                </div>
                <div className="rounded-lg bg-slate-950/40 p-2">
                  <dt className="text-[0.65rem] uppercase text-clinical-muted">Señal máxima</dt>
                  <dd className="font-mono text-xs">{telemetry.peakSignal.toFixed(1)}</dd>
                </div>
                <div className="rounded-lg bg-slate-950/40 p-2">
                  <dt className="text-[0.65rem] uppercase text-clinical-muted">Píxeles defectuosos</dt>
                  <dd className="font-mono text-xs">{telemetry.bad}</dd>
                </div>
              </dl>
              <label className="flex items_center justify-between gap-2" htmlFor="sensor-sensitivity">
                <span className="text-[0.7rem] uppercase tracking-wide text-clinical-muted">Sensibilidad</span>
                <select
                  id="sensor-sensitivity"
                  className={`${CONTROL_CLASSES} rounded-md border border-slate-500/40 bg-slate-950/60 px-2 py-1`}
                  value={sensitivity}
                  onChange={event => changeSensitivity(event.target.value as TriggerSensitivity)}
                  aria-label="Sensibilidad del disparo de rayos X"
                >
                  <option value="low">Baja ({TRIGGER_SENSITIVITY_MARGINS.low})</option>
                  <option value="normal">Normal ({TRIGGER_SENSITIVITY_MARGINS.normal})</option>
                  <option value="high">Alta ({TRIGGER_SENSITIVITY_MARGINS.high})</option>
                </select>
              </label>
              <button
                type="button"
                className={`${COMPACT_BUTTON_CLASSES} w-full`}
                onClick={rezero}
                disabled={
                  busy ||
                  rezeroing ||
                  status === 'connecting' ||
                  status === 'calibrating' ||
                  status === 'transferring'
                }
                aria-label="Reiniciar línea base"
              >
                Reiniciar Línea Base
              </button>
            </div>

            <div className="grid gap-1.5 rounded-xl bg-white/5 p-2 text-xs text-clinical-ink">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[0.7rem] uppercase tracking-wide text-clinical-muted">Ubicación de Dientes</span>
                <span className="text-[0.7rem] text-clinical-muted">Posición {selectedSlot + 1}</span>
              </div>
              <div>
                <p className="font-semibold">SAlignment {study?.sAlignment ?? '—'} · {layout.label}</p>
                <p className="text-clinical-muted">Descripción {study?.sDescription || '—'}</p>
              </div>
              <div
                className="grid gap-1"
                style={{ gridTemplateColumns: `repeat(${slotColumns}, minmax(0, 1fr))` }}
                role="group"
                aria-label="Matriz de ranuras de captura"
              >
                {slotNumbers.map(slot => {
                  const occupied = occupiedSlots.has(slot);
                  const selected = slot === slotState.selectedSlot;
                  return (
                    <button
                      key={slot}
                      type="button"
                      className={`${CONTROL_CLASSES} rounded-md border px-2 py-1 font-mono text-xs transition hover:bg-white/10 ${
                        selected
                          ? 'border-sky-400 bg-sky-500/20 text-sky-100'
                          : occupied
                          ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100'
                          : 'border-slate-500/40 bg-slate-950/40 text-clinical-muted'
                      }`}
                      onClick={() => setSelectedSlot(slot)}
                      aria-label={`Ranura ${slot + 1}${occupied ? ', ocupada' : ''}${selected ? ', seleccionada' : ''}`}
                      aria-pressed={selected}
                    >
                      {slot + 1}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-1.5">
              <button
                type="button"
                className={COMPACT_PRIMARY_BUTTON_CLASSES}
                onClick={save}
                disabled={!canSave || status === 'saved'}
                aria-label="Guardar"
              >
                Guardar
              </button>
              <button
                type="button"
                className={COMPACT_BUTTON_CLASSES}
                onClick={retake}
                disabled={!result || busy || saving}
                aria-label="Repetir radiografía"
              >
                Repetir
              </button>
              <label className="flex items-center gap-1.5 text-xs text-clinical-ink">
                <input
                  type="checkbox"
                  checked={autoSave}
                  onChange={event => setAutoSave(event.target.checked)}
                  className={`h-4 w-4 accent-sky-500 ${CONTROL_CLASSES}`}
                  aria-label="Guardado automático en el estudio"
                />
                Guardado automático en el estudio
              </label>
              <p className="text-[0.7rem] text-clinical-muted">
                Las capturas guardadas permanecen en este navegador.
              </p>
            </div>
          </div>

          <div className="relative grid min-h-0 place-items-center overflow-hidden rounded-xl bg-slate-950">
            <canvas
              ref={canvasRef}
              width={WIDTH}
              height={HEIGHT}
              className="max-h-full max-w-full object-contain"
              aria-label="Vista previa de radiografía en vivo"
            />
            {!result && (
              <p className="absolute inset-x-3 bottom-3 text-center text-xs text-slate-300">
                Esperando exposición de rayos X...
              </p>
            )}
            <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap justify-center gap-2 text-[0.7rem] text-slate-100">
              <span className="rounded-md bg-slate-900/80 px-2 py-1">F34 {sliders.f34}</span>
              <span className="rounded-md bg-slate-900/80 px-2 py-1">F38 {sliders.f38}</span>
              <span className="rounded-md bg-slate-900/80 px-2 py-1">Ranura {selectedSlot + 1}</span>
              <span className="rounded-md bg-slate-900/80 px-2 py-1">{layout.label}</span>
            </div>
          </div>

          <aside className="ds-rim flex min-h-0 flex-col gap-2 overflow-y-auto rounded-xl bg-white/5 p-3" aria-label="Controles de tono">
            <button
              type="button"
              className={`${BUTTON_CLASSES} w-full`}
              onClick={() => setToneOpen(open => !open)}
              aria-expanded={toneOpen}
              aria-controls="sensor-tone-controls"
            >
              Controles de tono {toneOpen ? '▾' : '▸'}
            </button>
            {toneOpen && (
              <div id="sensor-tone-controls" className="grid gap-3 text-xs text-clinical-ink">
                <label className="grid gap-1" htmlFor="sensor-f34">
                  <span className="flex justify-between gap-2">
                    <span>F34 (ventana baja)</span>
                    <span className="font-mono">{sliders.f34}</span>
                  </span>
                  <input
                    id="sensor-f34"
                    type="range"
                    min={0}
                    max={4095}
                    value={sliders.f34}
                    onChange={event => setSliders(current => ({ ...current, f34: Number(event.target.value) }))}
                    className={`w-full accent-sky-500 ${CONTROL_CLASSES}`}
                  />
                </label>
                <label className="grid gap-1" htmlFor="sensor-f38">
                  <span className="flex justify-between gap-2">
                    <span>F38 (ventana alta)</span>
                    <span className="font-mono">{sliders.f38}</span>
                  </span>
                  <input
                    id="sensor-f38"
                    type="range"
                    min={0}
                    max={4095}
                    value={sliders.f38}
                    onChange={event => setSliders(current => ({ ...current, f38: Number(event.target.value) }))}
                    className={`w-full accent-sky-500 ${CONTROL_CLASSES}`}
                  />
                </label>
                <label className="grid gap-1" htmlFor="sensor-gamma">
                  <span className="flex justify-between gap-2">
                    <span>Gamma</span>
                    <span className="font-mono">{sliders.gamma.toFixed(2)}</span>
                  </span>
                  <input
                    id="sensor-gamma"
                    type="range"
                    min={0.1}
                    max={3}
                    step={0.05}
                    value={sliders.gamma}
                    onChange={event => setSliders(current => ({ ...current, gamma: Number(event.target.value) }))}
                    className={`w-full accent-sky-500 ${CONTROL_CLASSES}`}
                  />
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={invert}
                    onChange={event => setInvert(event.target.checked)}
                    className={`h-4 w-4 accent-sky-500 ${CONTROL_CLASSES}`}
                    aria-label="Invertir escala de grises"
                  />
                  Invertir escala de grises
                </label>
                <button
                  type="button"
                  className={BUTTON_CLASSES}
                  disabled={!autoSliders}
                  onClick={() => autoSliders && setSliders(autoSliders)}
                  aria-label="Restablecer ventana automática"
                >
                  Restablecer Ventana Automática
                </button>
              </div>
            )}

            {/* USB Debug / Status line */}
            <button
              type="button"
              className={`${BUTTON_CLASSES} w-full text-left justify-start`}
              onClick={() => setUsbDebugOpen(open => !open)}
              aria-expanded={usbDebugOpen}
              aria-controls="usb-debug-panel"
            >
              Depuración USB {usbDebugOpen ? '▾' : '▸'}
            </button>
            {usbDebugOpen && (
              <div id="usb-debug-panel" className="grid gap-2 text-[0.65rem] font-mono text-clinical-muted bg-slate-950/40 rounded p-2">
                <div className="flex items-center gap-2">
                  <span>Dispositivo:</span>
                  <span className={usbDebug.connected ? 'text-emerald-400' : 'text-rose-400'}>
                    {usbDebug.connected ? 'Conectado (0x04b4:0x0042)' : 'Desconectado'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span>Estado:</span>
                  <span className={
                    usbDebug.state === 'armed' ? 'text-green-400' :
                    usbDebug.state === 'triggered' ? 'text-amber-400' :
                    usbDebug.state === 'ready' ? 'text-cyan-400' :
                    usbDebug.state === 'error' ? 'text-rose-400' :
                    usbDebug.state === 'initializing' ? 'text-indigo-400' : 'text-slate-400'
                  }>
                    {usbDebug.state === 'armed' ? 'ARMADO (Esperando rayos X)' : usbDebug.state.toUpperCase()}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span>Último ADC 0xb8:</span>
                  <span>{usbDebug.lastStatusByte != null ? `0x${usbDebug.lastStatusByte.toString(16).padStart(4, '0')}` : '—'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span>Delta respecto a la línea base:</span>
                  <span className={usbDebug.lastDelta >= 10 ? 'text-amber-400' : 'text-slate-400'}>
                    {usbDebug.lastDelta >= 0 ? '+' : ''}{usbDebug.lastDelta}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span>LÍNEA BASE:</span>
                  <span className={baseline != null ? 'text-emerald-400' : 'text-slate-400'}>
                    {baseline != null ? baseline : '—'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span>SEÑAL MÁXIMA:</span>
                  <span className={peakSignal != null ? 'text-emerald-400' : 'text-slate-400'}>
                    {peakSignal != null ? peakSignal : '—'}
                  </span>
                </div>
                {usbDebug.lastError && (
                  <div className="text-rose-400">Error: {usbDebug.lastError}</div>
                )}
              </div>
            )}
          </aside>
        </div>
      </section>
    </div>
  );
}