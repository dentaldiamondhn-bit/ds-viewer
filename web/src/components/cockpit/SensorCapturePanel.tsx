'use client';

import { useEffect, useRef, useState } from 'react';
import {
  HEIGHT,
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
  TRIGGER_SENSITIVITY_MARGINS,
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

const COMPACT_BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs font-medium text-clinical-ink outline-none transition ' +
  'hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40';

const PRIMARY_COMPACT_CLASSES =
  'ds-rim rounded-lg px-4 py-1.5 text-xs font-medium text-sky-100 outline-none transition ' +
  'bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/40 focus-visible:ring-2 focus-visible:ring-sky-400 ' +
  'disabled:cursor-not-allowed disabled:opacity-40';

const CLOSE_BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs font-medium text-clinical-ink outline-none transition ' +
  'bg-white/5 hover:bg-white/10 border border-white/10 focus-visible:ring-2 focus-visible:ring-sky-400';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Hands-free Intraoral X-Ray Sensor capture panel.
 * Simplified glassmorphic 2-column layout matching native DS Viewer.
 * Uses hardware trigger (CMD_B5) + frame validation for true X-ray detection.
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
  const baselineRef = useRef<number | null>(null);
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

  const [sensitivity, setSensitivity] = useState<TriggerSensitivity>('normal');
  const [maxDeltaSeen, setMaxDeltaSeen] = useState<number>(0);
  const [pollCount, setPollCount] = useState<number>(0);
  const [configExpanded, setConfigExpanded] = useState(false);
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
        ? `Radiografía de ${WIDTH}×${HEIGHT} capturada.`
        : capturePrompt(mapped, 'immediate'),
    );
  };

  const handleTelemetry = (next: TriggerTelemetry) => {
    setTelemetry(previous => mergeTelemetry(previous, next));
    const delta = next.baseline != null ? Math.abs(next.signal - next.baseline) : 0;
    if (delta > maxDeltaSeen) setMaxDeltaSeen(delta);
    if (next.baseline !== null) baselineRef.current = next.baseline;
    if (next.cycle !== undefined && next.cycle > 0) {
      setPollCount(next.cycle);
    }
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
    setMessage(`Radiografía de ${WIDTH}×${HEIGHT} capturada.`);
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
      const errorMsg = errorMessage(error);
      setUsbDebug(prev => ({ ...prev, connected: false, state: 'disconnected', lastError: errorMsg }));
      setMessage(`No se encontró dispositivo USB: ${errorMsg}`);
    }
  }

  async function runAutoCaptureLoop() {
    if (autoCaptureLoopRef.current) return;

    const controller = new AbortController();
    autoCaptureAbortRef.current = controller;

    const loop = (async () => {
      try {
        while (!controller.signal.aborted) {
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

          busyRef.current = true;
          setBusy(true);
          setUsbDebug(prev => ({ ...prev, state: 'armed' }));

          try {
            setStatus('waiting');
            setMessage('Esperando disparo de rayos X...');
            // Use auto-trigger mode with hardware trigger + frame validation
            const captureResult = await acquireClinicalRadiograph({
              mode: 'auto-trigger',
              signal: controller.signal,
              onStatus: handleStatus,
              onTelemetry: handleTelemetry,
            });
            applyResult(captureResult);

            if (autoSaveRef.current && study) {
              await saveCapture(captureResult);
            } else if (study) {
              setStatus('ready');
              setMessage(`Radiografía de ${WIDTH}×${HEIGHT} capturada.`);
              while (!controller.signal.aborted && !autoSaveRef.current && resultRef.current !== null && savedResultRef.current !== resultRef.current) {
                await new Promise(resolve => setTimeout(resolve, 150));
              }
            }
          } catch (error) {
            if (!controller.signal.aborted) {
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
      })().catch(() => {});
    };
  }, []);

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

  const canSave = study !== null && result !== null && !busy && !saving;
  const presentation = STATUS_PRESENTATION[status];

  const getStatusBoxClass = () => {
    if (!usbDebug.connected && status !== 'connecting') return 'bg-red-950/85 border-red-500/50 text-red-100';
    if (status === 'waiting') return 'bg-emerald-950/90 border-emerald-500/50 text-emerald-100';
    if (status === 'transferring' || status === 'saving') return 'bg-amber-400/90 border-amber-300 text-slate-950 font-medium';
    if (status === 'error') return 'bg-rose-950/70 border-rose-400/50 text-rose-100';
    if (status === 'complete') return 'bg-emerald-900/60 border-emerald-400/50 text-emerald-100';
    return 'bg-white/5 border-white/10 text-clinical-ink';
  };

  const getStatusMessage = () => {
    if (!usbDebug.connected && status !== 'connecting') return 'No se encontró dispositivo USB';
    return message || 'Inicializando sensor...';
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm">
      <section
        className="ds-glass ds-rim flex flex-col h-[86vh] max-h-[86vh] w-full max-w-4xl overflow-hidden rounded-2xl p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sensor-capture-title"
      >
        <header className="flex items-center justify-between gap-3 pb-3 border-b border-white/10 shrink-0">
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
          <button
            type="button"
            autoFocus
            className={CLOSE_BUTTON_CLASSES}
            onClick={onClose}
            aria-label="Cerrar"
          >
            Cerrar
          </button>
        </header>

        <div className="flex-1 min-h-0 flex gap-3 overflow-hidden">
          {/* Left Column - Fixed width, full height, flex column */}
          <div className="w-[260px] shrink-0 h-full min-h-0 flex flex-col gap-2">
            {/* Top: Compact control card */}
            <div className="ds-rim rounded-xl bg-white/5 p-2.5 border border-white/10 space-y-2 shrink-0">
              {/* Calibraciones / Configuración Avanzada side-by-side */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  className="ds-rim rounded-lg px-2 py-1 text-[11px] font-medium text-clinical-ink outline-none transition hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
                  onClick={rezero}
                  disabled={busy || rezeroing || status === 'connecting' || status === 'calibrating' || status === 'transferring'}
                  aria-label="Calibrar línea base"
                >
                  Calibraciones
                </button>
                                <button
                  type="button"
                  className="ds-rim rounded-lg px-2 py-1 text-[11px] font-medium text-clinical-ink outline-none transition hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={busy || status === 'connecting' || status === 'calibrating' || status === 'transferring'}
                  aria-label="Configuración avanzada"
                  onClick={() => setConfigExpanded(c => !c)}
                >
                  Config. Avanzada {configExpanded ? '▾' : '▴'}
                </button>
              </div>

              {/* Configuración Avanzada expanded panel */}
              {configExpanded && (
                <div className="ds-rim rounded-lg bg-slate-950/40 p-2 space-y-2 border border-white/10 animate-slide-down">
                  <div className="grid grid-cols-2 gap-2 text-[10px]">
                    <div>
                      <span className="text-clinical-muted">Base</span>
                      <div className="font-mono text-xs text-clinical-ink">{telemetry.baseline ?? '—'}</div>
                    </div>
                    <div>
                      <span className="text-clinical-muted">Actual</span>
                      <div className="font-mono text-xs text-clinical-ink">{usbDebug.lastStatusByte ?? '—'}</div>
                    </div>
                    <div>
                      <span className="text-clinical-muted">Δ max</span>
                      <div className="font-mono text-xs text-clinical-ink">{maxDeltaSeen}</div>
                    </div>
                    <div>
                      <span className="text-clinical-muted">Umbral</span>
                      <div className="font-mono text-xs text-clinical-ink">{TRIGGER_SENSITIVITY_MARGINS[sensitivity]}</div>
                    </div>
                    <div>
                      <span className="text-clinical-muted">Polls USB</span>
                      <div className="font-mono text-xs text-clinical-ink">{pollCount}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="w-full ds-rim rounded-lg px-2 py-1.5 text-[11px] font-medium text-sky-100 outline-none transition bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/40 focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
                    onClick={() => {
                      if (telemetry.baseline !== null) {
                        setMaxDeltaSeen(TRIGGER_SENSITIVITY_MARGINS[sensitivity] + 10);
                      }
                    }}
                    disabled={!usbDebug.connected || status !== 'waiting'}
                    aria-label="Disparo manual (forzar captura)"
                  >
                    Disparo manual (forzar captura)
                  </button>
                </div>
              )}

              {/* Sensibilidad - own row */}
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs text-clinical-muted" htmlFor="sensor-sensitivity">Sensibilidad</label>
                <select
                  id="sensor-sensitivity"
                  className="ds-rim rounded-md border border-slate-500/40 bg-slate-950/60 px-2 py-1 text-[11px] min-w-[100px]"
                  value={sensitivity}
                  onChange={event => changeSensitivity(event.target.value as TriggerSensitivity)}
                  aria-label="Sensibilidad del disparo de rayos X"
                >
                  <option value="low">Baja (500)</option>
                  <option value="normal">Normal (250)</option>
                  <option value="high">Alta (150)</option>
                </select>
              </div>

              {/* Avance auto. - own row */}
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={autoSave}
                  onChange={event => setAutoSave(event.target.checked)}
                  className="h-3.5 w-3.5 accent-sky-500"
                  aria-label="Avance automático"
                />
                <span className="text-clinical-ink">Avance auto.</span>
              </label>
            </div>

            {/* Middle: Ubicación de Dientes mini-grid - flex-1 fills available space */}
            <div className="ds-rim rounded-xl bg-white/5 p-2.5 border border-white/10 flex-1 min-h-0 overflow-y-auto">
              <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
                <span className="text-[0.65rem] uppercase tracking-wide text-clinical-muted">Ubicación de Dientes</span>
                <span className="text-[0.65rem] text-clinical-muted">Posición {selectedSlot + 1}</span>
              </div>
              <div className="shrink-0">
                <p className="font-semibold text-[11px] text-clinical-ink">SAlignment {study?.sAlignment ?? '—'} · {layout.label}</p>
                <p className="text-[10px] text-clinical-muted">Descripción {study?.sDescription || '—'}</p>
              </div>
              <div
                className="mt-2 grid gap-1 flex-1 min-h-0"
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
                      className={`ds-rim rounded-md border px-1.5 py-1 font-mono text-[11px] transition hover:bg-white/5 h-6 ${selected
                        ? 'border-sky-400 ring-2 ring-sky-400/50 bg-sky-500/10 text-sky-100'
                        : occupied
                        ? 'border-emerald-500/50 bg-emerald-900/40 text-emerald-100'
                        : 'border-white/10 bg-slate-950/60 text-clinical-muted'}`}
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

            {/* Bottom: Información status card - always visible with shrink-0 */}
            <div className="shrink-0 ds-rim rounded-xl border p-2.5">
              <div className={getStatusBoxClass() + ' rounded-lg h-16 flex items-center justify-center p-2'}>
                <p className="text-sm font-semibold text-center" role="status" aria-live="polite">
                  {getStatusMessage()}
                </p>
              </div>
              {/* Connect button when disconnected - full width */}
              {!usbDebug.connected && status !== 'connecting' && (
                <button
                  type="button"
                  className="mt-2 w-full ds-rim rounded-lg py-1.5 px-3 text-xs font-medium text-sky-100 outline-none transition bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/40 focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
                  onClick={connectSensor}
                  aria-label="Conectar sensor USB"
                >
                  Conectar Sensor USB
                </button>
              )}
            </div>
          </div>

          {/* Right Column - Radiograph Preview - flex-1 fills remaining space */}
          <div className="flex-1 min-w-0 flex flex-col gap-2">
            <div className="ds-rim flex-1 min-h-0 rounded-xl bg-black/60 border border-white/10 relative overflow-hidden">
              <canvas
                ref={canvasRef}
                width={WIDTH}
                height={HEIGHT}
                className="w-full h-full object-contain"
                aria-label="Vista previa de radiografía en vivo"
              />
              {/* Secondary connect button in preview pane when disconnected */}
              {!result && !usbDebug.connected && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4">
                  <p className="text-center text-xs text-slate-400">Conecte el sensor para comenzar</p>
                  <button
                    type="button"
                    className="ds-rim rounded-lg px-4 py-1.5 text-xs font-medium text-sky-100 outline-none transition bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/40 focus-visible:ring-2 focus-visible:ring-sky-400"
                    onClick={connectSensor}
                    aria-label="Conectar sensor USB"
                  >
                    Conectar Sensor USB
                  </button>
                </div>
              )}
              {!result && usbDebug.connected && (
                <p className="absolute inset-x-3 bottom-3 text-center text-xs text-slate-300">
                  Esperando exposición de rayos X...
                </p>
              )}
              <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap justify-center gap-2 text-[0.7rem] text-slate-100">
                <span className="rounded-md bg-slate-900/80 px-2 py-1">Ranura {selectedSlot + 1}</span>
                <span className="rounded-md bg-slate-900/80 px-2 py-1">{layout.label}</span>
              </div>
            </div>
            {/* Footer with Guardar button - shrink-0 */}
            <div className="shrink-0 flex items-center justify-end gap-2">
              <button
                type="button"
                className={PRIMARY_COMPACT_CLASSES}
                onClick={save}
                disabled={!canSave || status === 'saved'}
                aria-label="Guardar"
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}