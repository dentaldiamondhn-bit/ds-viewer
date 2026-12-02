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
import { measureMm } from './calibration.ts';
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
  /** Color adjust RGB sliders (-100..100). */
  colorR: number;
  colorG: number;
  colorB: number;
  onColorRChange: (v: number) => void;
  onColorGChange: (v: number) => void;
  onColorBChange: (v: number) => void;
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
  /** Tool mode: pan | ruler | calibrate | draw. */
  mode: 'pan' | 'ruler' | 'calibrate' | 'draw';
  onModeChange: (v: 'pan' | 'ruler' | 'calibrate' | 'draw') => void;
  /** Quick actions. */
  onResetView: () => void;
  onResetFilters: () => void;
  onResetSensorWindow: () => void;
  onClearRulers: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onReload: () => void;
  onFlipHorizontal: () => void;
  onSave: () => void;
  onPartitionToggle: () => void;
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
  | { kind: 'measure'; start: Point }
  | { kind: 'draw'; start: Point };

let lineSequence = 0;
function nextLineId(): string {
  lineSequence += 1;
  return `ruler-${Date.now().toString(36)}-${lineSequence}`;
}

let drawingIdSequence = 0;
function nextDrawingId(): string {
  drawingIdSequence += 1;
  return `draw-${Date.now().toString(36)}-${drawingIdSequence}`;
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

function rgbToGray(r: number, g: number, b: number): number {
  return Math.round(0.299 * r + 0.587 * g + 0.114 * b);
}

function grayToRgb(gray: number): number {
  return Math.max(0, Math.min(255, Math.round(gray)));
}

function applyColorAdjust(
  data: Uint8ClampedArray,
  r: number,
  g: number,
  b: number,
): Uint8ClampedArray {
  const dataOut = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const rVal = grayToRgb(Math.max(0, Math.min(255, data[i] + r)));
    const gVal = grayToRgb(Math.max(0, Math.min(255, data[i + 1] + g)));
    const bVal = grayToRgb(Math.max(0, Math.min(255, data[i + 2] + b)));
    dataOut[i] = rVal;
    dataOut[i + 1] = gVal;
    dataOut[i + 2] = bVal;
    dataOut[i + 3] = data[i + 3];
  }
  return dataOut;
}

function applyColorize(data: Uint8ClampedArray): Uint8ClampedArray {
  const dataOut = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const lum = data[i];
    let r: number, g: number, b: number;
    if (lum < 64) {
      r = Math.round((lum / 64) * 60);
      g = Math.round((lum / 64) * 120);
      b = Math.round((lum / 64) * 255);
    } else if (lum < 128) {
      const t = (lum - 64) / 64;
      r = Math.round(60 + t * 40);
      g = Math.round(120 + t * 100);
      b = 255;
    } else if (lum < 192) {
      const t = (lum - 128) / 64;
      r = Math.round(100 + t * 120);
      g = Math.round(220 + t * 30);
      b = Math.round(255 - t * 120);
    } else {
      const t = (lum - 192) / 64;
      r = Math.round(220 + t * 35);
      g = Math.round(250 + t * 5);
      b = Math.round(135 - t * 135);
    }
    dataOut[i] = r;
    dataOut[i + 1] = g;
    dataOut[i + 2] = b;
    dataOut[i + 3] = data[i + 3];
  }
  return dataOut;
}

function applyEmbossment(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const dataOut = new Uint8ClampedArray(data.length);
  const kernel = [-2, -1, 0, -1, 1, 1, 0, 1, 2];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      let sum = 0;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const idx2 = (y + ky) * width + (x + kx);
          sum += data[idx2] * kernel[(ky + 1) * 3 + (kx + 1)];
        }
      }
      const val = Math.max(0, Math.min(255, sum + 128));
      dataOut[idx] = val;
      dataOut[idx + 1] = val;
      dataOut[idx + 2] = val;
    }
  }
  return dataOut;
}

function applyNormalize(data: Uint8ClampedArray): Uint8ClampedArray {
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 4) {
    const val = data[i];
    if (val < min) min = val;
    if (val > max) max = val;
  }
  if (min === max) return data.slice();
  const dataOut = new Uint8ClampedArray(data.length);
  const range = max - min;
  for (let i = 0; i < data.length; i += 4) {
    const val = Math.round(((data[i] - min) / range) * 255);
    dataOut[i] = val;
    dataOut[i + 1] = val;
    dataOut[i + 2] = val;
    dataOut[i + 3] = data[i + 3];
  }
  return dataOut;
}

function applyDenoise(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const dataOut = new Uint8ClampedArray(data.length);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const neighbors = [
        data[idx - width - 1], data[idx - width], data[idx - width + 1],
        data[idx - 1], data[idx], data[idx + 1],
        data[idx + width - 1], data[idx + width], data[idx + width + 1],
      ];
      neighbors.sort((a, b) => a - b);
      dataOut[idx] = neighbors[4];
      dataOut[idx + 1] = neighbors[4];
      dataOut[idx + 2] = neighbors[4];
    }
  }
  return dataOut;
}

function applySoft(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const dataOut = new Uint8ClampedArray(data.length);
  const kernel = [1, 2, 1, 2, 4, 2, 1, 2, 1];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let sum = 0;
      let idx = 0;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const idx2 = (y + ky) * width + (x + kx);
          sum += data[idx2] * kernel[idx];
          idx++;
        }
      }
      const val = Math.round(sum / 16);
      dataOut[y * width + x] = val;
      dataOut[y * width + x + 1] = val;
      dataOut[y * width + x + 2] = val;
    }
  }
  return dataOut;
}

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
  colorR,
  colorG,
  colorB,
  onColorRChange,
  onColorGChange,
  onColorBChange,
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
  onUndo,
  onRedo,
  onReload,
  onFlipHorizontal,
  onSave,
  sensorFrame,
}: XrayCanvasProps) {
  const [status, setStatus] = useState<LoadState>('loading');
  const [source, setSource] = useState<Source | null>(null);
  const [preview, setPreview] = useState<{ start: Point; end: Point } | null>(null);
  const [calibrationPixels, setCalibrationPixels] = useState<number | null>(null);
  const [drawings, setDrawings] = useState<Array<{ id: string; points: Point[] }>>([]);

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
          onF34Change(defaults.f34);
          onF38Change(defaults.f38);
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

  // Chained, non-destructive filters write the enhanced grayscale back onto the canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !source || status !== 'ready') return;
    let data = applyBrightnessContrast(source.data, brightness, contrast);
    data = applyGamma(data, gamma);
    data = applyColorAdjust(data, colorR, colorG, colorB);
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
  }, [source, status, brightness, contrast, gamma, clahe, sharpen, invert, colorR, colorG, colorB, turns]);

  // Display size for the overlay canvas — synced to the source image dimensions.
  const [displayWidth, setDisplayWidth] = useState(720);
  const [displayHeight, setDisplayHeight] = useState(440);

  useEffect(() => {
    if (source) {
      setDisplayWidth(source.width);
      setDisplayHeight(source.height);
    }
  }, [source]);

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
    // Draw drawings
    for (const drawing of drawings) {
      if (drawing.points.length < 2) continue;
      context2d.beginPath();
      context2d.moveTo(toDisplay(drawing.points[0], source.width, source.height, turns).x,
                       toDisplay(drawing.points[0], source.width, source.height, turns).y);
      for (let i = 1; i < drawing.points.length; i++) {
        const p = toDisplay(drawing.points[i], source.width, source.height, turns);
        context2d.lineTo(p.x, p.y);
      }
      context2d.strokeStyle = '#38bdf8';
      context2d.lineWidth = Math.max(1, Math.round(displayWidth / 400));
      context2d.stroke();
    }
  }, [source, status, displayWidth, displayHeight, turns, annotations.rulerLines, annotations.calibration, preview, mode, drawings]);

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
    if (mode === 'draw') {
      dragRef.current = { kind: 'draw', start };
      setPreview({ start, end: start });
      return;
    }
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
    if (!drag || (drag.kind !== 'measure' && drag.kind !== 'draw')) {
      setPreview(null);
      return;
    }
    const end = locate(event) ?? drag.start;
    setPreview(null);
    if (drag.kind === 'draw') {
      const points = [drag.start, end];
      setDrawings(existing => [...existing, { id: nextDrawingId(), points }]);
      return;
    }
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

  // Pure canvas + annotation overlay only. No header, no toolbar, no duplicate
  // filter bar — those live in EditorDrawer's top action bar and right Function Area.
  return (
    <div
      className="relative w-full h-full flex items-center justify-center bg-black"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      style={{ touchAction: 'none' }}
    >
      <canvas
        ref={canvasRef}
        className="max-w-full max-h-full block"
        width={source?.width ?? 0}
        height={source?.height ?? 0}
      />
      <canvas
        ref={overlayRef}
        className="absolute inset-0 max-w-full max-h-full block"
        width={source?.width ?? 0}
        height={source?.height ?? 0}
      />
    </div>
  );
}
