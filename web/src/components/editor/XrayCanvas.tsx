'use client';

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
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
import { applyImageFilters, isPointerInsideRect, type FilterState } from '../../lib/ds-viewer/imageFilters.ts';
import type {
  ClinicImage,
  EnhancementPreset,
  ImageAnnotations,
  RulerLine,
  DrawingStroke,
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
  /** Tool mode: pan | ruler | calibrate | draw | diagnosis (mutually exclusive). */
  mode: 'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis';
  onModeChange: (v: 'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis') => void;
  /** Magnifier loupe — independent toggle (never blocks pointer tools). */
  magnifierActive: boolean;
  onMagnifierToggle: () => void;
  magnifierRate: 2 | 3;
  onMagnifierRateChange: (v: 2 | 3) => void;
  magnifierArea: 'small' | 'medium' | 'large';
  onMagnifierAreaChange: (v: 'small' | 'medium' | 'large') => void;
  /** Active simulation-diagnosis tool (only meaningful when mode === 'diagnosis'). */
  activeDiagnosisTool: 'saprodontia' | 'root-canal' | 'periodontal' | 'crown' | 'diagnosis' | null;
  onDiagnosisToolChange: (v: 'saprodontia' | 'root-canal' | 'periodontal' | 'crown' | 'diagnosis' | null) => void;
  /** Quick actions. */
  onResetView: () => void;
  onResetFilters: () => void;
  onResetSensorWindow: () => void;
  onClearRulers: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onReload: () => void;
  /** Relocation actions (replaces standalone Flip H / Rotate 90°). */
  onMirrorHorizontal: () => void;
  onFlipVertical: () => void;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onSave: () => void;
  onPartitionChange: (view: '1x1' | '2x1' | '2x2') => void;
  /** Sensor frame available for true F34/F38 windowing. */
  sensorFrame?: StoredSensorFrame | null;
}

interface Point {
  x: number;
  y: number;
}

/** Loupe lens position: stage-container coords (for positioning the DOM lens
 *  div) plus raw client coords (for sampling the bitmap under the cursor). */
interface MagnifierPos {
  stageX: number;
  stageY: number;
  clientX: number;
  clientY: number;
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

/** Map a source-image point to stage-screen coords for drawing on the
 *  full-stage overlay, accounting for rotation + object-contain centering. */
function sourceToStage(
  sx: number,
  sy: number,
  sourceW: number,
  sourceH: number,
  turns: number,
  stageW: number,
  stageH: number,
): Point {
  const r = toDisplay({ x: sx, y: sy }, sourceW, sourceH, turns);
  const rw = turns % 2 === 0 ? sourceW : sourceH;
  const rh = turns % 2 === 0 ? sourceH : sourceW;
  const u = Math.max(0, Math.min(1, r.x / rw));
  const v = Math.max(0, Math.min(1, r.y / rh));
  return { x: u * stageW, y: v * stageH };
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
  magnifierActive,
  onMagnifierToggle,
  magnifierRate,
  onMagnifierRateChange,
  magnifierArea,
  onMagnifierAreaChange,
  activeDiagnosisTool,
  onDiagnosisToolChange,
  onResetView,
  onResetFilters,
  onResetSensorWindow,
  onClearRulers,
  onUndo,
  onRedo,
  onReload,
  onMirrorHorizontal,
  onFlipVertical,
  onRotateLeft,
  onRotateRight,
  onSave,
  onPartitionChange,
  sensorFrame,
}: XrayCanvasProps) {
  const [status, setStatus] = useState<LoadState>('loading');
  const [source, setSource] = useState<Source | null>(null);
  const [preview, setPreview] = useState<{ start: Point; end: Point } | null>(null);
  const [calibrationPixels, setCalibrationPixels] = useState<number | null>(null);
  const [drawings, setDrawings] = useState<DrawingStroke[]>(annotations.drawings ?? []);
  const [magnifierPos, setMagnifierPos] = useState<MagnifierPos | null>(null);
  /** Stage container size — drives the DOM loupe lens size (`lensPx`). */
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Drag | null>(null);

  /** Pointer position in stage-container coords (0 at the stage top-left)
   *  plus raw client coords — the single source of truth for the DOM loupe. */
  function locateStage(event: ReactPointerEvent<HTMLDivElement>): MagnifierPos | null {
    const stage = event.currentTarget.getBoundingClientRect();
    if (stage.width <= 0 || stage.height <= 0) return null;
    return {
      stageX: Math.max(0, Math.min(stage.width, event.clientX - stage.left)),
      stageY: Math.max(0, Math.min(stage.height, event.clientY - stage.top)),
      clientX: event.clientX,
      clientY: event.clientY,
    };
  }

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
    let data = applyImageFilters(source.data, source.width, source.height, {
      brightness,
      contrast,
      gamma,
      clahe,
      sharpen,
      invert,
      colorR,
      colorG,
      colorB,
    } as FilterState);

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

  // Observe the stage container so the DOM loupe lens (`lensPx`) stays correct
  // through drawer resizes without measuring during render.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => {
      const rect = stage.getBoundingClientRect();
      setStageSize(prev =>
        prev.w === rect.width && prev.h === rect.height ? prev : { w: rect.width, h: rect.height },
      );
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  // Loupe lens diameter in stage CSS pixels (settings pill: Small/Medium/Large,
  // but never smaller than a fifth of the stage so it stays readable).
  const lensPx = Math.max(
    { small: 60, medium: 90, large: 130 }[magnifierArea],
    Math.round(stageSize.w / 5),
  );

  // Overlay redraw is cheap, so ruler previews never re-run the filter chain.
  // All drawing is in stage-screen coords so it lines up 1:1 with the
  // radiograph canvas as rendered (object-contain, centered) at any zoom /
  // rotation.
  useEffect(() => {
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;
    if (!canvas || !overlay || status !== 'ready') return;
    if (!source) return;
    const rect = canvas.getBoundingClientRect();
    const stageW = Math.max(1, rect.width);
    const stageH = Math.max(1, rect.height);
    overlay.width = Math.max(1, Math.round(stageW));
    overlay.height = Math.max(1, Math.round(stageH));
    const context = overlay.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, stageW, stageH);
    context.font = `600 ${Math.max(12, Math.round(stageW / 60))}px ui-sans-serif, system-ui, sans-serif`;
    context.lineWidth = Math.max(1, Math.round(stageW / 400));
    context.strokeStyle = '#38bdf8';
    context.fillStyle = '#e0f2fe';
    context.shadowColor = 'rgba(0, 0, 0, 0.9)';
    context.shadowBlur = 4;
    context.textBaseline = 'bottom';

    const activeSource = source;
    const context2d = context;
    const drawStage = (p1: Point, p2: Point, label: string) => {
      const a = sourceToStage(p1.x, p1.y, activeSource.width, activeSource.height, turns, stageW, stageH);
      const b = sourceToStage(p2.x, p2.y, activeSource.width, activeSource.height, turns, stageW, stageH);
      context2d.beginPath();
      context2d.moveTo(a.x, a.y);
      context2d.lineTo(b.x, b.y);
      context2d.stroke();
      context2d.fillText(label, (a.x + b.x) / 2 + 6, (a.y + b.y) / 2 - 6);
    };

    const mmPerPixel = annotations.mmPerPixel ?? 0.020;

    for (const line of annotations.rulerLines) {
      const dx = line.x2 - line.x1;
      const dy = line.y2 - line.y1;
      const mm = Math.round(Math.hypot(dx, dy) * mmPerPixel * 100) / 100;
      drawStage({ x: line.x1, y: line.y1 }, { x: line.x2, y: line.y2 }, `${mm} mm`);
    }
    if (preview) {
      const pixels = Math.round(Math.hypot(preview.end.x - preview.start.x, preview.end.y - preview.start.y) * 100) / 100;
      const mm = Math.round(pixels * mmPerPixel * 100) / 100;
      drawStage(preview.start, preview.end, mode === 'calibrate' ? `${pixels} px` : `${mm} mm`);
    }
    // Draw drawings (freehand pencil strokes)
    for (const drawing of drawings) {
      if (drawing.points.length < 2) continue;
      context2d.beginPath();
      const first = sourceToStage(drawing.points[0].x, drawing.points[0].y, source.width, source.height, turns, stageW, stageH);
      context2d.moveTo(first.x, first.y);
      for (let i = 1; i < drawing.points.length; i++) {
        const p = sourceToStage(drawing.points[i].x, drawing.points[i].y, source.width, source.height, turns, stageW, stageH);
        context2d.lineTo(p.x, p.y);
      }
      context2d.strokeStyle = '#38bdf8';
      context2d.lineWidth = Math.max(1, Math.round(stageW / 400));
      context2d.stroke();
    }
    // Draw diagnosis markers
    for (const marker of annotations.diagnosisMarkers ?? []) {
      const c = sourceToStage(marker.center.x, marker.center.y, source.width, source.height, turns, stageW, stageH);
      const radius = Math.max(1, Math.round(stageW / 40));
      context2d.beginPath();
      context2d.arc(c.x, c.y, radius, 0, Math.PI * 2);
      context2d.strokeStyle = marker.type === 'saprodontia' ? '#ef4444'
        : marker.type === 'root-canal' ? '#f59e0b'
        : marker.type === 'periodontal' ? '#10b981'
        : marker.type === 'crown' ? '#3b82f6'
        : '#8b5cf6';
      context2d.lineWidth = 2;
      context2d.stroke();
      context2d.fillStyle = 'rgba(255, 255, 255, 0.9)';
      context2d.font = `bold ${Math.max(10, Math.round(stageW / 50))}px ui-sans-serif, system-ui, sans-serif`;
      context2d.textBaseline = 'middle';
      context2d.textAlign = 'center';
      context2d.fillText(marker.type, c.x, c.y);
    }
  }, [source, status, turns, annotations.rulerLines, annotations.calibration, preview, mode, drawings, annotations.diagnosisMarkers, annotations.mmPerPixel]);

  // Keep the annotation overlay's drawing buffer sized to the on-stage
  // radiograph canvas so every annotation pixel aligns 1:1 with what
  // the user sees at any zoom or rotation.
  useEffect(() => {
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;
    if (!canvas || !overlay) return;
    const rect = canvas.getBoundingClientRect();
    overlay.style.position = 'absolute';
    overlay.style.left = '0';
    overlay.style.top = '0';
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
    overlay.width = Math.max(1, Math.round(rect.width));
    overlay.height = Math.max(1, Math.round(rect.height));
  }, [status, turns]);

  // Dedicated DOM loupe: paint the exact bitmap pixels under the cursor into
  // the lens canvas. canvasRef.current already holds the rotated/flipped/
  // filtered radiograph, so this is a straight 1:1 crop — no re-mapping.
  useEffect(() => {
    const loupe = loupeCanvasRef.current;
    const sourceCanvas = canvasRef.current;
    if (!loupe || !sourceCanvas || !magnifierActive || !magnifierPos) return;
    const context = loupe.getContext('2d');
    if (!context) return;
    context.fillStyle = '#000000';
    context.fillRect(0, 0, lensPx, lensPx);
    const cRect = sourceCanvas.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) return;
    const scaleX = sourceCanvas.width / cRect.width;
    const scaleY = sourceCanvas.height / cRect.height;
    const srcCenterX = (magnifierPos.clientX - cRect.left) * scaleX;
    const srcCenterY = (magnifierPos.clientY - cRect.top) * scaleY;
    const srcW = (lensPx / magnifierRate) * scaleX;
    const srcH = (lensPx / magnifierRate) * scaleY;
    // Deliberately NOT clamped: past the radiograph edge the untouched black
    // fill shows through while the visible pixels stay locked under the
    // crosshair — 1:1 with the tooth structure beneath the cursor.
    const sx = srcCenterX - srcW / 2;
    const sy = srcCenterY - srcH / 2;
    context.drawImage(sourceCanvas, sx, sy, srcW, srcH, 0, 0, lensPx, lensPx);
  }, [magnifierActive, magnifierPos, magnifierRate, lensPx, status, source, turns, brightness, contrast, gamma, clahe, sharpen, invert, colorR, colorG, colorB]);

  function locate(event: ReactPointerEvent<HTMLDivElement>): Point | null {
    const canvas = canvasRef.current;
    if (!canvas || !source) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    // Normalize to [0, 1] over the rendered radiograph bitmap, then map to
    // image pixels — this stays aligned with the tooth at every zoom level
    // and rotation, regardless of how the canvas is centered in the stage.
    const u = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    const imgX = u * canvas.width;
    const imgY = v * canvas.height;
    return clampPoint(fromDisplay({ x: imgX, y: imgY }, source.width, source.height, turns), source.width, source.height);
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
    if (mode === 'diagnosis') {
      if (!activeDiagnosisTool) return;
      // Place a diagnosis marker on click; stays in diagnosis placement mode
      // until the clinician picks Pan / Ruler / Draw / Calibrate from the bar.
      const id = `diag-${Date.now().toString(36)}`;
      onChange({
        ...annotations,
        diagnosisMarkers: [
          ...annotations.diagnosisMarkers,
          { id, type: activeDiagnosisTool, center: start, radius: 20 },
        ],
      });
      return;
    }
    dragRef.current = { kind: 'measure', start };
    setPreview({ start, end: start });
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    // Magnifier loupe follows the pointer on hover — but ONLY while the cursor
    // is physically over the rendered radiograph. cRect is the bitmap's exact
    // on-screen rect (correct at any zoom / pan / rotation); in the black
    // margin around it the lens disappears cleanly.
    if (magnifierActive) {
      const cRect = canvasRef.current?.getBoundingClientRect();
      if (!cRect || !isPointerInsideRect(event.clientX, event.clientY, cRect)) {
        setMagnifierPos(null);
        // Nothing else to update unless a drag (pan / draw / measure) is
        // tracking the cursor — an active gesture must keep following it.
        if (!dragRef.current) return;
      } else {
        const end = locateStage(event);
        setMagnifierPos(end ?? null);
      }
    }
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
    // NOTE: magnifierPos is stage-space only (set above via locateStage) —
    // never overwrite it with locate()'s image-space coords, or the DOM loupe
    // jumps off the cursor.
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
      onChange({
        ...annotations,
        drawings: [...annotations.drawings, { id: nextDrawingId(), points }],
      });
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

  function handlePointerLeave() {
    if (magnifierActive) setMagnifierPos(null);
  }

  // When the pointer tool changes, abort any in-progress drag/preview so
  // Pan, Ruler, Draw, Calibrate and Diagnosis never carry half-drawn state
  // into one another.
  useEffect(() => {
    dragRef.current = null;
    setPreview(null);
  }, [mode]);

  // Pure canvas + annotation overlay only. No header, no toolbar, no duplicate
  // filter bar — those live in EditorDrawer's top action bar and right Function Area.
  return (
    <div
      ref={stageRef}
      className="relative w-full h-full flex items-center justify-center bg-black"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={handlePointerLeave}
      style={{ touchAction: 'none' }}
    >
      <canvas
        ref={canvasRef}
        className="max-w-full max-h-full w-auto h-auto object-contain block"
        width={source?.width ?? 0}
        height={source?.height ?? 0}
      />
      <canvas
        ref={overlayRef}
        className="absolute inset-0 w-full h-full pointer-events-none z-30 block"
        width={0}
        height={0}
      />
      {/* Dedicated loupe lens — a DOM element positioned in stage CSS pixels
          inside the full-size black stage, so the circle can never be sliced
          by the radiograph bitmap's bounds (the old overlay-buffer clipping). */}
      {magnifierActive && magnifierPos && (
        <div
          className="pointer-events-none absolute z-40 rounded-full overflow-hidden border-2 border-sky-400/90 bg-black shadow-2xl"
          style={{
            left: magnifierPos.stageX - lensPx / 2,
            top: magnifierPos.stageY - lensPx / 2,
            width: lensPx,
            height: lensPx,
          }}
        >
          <canvas
            ref={loupeCanvasRef}
            width={lensPx}
            height={lensPx}
            className="w-full h-full block"
          />
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm font-bold text-sky-400">
            +
          </span>
        </div>
      )}
      {magnifierActive && (
        <div
          className="absolute top-3 left-3 z-[60] ds-glass ds-rim rounded-lg border border-white/20 bg-black/80 p-1"
          aria-label="Magnifier settings"
        >
          <select
            value={String(magnifierRate)}
            onChange={event => onMagnifierRateChange(event.target.value === '3' ? 3 : 2)}
            className="rounded text-[0.65rem] text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent">
            <option value={2}>2.0×</option>
            <option value={3}>3.0×</option>
          </select>
          <select
            value={magnifierArea}
            onChange={event => onMagnifierAreaChange(event.target.value as 'small' | 'medium' | 'large')}
            className="rounded text-[0.65rem] text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent">
            <option value="small">Small</option>
            <option value="medium">Medium</option>
            <option value="large">Large</option>
          </select>
        </div>
      )}
    </div>
  );
}
