'use client';

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  applyBrightnessContrast,
  applyClahe,
  applyGamma,
  applyInvert,
  applyUnsharpMask,
  rotate90,
} from './filters.ts';
import { applyClinicalPreset, CLINICAL_PRESETS } from '../../lib/ds-viewer/clinicalPresets.ts';
import { measureMm } from './calibration.ts';
import CalibrationDialog from './CalibrationDialog.tsx';
import {
  canUsePublicUrl,
  getDisplayBlob,
  openViewerDb,
  putImageBlob,
  type StoredSensorFrame,
} from '../../lib/ds-viewer/db.ts';
import { getSensorFrame } from '../../lib/ds-viewer/localCapture.ts';
import { shouldCacheLoadedImage } from '../../lib/ds-viewer/imageCache.ts';
import type {
  ClinicImage,
  EnhancementPreset,
  ImageAnnotations,
  RulerLine,
} from '../../lib/ds-viewer/types.ts';
import { sensorWindowDefaults, toneMapSensorFrame } from './sensorWindow.ts';

export interface XrayCanvasProps {
  image: ClinicImage;
  annotations: ImageAnnotations;
  onChange: (annotations: ImageAnnotations) => void;
  /** Controlled filter state — owned by the editor shell (EditorDrawer). */
  brightness: number;
  contrast: number;
  gamma: number;
  clahe: boolean;
  sharpen: boolean;
  invert: boolean;
  onBrightnessChange: (v: number) => void;
  onContrastChange: (v: number) => void;
  onGammaChange: (v: number) => void;
  onClaheChange: (v: boolean) => void;
  onSharpenChange: (v: boolean) => void;
  onInvertChange: (v: boolean) => void;
  /** Sensor-frame windowing (only when a raw frame exists). */
  f34: number;
  f38: number;
  onF34Change: (v: number) => void;
  onF38Change: (v: number) => void;
  /** Viewport state. */
  zoom: number;
  pan: { x: number; y: number };
  turns: number;
  onZoomChange: (v: number) => void;
  onPanChange: (p: { x: number; y: number }) => void;
  onTurnsChange: (v: number) => void;
  /** Tool mode: pan | ruler | calibrate. */
  mode: 'pan' | 'ruler' | 'calibrate';
  onModeChange: (v: 'pan' | 'ruler' | 'calibrate') => void;
  /** Quick actions. */
  onResetView: () => void;
  onResetFilters: () => void;
  onResetSensorWindow: () => void;
  onClearRulers: () => void;
  /** Sensor frame available for true F34/F38 windowing. */
  sensorFrame?: StoredSensorFrame | null;
}

interface Point {
  x: number;
  y: number;
}

type LoadState = 'loading' | 'ready' | 'unavailable';

interface Source {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

type Drag =
  | { kind: 'pan'; clientX: number; clientY: number; panX: number; panY: number }
  | { kind: 'measure'; start: Point };

const FIT_WIDTH = 720;
const FIT_HEIGHT = 440;

let lineSequence = 0;
function nextLineId(): string {
  lineSequence += 1;
  return `ruler-${Date.now().toString(36)}-${lineSequence}`;
}

function toDisplay(point: Point, width: number, height: number, turns: number): Point {
  switch (turns % 4) {
    case 1: return { x: height - 1 - point.y, y: point.x };
    case 2: return { x: width - 1 - point.x, y: height - 1 - point.y };
    case 3: return { x: point.y, y: width - 1 - point.x };
    default: return { x: point.x, y: point.y };
  }
}

function fromDisplay(point: Point, width: number, height: number, turns: number): Point {
  switch (turns % 4) {
    case 1: return { x: point.y, y: height - 1 - point.x };
    case 2: return { x: width - 1 - point.x, y: height - 1 - point.y };
    case 3: return { x: width - 1 - point.y, y: point.x };
    default: return { x: point.x, y: point.y };
  }
}

function clampPoint(point: Point, width: number, height: number): Point {
  return {
    x: Math.max(0, Math.min(width - 1, Math.round(point.x))),
    y: Math.max(0, Math.min(height - 1, Math.round(point.y))),
  };
}

/**
 * Radiograph canvas with transient pan/zoom/filter exploration and committed
 * calibration, ruler lines and enhancement presets. All filter/viewport state
 * is controlled by the parent editor shell; this component owns only image
 * loading and pointer interaction.
 */
export default function XrayCanvas({
  image,
  annotations,
  onChange,
  brightness,
  contrast,
  gamma,
  clahe,
  sharpen,
  invert,
  onBrightnessChange,
  onContrastChange,
  onGammaChange,
  onClaheChange,
  onSharpenChange,
  onInvertChange,
  f34,
  f38,
  onF34Change,
  onF38Change,
  zoom,
  pan,
  turns,
  onZoomChange,
  onPanChange,
  onTurnsChange,
  mode,
  onModeChange,
  onResetView,
  onResetFilters,
  onResetSensorWindow,
  onClearRulers,
  sensorFrame,
}: XrayCanvasProps) {
  const [status, setStatus] = useState<LoadState>('loading');
  const [source, setSource] = useState<Source | null>(null);
  const [preview, setPreview] = useState<{ start: Point; end: Point } | null>(null);
  const [calibrationPixels, setCalibrationPixels] = useState<number | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Drag | null>(null);

  // Prefer the offline JPEG cache; fall back to the synced public URL.
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setStatus('loading');
    setSource(null);

    async function load() {
      const db = openViewerDb();

      try {
        const frame = await getSensorFrame(db, image.imageId);
        if (frame && !cancelled) {
          const defaults = sensorWindowDefaults(frame);
          setSensorFrameLocal(frame);
          onF34Change(defaults.f34);
          onF38Change(defaults.f38);
          onGammaChange(defaults.gamma);
          setSource(toneMapSensorFrame(frame, defaults.f34, defaults.f38));
          setStatus('ready');
          return;
        }
      } catch {
        // No raw frame available: continue with the cached JPEG path.
      }

      let src: string | null = null;
      let fromCache = false;
      try {
        const cached = await getDisplayBlob(db, image);
        if (cached && !cancelled) {
          objectUrl = URL.createObjectURL(cached);
          src = objectUrl;
          fromCache = true;
        }
      } catch {
        // IndexedDB unavailable: keep going with the network URL.
      }
      if (cancelled) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        return;
      }
      if (!src && canUsePublicUrl(image)) src = image.publicUrl;
      if (!src) {
        setStatus('unavailable');
        return;
      }

      const jpeg = new Image();
      jpeg.crossOrigin = 'anonymous';
      jpeg.onload = () => {
        if (cancelled) return;
        try {
          const offscreen = document.createElement('canvas');
          offscreen.width = jpeg.naturalWidth;
          offscreen.height = jpeg.naturalHeight;
          const context = offscreen.getContext('2d', { willReadFrequently: true });
          if (!context) {
            setStatus('unavailable');
            return;
          }
          context.drawImage(jpeg, 0, 0);
          const rgba = context.getImageData(0, 0, offscreen.width, offscreen.height).data;
          const gray = new Uint8ClampedArray(offscreen.width * offscreen.height);
          for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
            gray[i] = Math.round(0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!);
          }
          setSource({ data: gray, width: offscreen.width, height: offscreen.height });
          setStatus('ready');
        } catch {
          setStatus('unavailable');
          return;
        }

        const publicUrl = canUsePublicUrl(image) ? image.publicUrl : null;
        if (shouldCacheLoadedImage({
          fromCache,
          decoded: true,
          hasPublicUrl: publicUrl !== null && publicUrl !== '',
        })) {
          void (async () => {
            try {
              const response = await fetch(publicUrl!);
              if (!response.ok) throw new Error(`JPEG fetch failed (${response.status})`);
              const blob = await response.blob();
              if (cancelled) return;
              await putImageBlob(db, image.imageId, blob, new Set([image.imageId]));
            } catch {
              // The decoded image is already on screen; caching is best-effort.
            }
          })();
        }
      };
      jpeg.onerror = () => {
        if (!cancelled) setStatus('unavailable');
      };
      jpeg.src = src;
    }

    void load();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [image.imageId, image.publicUrl]);

  // Re-window the retained raw frame without touching its calibrated words.
  useEffect(() => {
    if (!sensorFrame || status !== 'ready') return;
    setSource(toneMapSensorFrame(sensorFrame, f34, f38));
  }, [sensorFrame, f34, f38, status]);

  const displayWidth = source ? (turns % 2 === 0 ? source.width : source.height) : 0;
  const displayHeight = source ? (turns % 2 === 0 ? source.height : source.width) : 0;
  const fit = displayWidth > 0 && displayHeight > 0
    ? Math.min(FIT_WIDTH / displayWidth, FIT_HEIGHT / displayHeight, 1)
    : 1;
  const cssWidth = Math.max(1, Math.round(displayWidth * fit));
  const cssHeight = Math.max(1, Math.round(displayHeight * fit));

  // Chained, non-destructive Task 10 filters write the enhanced grayscale back.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !source || status !== 'ready') return;
    let data = applyBrightnessContrast(source.data, brightness, contrast);
    data = applyGamma(data, gamma);
    if (clahe) data = applyClahe(data, source.width, source.height);
    if (sharpen) data = applyUnsharpMask(data, source.width, source.height, 1, 1);
    if (invert) data = applyInvert(data);

    let width = source.width;
    let height = source.height;
    for (let turn = 0; turn < turns; turn++) {
      const rotated = rotate90(data, width, height);
      data = rotated.data;
      width = rotated.width;
      height = rotated.height;
    }

    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return;
    const output = context.createImageData(width, height);
    for (let i = 0, p = 0; i < data.length; i++, p += 4) {
      const value = data[i]!;
      output.data[p] = value;
      output.data[p + 1] = value;
      output.data[p + 2] = value;
      output.data[p + 3] = 255;
    }
    context.putImageData(output, 0, 0);
  }, [source, status, brightness, contrast, gamma, clahe, sharpen, invert, turns]);

  // Overlay redraw is cheap, so ruler previews never re-run the filter chain.
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !source || status !== 'ready') return;
    if (overlay.width !== displayWidth) overlay.width = displayWidth;
    if (overlay.height !== displayHeight) overlay.height = displayHeight;
    const context = overlay.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, displayWidth, displayHeight);
    context.font = `600 ${Math.max(12, Math.round(displayWidth / 60))}px ui-sans-serif, system-ui, sans-serif`;
    context.lineWidth = Math.max(1, Math.round(displayWidth / 400));
    context.strokeStyle = '#38bdf8';
    context.fillStyle = '#e0f2fe';
    context.shadowColor = 'rgba(0, 0, 0, 0.9)';
    context.shadowBlur = 4;
    context.textBaseline = 'bottom';

    const activeSource = source;
    const context2d = context;
    const draw = (start: Point, end: Point, label: string) => {
      const a = toDisplay(start, activeSource.width, activeSource.height, turns);
      const b = toDisplay(end, activeSource.width, activeSource.height, turns);
      context2d.beginPath();
      context2d.moveTo(a.x, a.y);
      context2d.lineTo(b.x, b.y);
      context2d.stroke();
      context2d.fillText(label, (a.x + b.x) / 2 + 6, (a.y + b.y) / 2 - 6);
    };

    for (const line of annotations.rulerLines) {
      const mm = measureMm(line, annotations.calibration) ?? line.mm;
      draw(
        { x: line.x1, y: line.y1 },
        { x: line.x2, y: line.y2 },
        mm === null ? 'not calibrated' : `${mm} mm`,
      );
    }
    if (preview) {
      const pixels = Math.round(Math.hypot(preview.end.x - preview.start.x, preview.end.y - preview.start.y) * 100) / 100;
      const measured = measureMm(
        { id: 'preview', x1: preview.start.x, y1: preview.start.y, x2: preview.end.x, y2: preview.end.y, mm: null },
        annotations.calibration,
      );
      draw(
        preview.start,
        preview.end,
        mode === 'calibrate' ? `${pixels} px` : measured === null ? 'not calibrated' : `${measured} mm`,
      );
    }
  }, [source, status, displayWidth, displayHeight, turns, annotations.rulerLines, annotations.calibration, preview, mode]);

  function locate(event: ReactPointerEvent<HTMLDivElement>): Point | null {
    const overlay = overlayRef.current;
    if (!overlay || !source || displayWidth === 0 || displayHeight === 0) return null;
    const rect = overlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const point = {
      x: Math.round(((event.clientX - rect.left) / rect.width) * displayWidth),
      y: Math.round(((event.clientY - rect.top) / rect.height) * displayHeight),
    };
    return clampPoint(fromDisplay(point, source.width, source.height, turns), source.width, source.height);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (status !== 'ready' || !source) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (mode === 'pan') {
      dragRef.current = {
        kind: 'pan',
        clientX: event.clientX,
        clientY: event.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      return;
    }
    const start = locate(event);
    if (!start) return;
    dragRef.current = { kind: 'measure', start };
    setPreview({ start, end: start });
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === 'pan') {
      onPanChange({
        x: drag.panX + event.clientX - drag.clientX,
        y: drag.panY + event.clientY - drag.clientY,
      });
      return;
    }
    const end = locate(event);
    if (end) setPreview({ start: drag.start, end });
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!drag || drag.kind !== 'measure') {
      setPreview(null);
      return;
    }
    const end = locate(event) ?? drag.start;
    setPreview(null);
    if (end.x === drag.start.x && end.y === drag.start.y) return;

    if (mode === 'calibrate') {
      const pixels = Math.hypot(end.x - drag.start.x, end.y - drag.start.y);
      setCalibrationPixels(Math.round(pixels * 100) / 100);
      return;
    }

    const line: RulerLine = {
      id: nextLineId(),
      x1: drag.start.x,
      y1: drag.start.y,
      x2: end.x,
      y2: end.y,
      mm: null,
    };
    const measured = measureMm(line, annotations.calibration);
    onChange({
      ...annotations,
      rulerLines: [...annotations.rulerLines, { ...line, mm: measured }],
    });
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setPreview(null);
  }

  // Sensor-frame state (loaded asynchronously from IndexedDB).
  const [localSensorFrame, setSensorFrameLocal] = useState<StoredSensorFrame | null>(null);

  return (
    <section className="ds-glass rounded-2xl p-5 sm:p-6" aria-label="X-ray editor">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-clinical-ink">Radiograph editor</h2>
          <p className="ds-floating-label mt-0.5">
            {annotations.calibration
              ? `Calibrated: ${annotations.calibration.ratio.toFixed(4)} mm/px`
              : 'Draw a calibration span before measuring in mm'}
          </p>
          {localSensorFrame && (
            <p className="ds-floating-label mt-0.5">Local sensor frame · true F34/F38 windowing</p>
          )}
        </div>
        <div className="ds-rim inline-flex rounded-lg p-0.5" role="group" aria-label="Editor tool">
          {([
            ['pan', 'Pan'],
            ['ruler', 'Ruler'],
            ['calibrate', 'Calibrate'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => onModeChange(value)}
              aria-pressed={mode === value}
              className={`rounded-md px-2.5 py-1 text-xs font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-clinical-accent ${
                mode === value
                  ? 'bg-clinical-accent/20 text-clinical-ink'
                  : 'text-clinical-muted hover:text-clinical-ink'
              }`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="ds-rim mt-4 overflow-hidden rounded-xl bg-black">
        <div
          className="flex min-h-[16rem] touch-none items-center justify-center overflow-hidden sm:min-h-[24rem]"
          style={{ cursor: mode === 'pan' ? 'grab' : 'crosshair' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}>
          {status === 'ready' && source ? (
            <div
              className="relative shrink-0"
              style={{
                width: cssWidth,
                height: cssHeight,
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: 'center center',
              }}>
              <canvas
                ref={canvasRef}
                className="ds-radiograph block"
                style={{ width: cssWidth, height: cssHeight }}
                aria-label={`Enhanced radiograph: ${image.imageId}`}
              />
              <canvas
                ref={overlayRef}
                className="pointer-events-none absolute inset-0"
                style={{ width: cssWidth, height: cssHeight }}
                aria-hidden="true"
              />
            </div>
          ) : (
            <p className="p-8 text-center text-sm text-white/80">
              {status === 'loading' ? 'Loading radiograph…' : 'No JPEG available for this image.'}
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="ds-rim inline-flex items-center gap-2 rounded-lg px-2 py-1.5">
          <button
            type="button"
            onClick={() => onZoomChange(Math.max(0.5, Math.round(zoom * 80) / 100))}
            aria-label="Zoom out"
            className="rounded px-2 text-sm text-clinical-ink outline-none hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
            −
          </button>
          <span className="min-w-12 text-center text-xs tabular-nums text-clinical-muted">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => onZoomChange(Math.min(6, Math.round(zoom * 125) / 100))}
            aria-label="Zoom in"
            className="rounded px-2 text-sm text-clinical-ink outline-none hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
            +
          </button>
        </div>
        <button
          type="button"
          onClick={() => onTurnsChange((turns + 1) % 4)}
          className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent">
          Rotate 90°
        </button>
        <button
          type="button"
          onClick={onResetView}
          className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-muted outline-none transition hover:text-clinical-ink focus-visible:ring-2 focus-visible:ring-clinical-accent">
          Reset view
        </button>
        <button
          type="button"
          onClick={() => {
            if (annotations.rulerLines.length === 0) return;
            onClearRulers();
          }}
          disabled={annotations.rulerLines.length === 0}
          className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-muted outline-none transition hover:text-clinical-ink focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50">
          Clear rulers ({annotations.rulerLines.length})
        </button>
      </div>

      {calibrationPixels !== null && (
        <CalibrationDialog
          pixelDistance={calibrationPixels}
          onCancel={() => setCalibrationPixels(null)}
          onApply={calibration => {
            onChange({ ...annotations, calibration });
            setCalibrationPixels(null);
          }}
        />
      )}
    </section>
  );
}
