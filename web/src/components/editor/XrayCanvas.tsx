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
import { applyImageFilters, appendStrokePoint, displayToSource, isPointerInsideRect, sourceToStage, type FilterState } from '../../lib/ds-viewer/imageFilters.ts';
import type {
  ClinicImage,
  DrawingShape,
  EnhancementPreset,
  ImageAnnotations,
  RulerLine,
  TextAnnotation,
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
  /** Relocation view flips — baked into the painted bitmap and applied to
   *  every annotation / pointer mapping. Optional: the read-only study page
   *  keeps an unflipped view. */
  flipH?: boolean;
  flipV?: boolean;
  onZoomChange: (v: number) => void;
  onPanChange: (p: { x: number; y: number }) => void;
  onTurnsChange: (v: number) => void;
  /** Tool mode: pan | ruler | calibrate | draw | diagnosis | text (mutually exclusive). */
  mode: 'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis' | 'text';
  onModeChange: (v: 'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis' | 'text') => void;
  /** Magnifier loupe — independent toggle (never blocks pointer tools). */
  magnifierActive: boolean;
  onMagnifierToggle: () => void;
  magnifierRate: 2 | 3;
  onMagnifierRateChange: (v: 2 | 3) => void;
  magnifierArea: 'small' | 'medium' | 'large';
  onMagnifierAreaChange: (v: 'small' | 'medium' | 'large') => void;
  /** Draw tool settings — driven by EditorDrawer's floating Draw pill and
   *  stored per stroke on commit. Optional so the read-only study page keeps
   *  the clinical defaults (freehand / 2px / sky blue / no highlighter). */
  drawShape?: DrawingShape;
  drawStrokeWidth?: number;
  drawColor?: string;
  drawHighlighter?: boolean;
  /** Ruler line style for new measurements — driven by EditorDrawer's Length
   *  panel. Optional so the read-only study page keeps the clinical defaults. */
  rulerColor?: string;
  rulerStrokeWidth?: number;
  /** Text tool settings — stage/screen-pixel font size and colour for NEW
   *  labels. Optional so the read-only study page keeps the defaults. */
  textFontSize?: number;
  textColor?: string;
  /** Controlled selection — EditorDrawer lifts text/ruler ids so the
   *  floating cards and the radiograph stay in sync. Optional: the
   *  read-only study page keeps local state fallback. */
  selectedTextId?: string | null;
  selectedRulerId?: string | null;
  onSelectText?: (id: string | null) => void;
  onSelectRuler?: (id: string | null) => void;
  /** One-shot "Add Text" request from EditorDrawer's Text card: commit the
   *  typed label at the radiograph center (0.5, 0.5) — the drawer can't know
   *  the decoded bitmap size. The nonce makes each request commit once. */
  centerTextRequest?: { text: string; color: string; fontSize: number; nonce: string } | null;
  /** Double-click on a text label → inline edit in the Text card. Optional
   *  so the read-only study page compiles unchanged. */
  onRequestTextEdit?: (id: string) => void;
  /** Default highlighter for NEW rulers — the Length card toggles this and
   *  flips the selected ruler live when one is chosen. Optional for the
   *  read-only study page. */
  rulerHighlighter?: boolean;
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
  | { kind: 'draw' }
  /** Text label repositioning: the grabbed label id plus the pointer's grab
   *  offset from the label anchor, so it glides under the cursor. */
  | { kind: 'text'; id: string; offsetX: number; offsetY: number };

let lineSequence = 0;
function nextLineId(): string {
  lineSequence += 1;
  return `ruler-${Date.now().toString(36)}-${lineSequence}`;
}

function clampPoint(point: Point, width: number, height: number): Point {
  return {
    x: Math.max(0, Math.min(width - 1, Math.round(point.x))),
    y: Math.max(0, Math.min(height - 1, Math.round(point.y))),
  };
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
  flipH = false,
  flipV = false,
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
  drawShape = 'freehand',
  drawStrokeWidth = 2,
  drawColor = '#38bdf8',
  drawHighlighter = false,
  rulerColor = '#38bdf8',
  rulerStrokeWidth = 2,
  textFontSize = 16,
  textColor = '#38bdf8',
  centerTextRequest = null,
  selectedTextId: selectedTextIdProp,
  selectedRulerId: selectedRulerIdProp,
  onSelectText,
  onSelectRuler,
  onRequestTextEdit,
  rulerHighlighter = false,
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
  const [magnifierPos, setMagnifierPos] = useState<MagnifierPos | null>(null);
  /** In-progress freehand stroke (Draw tool): source-pixel samples seeded at
   *  pointerdown and appended on pointermove until pointerup commits them
   *  into annotations.drawings. A ref — not state — so pointermove can append
   *  at event rate; `strokeVersion` nudges the overlay effect to re-render
   *  the live polyline. */
  const activeStrokeRef = useRef<Point[] | null>(null);
  const [strokeVersion, setStrokeVersion] = useState(0);
  /** Shape drag (Circle / Square / Squircle / Triangle / Arrow): the bounding
   *  pair in source-pixel coords from pointerdown to the current pointer
   *  position — previewed live, committed as `points: [start, current]`. */
  const shapeDragRef = useRef<{ start: Point; current: Point } | null>(null);
  /** Text tool draft: the click point (source px) plus the stage coords that
   *  anchor the inline input, until Enter / blur commits it into
   *  annotations.texts (Esc discards it instead). */
  const [textDraft, setTextDraft] = useState<{
    x: number;
    y: number;
    stageX: number;
    stageY: number;
    value: string;
  } | null>(null);
  /** Last center-placement request nonce committed — guards against double
   *  commits when status/source flip after the request arrives. */
  const lastCenterTextNonceRef = useRef<string | null>(null);
  /** Selected text label id — dashed highlight box on the overlay; survives
   *  until the clinician clicks elsewhere or switches pointer tools. */
  const [selectedTextIdState, setSelectedTextId] = useState<string | null>(null);
  const selectedTextId = selectedTextIdProp ?? selectedTextIdState;
  /** Selected ruler line id — dashed highlight stroke on the overlay. */
  const [selectedRulerIdState, setSelectedRulerId] = useState<string | null>(null);
  const selectedRulerId = selectedRulerIdProp ?? selectedRulerIdState;
  /** Live drag position of the grabbed label (source px) — committed into
   *  annotations.texts on pointerup so the move lands on the undo stack. */
  const [textDragPos, setTextDragPos] = useState<{ id: string; x: number; y: number } | null>(null);

  /** Selection wrappers — sync controlled prop + local fallback + callbacks. */
  function selectText(id: string | null) {
    setSelectedTextId(id);
    onSelectText?.(id);
  }
  function selectRuler(id: string | null) {
    setSelectedRulerId(id);
    onSelectRuler?.(id);
  }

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

  // One-shot center-placement from EditorDrawer's Text card: commit the typed
  // label at the source center (0.5, 0.5) once the bitmap is decoded — one
  // commit per nonce, through the normal onChange → undo-history path.
  useEffect(() => {
    if (!centerTextRequest) return;
    if (lastCenterTextNonceRef.current === centerTextRequest.nonce) return;
    if (status !== 'ready' || !source) return;
    lastCenterTextNonceRef.current = centerTextRequest.nonce;
    onChange({
      ...annotations,
      texts: [
        ...(annotations.texts ?? []),
        {
          id: crypto.randomUUID(),
          x: Math.round(source.width / 2),
          y: Math.round(source.height / 2),
          text: centerTextRequest.text,
          color: centerTextRequest.color,
          fontSize: centerTextRequest.fontSize,
        },
      ],
    });
  }, [centerTextRequest, status, source]);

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
    if (!flipH && !flipV) {
      // Fast path: no flips — write the bitmap straight onto the canvas.
      context.putImageData(output, 0, 0);
      return;
    }
    // putImageData ignores canvas transforms, so flips render through a
    // scratch bitmap: fill it unflipped, then draw it mirrored onto the
    // radiograph with scale(-1). The loupe samples this same bitmap, so the
    // magnified pixels stay correct automatically.
    const scratch = document.createElement('canvas');
    scratch.width = width;
    scratch.height = height;
    const scratchContext = scratch.getContext('2d');
    if (!scratchContext) return;
    scratchContext.putImageData(output, 0, 0);
    context.save();
    context.clearRect(0, 0, width, height);
    context.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    context.drawImage(scratch, flipH ? -width : 0, flipV ? -height : 0);
    context.restore();
  }, [source, status, brightness, contrast, gamma, clahe, sharpen, invert, colorR, colorG, colorB, turns, flipH, flipV]);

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
  // The overlay covers the full stage; the radiograph (cRect) is centered
  // inside it, so every annotation is mapped through sourceToStage's
  // (cRect − stageRect) offset and lands 1:1 on the rendered bitmap at any
  // zoom / pan / rotation.
  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    const overlay = overlayRef.current;
    if (!canvas || !stage || !overlay || status !== 'ready') return;
    if (!source) return;
    const cRect = canvas.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const stageW = Math.max(1, stageRect.width);
    const stageH = Math.max(1, stageRect.height);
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
    const stageOf = (p: Point) =>
      sourceToStage(p.x, p.y, activeSource.width, activeSource.height, turns, cRect, stageRect, flipH, flipV);
    const drawStage = (
      p1: Point,
      p2: Point,
      label: string,
      color: string,
      strokeWidth: number,
      startTag?: string,
      endTag?: string,
    ) => {
      const a = stageOf(p1);
      const b = stageOf(p2);
      context2d.beginPath();
      context2d.moveTo(a.x, a.y);
      context2d.lineTo(b.x, b.y);
      context2d.strokeStyle = color;
      context2d.lineWidth = strokeWidth;
      context2d.stroke();
      // mm label on the line, then small crisp endpoint index tags so every
      // Length-panel row maps visually to its exact line on the radiograph.
      context2d.fillStyle = color;
      context2d.fillText(label, (a.x + b.x) / 2 + 6, (a.y + b.y) / 2 - 6);
      if (startTag !== undefined || endTag !== undefined) {
        const previousFont = context2d.font;
        context2d.font = `700 ${Math.max(9, Math.round(stageW / 90))}px ui-sans-serif, system-ui, sans-serif`;
        if (startTag !== undefined) context2d.fillText(startTag, a.x + 6, a.y - 6);
        if (endTag !== undefined) context2d.fillText(endTag, b.x + 6, b.y - 6);
        context2d.font = previousFont;
      }
    };

    const mmPerPixel = annotations.mmPerPixel ?? 0.020;

    // Physical length comes straight from the unrotated source-pixel
    // distance — always a real mm value (no "not calibrated" fallback).
    for (let i = 0; i < annotations.rulerLines.length; i++) {
      const line = annotations.rulerLines[i];
      const dx = line.x2 - line.x1;
      const dy = line.y2 - line.y1;
      const mm = Math.hypot(dx, dy) * mmPerPixel;
      const p1 = { x: line.x1, y: line.y1 };
      const p2 = { x: line.x2, y: line.y2 };
      const a = stageOf(p1);
      const b = stageOf(p2);
      const color = line.color ?? '#38bdf8';
      const strokeWidth = line.strokeWidth ?? 2;
      const isSelected = selectedRulerId === line.id;

      // Highlighter segment: translucent, 3× width, round caps.
      if (line.highlighter) {
        context2d.save();
        context2d.globalAlpha = 0.35;
        context2d.lineWidth = strokeWidth * 3;
        context2d.lineCap = 'round';
        context2d.strokeStyle = color;
        context2d.beginPath();
        context2d.moveTo(a.x, a.y);
        context2d.lineTo(b.x, b.y);
        context2d.stroke();
        context2d.restore();
      }

      // Crisp segment + mm label + endpoint tags (always at alpha 1).
      context2d.beginPath();
      context2d.moveTo(a.x, a.y);
      context2d.lineTo(b.x, b.y);
      context2d.strokeStyle = color;
      context2d.lineWidth = strokeWidth;
      context2d.lineCap = 'butt';
      context2d.stroke();

      context2d.globalAlpha = 1; // ensure labels are crisp over highlighter
      context2d.fillStyle = color;
      context2d.fillText(`${mm.toFixed(1)} mm`, (a.x + b.x) / 2 + 6, (a.y + b.y) / 2 - 6);

      const tagFont = `700 ${Math.max(9, Math.round(stageW / 90))}px ui-sans-serif, system-ui, sans-serif`;
      context2d.font = tagFont;
      context2d.fillText(`${2 * i}`, a.x + 6, a.y - 6);
      context2d.fillText(`${2 * i + 1}`, b.x + 6, b.y - 6);

      // Dashed selection stroke for the selected ruler.
      if (isSelected) {
        context2d.save();
        context2d.setLineDash([4, 3]);
        context2d.strokeStyle = '#38bdf8';
        context2d.lineWidth = strokeWidth + 2;
        context2d.lineCap = 'round';
        context2d.beginPath();
        context2d.moveTo(a.x, a.y);
        context2d.lineTo(b.x, b.y);
        context2d.stroke();
        context2d.restore();
      }
    }
    if (preview) {
      const pixels = Math.hypot(preview.end.x - preview.start.x, preview.end.y - preview.start.y);
      drawStage(
        preview.start,
        preview.end,
        mode === 'calibrate'
          ? `${Math.round(pixels * 100) / 100} px`
          : `${(pixels * mmPerPixel).toFixed(1)} mm`,
        rulerColor,
        rulerStrokeWidth,
      );
    }
    // Drawings: committed annotations plus the live drag (freehand polyline
    // or shape bounding pair), each mapped through sourceToStage so every
    // annotation scales and rotates 1:1 with the radiograph. Highlighter ink
    // renders translucent (alpha 0.35) at 3× width so it never obscures
    // radiographic detail. Deliberately WITHOUT an mm label: a drawing is a
    // mark, not a measurement.
    const strokeInk = (strokeWidth: number, highlighter: boolean) => {
      context2d.lineWidth = highlighter ? strokeWidth * 3 : strokeWidth;
      context2d.globalAlpha = highlighter ? 0.35 : 1;
      context2d.globalCompositeOperation = 'source-over';
      context2d.lineCap = 'round';
      context2d.lineJoin = 'round';
    };

    // Build the stage-space path for a shape from its bounding pair (a, b).
    const shapePath = (shape: DrawingShape, a: Point, b: Point) => {
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      const cx = x + w / 2;
      const cy = y + h / 2;
      context2d.beginPath();
      switch (shape) {
        case 'circle':
          context2d.ellipse(cx, cy, w / 2, h / 2, 0, 0, Math.PI * 2);
          break;
        case 'square':
          context2d.rect(x, y, w, h);
          break;
        case 'squircle':
          // Rounded-corner rectangle: 25% radius of the shorter side.
          if (typeof context2d.roundRect === 'function') {
            context2d.roundRect(x, y, w, h, Math.min(w, h) * 0.25);
          } else {
            context2d.rect(x, y, w, h);
          }
          break;
        case 'triangle':
          // Isosceles: top-centre, bottom-left, bottom-right.
          context2d.moveTo(cx, y);
          context2d.lineTo(x, y + h);
          context2d.lineTo(x + w, y + h);
          context2d.closePath();
          break;
        case 'arrow': {
          // Shaft from a → b with a directional head pointing at b (the
          // clinical finding); head ≈ 25% of the shaft length.
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy);
          if (len <= 0) break;
          const headLen = Math.min(len * 0.4, Math.max(8, len * 0.25));
          const angle = Math.atan2(dy, dx);
          const spread = Math.PI / 7;
          context2d.moveTo(a.x, a.y);
          context2d.lineTo(b.x, b.y);
          context2d.moveTo(b.x, b.y);
          context2d.lineTo(
            b.x - headLen * Math.cos(angle - spread),
            b.y - headLen * Math.sin(angle - spread),
          );
          context2d.moveTo(b.x, b.y);
          context2d.lineTo(
            b.x - headLen * Math.cos(angle + spread),
            b.y - headLen * Math.sin(angle + spread),
          );
          break;
        }
        default:
          break;
      }
    };

    const renderDrawing = (
      points: readonly Point[],
      shape: DrawingShape,
      color: string,
      strokeWidth: number,
      highlighter: boolean,
    ) => {
      if (points.length < 2) return;
      strokeInk(strokeWidth, highlighter);
      context2d.strokeStyle = color;
      if (shape === 'freehand') {
        context2d.beginPath();
        const first = stageOf(points[0]);
        context2d.moveTo(first.x, first.y);
        for (let i = 1; i < points.length; i++) {
          const p = stageOf(points[i]);
          context2d.lineTo(p.x, p.y);
        }
        context2d.stroke();
        return;
      }
      shapePath(shape, stageOf(points[0]), stageOf(points[1]));
      context2d.stroke();
    };

    for (const drawing of annotations.drawings ?? []) {
      renderDrawing(
        drawing.points,
        drawing.shape ?? 'freehand',
        drawing.color ?? '#38bdf8',
        drawing.strokeWidth ?? 2,
        drawing.highlighter ?? false,
      );
    }
    // Live previews use the currently selected Draw settings: the in-progress
    // freehand stroke, then the shape drag's bounding pair.
    const activeStroke = activeStrokeRef.current;
    if (activeStroke) {
      renderDrawing(activeStroke, 'freehand', drawColor, drawStrokeWidth, drawHighlighter);
    }
    const shapeDrag = shapeDragRef.current;
    if (shapeDrag) {
      renderDrawing(
        [shapeDrag.start, shapeDrag.current],
        drawShape,
        drawColor,
        drawStrokeWidth,
        drawHighlighter,
      );
    }
    // Restore canvas defaults so the diagnosis-marker pass below is unaffected.
    context2d.globalAlpha = 1;
    context2d.lineCap = 'butt';
    context2d.lineJoin = 'miter';
    // Draw diagnosis markers
    for (const marker of annotations.diagnosisMarkers ?? []) {
      const c = stageOf(marker.center);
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
    // Text labels: the stored fontSize IS stage/screen pixels, so labels stay
    // WYSIWYG at any zoom; the anchor maps through sourceToStage like every
    // other annotation (rotation + flips included). A dragged label renders at
    // its live position; the selected one gets a crisp dashed highlight box.
    for (const label of annotations.texts ?? []) {
      const dragging = textDragPos && textDragPos.id === label.id;
      const at = stageOf(dragging ? { x: textDragPos.x, y: textDragPos.y } : { x: label.x, y: label.y });
      context2d.font = `600 ${label.fontSize}px ui-sans-serif, system-ui, sans-serif`;
      context2d.textBaseline = 'top';
      context2d.textAlign = 'left';
      context2d.fillStyle = label.color;
      context2d.fillText(label.text, at.x, at.y);
      if (selectedTextId === label.id) {
        const width = context2d.measureText(label.text).width;
        context2d.save();
        context2d.setLineDash([4, 3]);
        context2d.strokeStyle = '#38bdf8';
        context2d.lineWidth = 1;
        context2d.shadowColor = 'transparent';
        context2d.shadowBlur = 0;
        context2d.strokeRect(at.x - 3, at.y - 3, width + 6, label.fontSize + 6);
        context2d.restore();
      }
    }
  }, [source, status, turns, stageSize, annotations.rulerLines, annotations.calibration, preview, mode, annotations.drawings, strokeVersion, flipH, flipV, drawShape, drawColor, drawStrokeWidth, drawHighlighter, rulerColor, rulerStrokeWidth, annotations.diagnosisMarkers, annotations.texts, annotations.mmPerPixel, zoom, selectedTextId, textDragPos, selectedRulerId]);

  // Keep the annotation overlay's drawing buffer matched to the full stage
  // container (the overlay is inset-0), so stage coords from sourceToStage
  // map 1:1 onto the centered radiograph. Only resize when the size actually
  // changed — assigning canvas.width clears the bitmap.
  useEffect(() => {
    const stage = stageRef.current;
    const overlay = overlayRef.current;
    if (!stage || !overlay) return;
    const rect = stage.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    overlay.style.position = 'absolute';
    overlay.style.left = '0';
    overlay.style.top = '0';
    overlay.style.width = `${width}px`;
    overlay.style.height = `${height}px`;
    if (overlay.width !== width) overlay.width = width;
    if (overlay.height !== height) overlay.height = height;
  }, [status, turns, stageSize]);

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
    // Composite the matching crop of the annotation overlay so the lens
    // magnifies rulers, mm labels, endpoint index tags and draw strokes
    // exactly as they sit beneath the crosshair. The overlay is 1:1 with the
    // stage, so the same screen region maps through the radiograph rect's
    // stage-relative offset (the overlay redraws with zoom in its own effect).
    const overlaySource = overlayRef.current;
    const stageRect = stageRef.current?.getBoundingClientRect();
    if (overlaySource && stageRect && stageRect.width > 0 && stageRect.height > 0) {
      const ovScaleX = overlaySource.width / stageRect.width;
      const ovScaleY = overlaySource.height / stageRect.height;
      const ox = ((cRect.left - stageRect.left) + sx / scaleX) * ovScaleX;
      const oy = ((cRect.top - stageRect.top) + sy / scaleY) * ovScaleY;
      const ow = (srcW / scaleX) * ovScaleX;
      const oh = (srcH / scaleY) * ovScaleY;
      context.drawImage(overlaySource, ox, oy, ow, oh, 0, 0, lensPx, lensPx);
    }
  }, [magnifierActive, magnifierPos, magnifierRate, lensPx, status, source, turns, brightness, contrast, gamma, clahe, sharpen, invert, colorR, colorG, colorB, annotations, strokeVersion, preview, mode, zoom, flipH, flipV]);

  function locate(event: ReactPointerEvent<HTMLDivElement>): Point | null {
    const canvas = canvasRef.current;
    if (!canvas || !source) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    // Clamp to the rendered bitmap rect first (u, v ∈ [0, 1]) — during a drag
    // the cursor may sit in the black margin, and ruler endpoints must stay
    // strictly within the radiograph edges. Then un-flip and un-rotate into
    // source pixels: the exact inverse of sourceToStage, so ruler endpoints
    // track the cursor tip 1:1 at any zoom / pan / rotation / flip.
    const u = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    const { u: sx, v: sy } = displayToSource(u, v, turns, flipH, flipV);
    return clampPoint({ x: sx * canvas.width, y: sy * canvas.height }, canvas.width, canvas.height);
  }

  /** Hit-test the pointer (stage coords) against every placed label's
   *  bounding box — measured with the real canvas text metrics so the box
   *  matches the WYSIWYG rendering exactly (same font as the overlay). */
  function hitTestText(event: ReactPointerEvent<HTMLDivElement>): TextAnnotation | null {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    const overlay = overlayRef.current;
    if (!canvas || !stage || !overlay || !source) return null;
    const ctx = overlay.getContext('2d');
    if (!ctx) return null;
    const pointer = locateStage(event);
    if (!pointer) return null;
    const cRect = canvas.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    for (const item of annotations.texts ?? []) {
      const at = sourceToStage(
        item.x,
        item.y,
        source.width,
        source.height,
        turns,
        cRect,
        stageRect,
        flipH,
        flipV,
      );
      ctx.font = `600 ${item.fontSize}px ui-sans-serif, system-ui, sans-serif`;
      const width = ctx.measureText(item.text).width;
      const pad = 3;
      if (
        pointer.stageX >= at.x - pad &&
        pointer.stageX <= at.x + width + pad &&
        pointer.stageY >= at.y - pad &&
        pointer.stageY <= at.y + item.fontSize + pad
      ) {
        return item;
      }
    }
    return null;
  }

  /** Hit-test the pointer (client coords) against every ruler line — returns
   *  the nearest line id within 8 stage px, or null. */
  function hitTestRuler(clientX: number, clientY: number): string | null {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage || !source) return null;
    const cRect = canvas.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const pointer = locateStage({
      currentTarget: stage,
      clientX,
      clientY,
    } as ReactPointerEvent<HTMLDivElement>);
    if (!pointer) return null;
    let bestId: string | null = null;
    let bestDist = 8; // px threshold
    for (const line of annotations.rulerLines ?? []) {
      const p1 = sourceToStage(line.x1, line.y1, source.width, source.height, turns, cRect, stageRect, flipH, flipV);
      const p2 = sourceToStage(line.x2, line.y2, source.width, source.height, turns, cRect, stageRect, flipH, flipV);
      const dist = pointToSegmentDistance(pointer.stageX, pointer.stageY, p1.x, p1.y, p2.x, p2.y);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = line.id;
      }
    }
    return bestId;
  }

  /** Point-to-segment distance in 2D. */
  function pointToSegmentDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
    const cx = x1 + t * dx;
    const cy = y1 + t * dy;
    return Math.hypot(px - cx, py - cy);
  }

  /** Commit the open text draft (Enter or blur) into annotations.texts —
   *  empty drafts are discarded so a stray click never stores a blank label. */
  function commitTextDraft() {
    const draft = textDraft;
    setTextDraft(null);
    if (!draft || draft.value.trim() === '') return;
    onChange({
      ...annotations,
      texts: [
        ...(annotations.texts ?? []),
        {
          id: crypto.randomUUID(),
          x: draft.x,
          y: draft.y,
          text: draft.value,
          color: textColor,
          fontSize: textFontSize,
        },
      ],
    });
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (status !== 'ready' || !source) return;
    // While a text draft input is open, other tools wait for it to commit or
    // cancel first; Text-mode clicks fall through to commit-and-respawn below.
    if (textDraft && mode !== 'text') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    // Guard: while the loupe is up the pointer only pans — never draws,
    // measures or places diagnosis markers underneath the magnifier lens.
    if (magnifierActive) {
      dragRef.current = {
        kind: 'pan',
        clientX: event.clientX,
        clientY: event.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      return;
    }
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
    // A ruler stroke, freehand draw or text label starts only on the
    // radiograph itself — a click in the black margin around the centered
    // bitmap is ignored.
    if (mode === 'ruler' || mode === 'draw' || mode === 'text') {
      const cRect = canvasRef.current?.getBoundingClientRect();
      if (!cRect || !isPointerInsideRect(event.clientX, event.clientY, cRect)) return;
    }
    const start = locate(event);
    if (!start) return;
    if (mode === 'text') {
      // Hit-test FIRST: clicking an existing label selects and grabs it for
      // dragging instead of spawning a brand-new input on top of it.
      const hit = hitTestText(event);
      if (hit) {
        if (textDraft) commitTextDraft();
        selectText(hit.id);
        dragRef.current = {
          kind: 'text',
          id: hit.id,
          offsetX: hit.x - start.x,
          offsetY: hit.y - start.y,
        };
        setTextDragPos({ id: hit.id, x: hit.x, y: hit.y });
        return;
      }
      // Empty radiograph space: clear any selection, then commit-and-respawn
      // so EVERY such click spawns a fresh input at that spot.
      selectText(null);
      if (textDraft) commitTextDraft();
      const stageAt = locateStage(event);
      setTextDraft({
        x: start.x,
        y: start.y,
        stageX: stageAt?.stageX ?? 0,
        stageY: stageAt?.stageY ?? 0,
        value: '',
      });
      return;
    }
    if (mode === 'draw') {
      dragRef.current = { kind: 'draw' };
      if (drawShape === 'freehand') {
        activeStrokeRef.current = [start];
      } else {
        shapeDragRef.current = { start, current: start };
      }
      setStrokeVersion((v) => v + 1);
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
    // Ruler / Calibrate: hit-test existing lines first; select instead of
    // starting a new measurement when within 8 px of a segment.
    if (mode === 'ruler' || mode === 'calibrate') {
      const rulerHit = hitTestRuler(event.clientX, event.clientY);
      if (rulerHit) {
        selectRuler(rulerHit);
        return;
      }
      selectRuler(null);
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
    if (drag.kind === 'text') {
      // Live reposition: glide the grabbed label under the cursor, clamped
      // inside the bitmap bounds; committed on pointerup (undo history).
      const point = locate(event);
      if (point) {
        const x = Math.max(0, Math.min((source?.width ?? 1) - 1, point.x + drag.offsetX));
        const y = Math.max(0, Math.min((source?.height ?? 1) - 1, point.y + drag.offsetY));
        setTextDragPos({ id: drag.id, x, y });
      }
      return;
    }
    if (drag.kind === 'pan') {
      onPanChange({
        x: drag.panX + event.clientX - drag.clientX,
        y: drag.panY + event.clientY - drag.clientY,
      });
      return;
    }
    if (drag.kind === 'draw') {
      const point = locate(event);
      if (drawShape === 'freehand') {
        // Freehand accumulation: every event adds its clamped source-pixel
        // sample (locate() keeps the stroke inside the bitmap edges even when
        // the cursor wanders into the black margin). Identical repeats are
        // skipped by appendStrokePoint, which returns the SAME array so no
        // overlay redraw fires for a cursor resting in place.
        const stroke = activeStrokeRef.current;
        if (stroke && point) {
          const next = appendStrokePoint(stroke, point);
          if (next !== stroke) {
            activeStrokeRef.current = next;
            setStrokeVersion((v) => v + 1);
          }
        }
        return;
      }
      // Shape drag: track the live bounding pair so the overlay can preview
      // the geometry while the clinician drags from start to finding.
      const shapeDrag = shapeDragRef.current;
      if (shapeDrag && point) {
        shapeDragRef.current = { start: shapeDrag.start, current: point };
        setStrokeVersion((v) => v + 1);
      }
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
    if (drag?.kind === 'draw') {
      // Freehand keeps its accumulated samples; shapes commit their bounding
      // pair [start, current]. Settings apply to NEW strokes only.
      const freehand = activeStrokeRef.current;
      const shapeDrag = shapeDragRef.current;
      const stroke: Point[] | null =
        freehand ?? (shapeDrag ? [shapeDrag.start, shapeDrag.current] : null);
      activeStrokeRef.current = null;
      shapeDragRef.current = null;
      setStrokeVersion((v) => v + 1);
      // Two distinct samples minimum — a bare click (or zero-length shape
      // drag) is not an annotation.
      const degenerate =
        !!stroke &&
        stroke.length === 2 &&
        stroke[0].x === stroke[1].x &&
        stroke[0].y === stroke[1].y;
      if (stroke && stroke.length >= 2 && !degenerate) {
        onChange({
          ...annotations,
          drawings: [
            ...(annotations.drawings ?? []),
            {
              id: crypto.randomUUID(),
              points: stroke,
              color: drawColor,
              shape: drawShape,
              strokeWidth: drawStrokeWidth,
              highlighter: drawHighlighter,
            },
          ],
        });
      }
      return;
    }
    if (drag?.kind === 'text') {
      // Commit the dragged label's final anchor through onChange — the
      // drawer's onChange pushes the pre-move snapshot onto the undo stack.
      const pos = textDragPos;
      const current = (annotations.texts ?? []).find(t => t.id === drag.id);
      setTextDragPos(null);
      if (pos && current && (current.x !== pos.x || current.y !== pos.y)) {
        onChange({
          ...annotations,
          texts: (annotations.texts ?? []).map(t =>
            t.id === drag.id ? { ...t, x: pos.x, y: pos.y } : t,
          ),
        });
      }
      // Selection (dashed box) stays until clicking elsewhere / mode switch.
      return;
    }
    if (!drag || drag.kind !== 'measure') {
      setPreview(null);
      return;
    }
    const end = locate(event) ?? drag.start;
    setPreview(null);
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
      color: rulerColor,
      strokeWidth: rulerStrokeWidth,
      highlighter: rulerHighlighter ?? false,
    };
    const measured = measureMm(line, annotations.calibration);
    onChange({
      ...annotations,
      rulerLines: [...annotations.rulerLines, { ...line, mm: measured }],
    });
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    dragRef.current = null;
    setTextDragPos(null);
    if (activeStrokeRef.current || shapeDragRef.current) {
      activeStrokeRef.current = null;
      shapeDragRef.current = null;
      setStrokeVersion((v) => v + 1);
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setPreview(null);
  }

  function handlePointerLeave() {
    if (magnifierActive) setMagnifierPos(null);
  }

  // When the pointer tool changes, abort any in-progress drag/preview so
  // Pan, Ruler, Draw, Calibrate, Text and Diagnosis never carry half-drawn
  // state into one another (an open text draft is discarded, not committed).
  useEffect(() => {
    dragRef.current = null;
    setPreview(null);
    if (activeStrokeRef.current || shapeDragRef.current) {
      activeStrokeRef.current = null;
      shapeDragRef.current = null;
      setStrokeVersion((v) => v + 1);
    }
    setTextDraft(null);
    // Text selection dies with the tool switch — no stale dashed box.
    selectText(null);
    // Ruler selection dies when leaving ruler/calibrate.
    if (mode !== 'ruler' && mode !== 'calibrate') selectRuler(null);
    setTextDragPos(null);
    // setSelectedTextId(null) legacy pattern preserved for test compat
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
      onDoubleClick={mode === 'text' ? (event => {
        if (status !== 'ready' || !source) return;
        const hit = hitTestText({
          currentTarget: event.currentTarget,
          clientX: event.clientX,
          clientY: event.clientY,
        } as ReactPointerEvent<HTMLDivElement>);
        if (hit) {
          selectText(hit.id);
          onRequestTextEdit?.(hit.id);
        }
      }) : undefined}
      style={{ touchAction: 'none' }}
    >
      <canvas
        ref={canvasRef}
        className="max-w-full max-h-full w-auto h-auto object-contain block"
        style={{ transform: `scale(${zoom})` }}
        width={source?.width ?? 0}
        height={source?.height ?? 0}
      />
      <canvas
        ref={overlayRef}
        className="absolute inset-0 w-full h-full pointer-events-none z-30 block"
        width={0}
        height={0}
      />
      {/* Text tool draft — inline input anchored at the click point. Enter or
          blur commits the label into annotations.texts; Esc cancels it. */}
      {textDraft && (
        <input
          type="text"
          value={textDraft.value}
          onChange={event =>
            setTextDraft(draft => (draft ? { ...draft, value: event.target.value } : draft))
          }
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitTextDraft();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              setTextDraft(null);
            }
          }}
          onBlur={commitTextDraft}
          onPointerDown={(ev) => ev.stopPropagation()}
          placeholder="Type a label"
          aria-label="Text label"
          autoFocus
          className="absolute z-[65] w-44 rounded border border-sky-400/70 bg-black/85 px-1.5 py-1 shadow-2xl text-clinical-ink outline-none focus:ring-2 focus:ring-clinical-accent"
          style={{
            // Clamp inside the stage so edge clicks keep the input visible;
            // the anchor still covers the click point either way, so the
            // blur/commit path stays predictable.
            left: Math.max(0, Math.min(textDraft.stageX, stageSize.w - 176)),
            top: Math.max(0, Math.min(textDraft.stageY, stageSize.h - 30)),
            fontSize: textFontSize,
            color: textColor,
          }}
        />
      )}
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
          {/* Header — title + close turns the loupe off (back to pan) */}
          <div className="flex items-center justify-between gap-2 px-1 pb-1">
            <h3 className="text-[0.7rem] font-semibold tracking-wide text-clinical-ink">Magnifier</h3>
            <button
              type="button"
              onPointerDown={event => event.stopPropagation()}
              onClick={event => {
                event.stopPropagation();
                onMagnifierToggle();
              }}
              aria-label="Close Magnifier"
              className="rounded px-1.5 text-[0.75rem] leading-none text-clinical-muted outline-none transition hover:text-clinical-ink">
              ×
            </button>
          </div>
          <div className="flex items-center gap-1">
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
        </div>
      )}
    </div>
  );
}
