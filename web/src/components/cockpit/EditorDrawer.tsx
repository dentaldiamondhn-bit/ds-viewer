'use client';

import { useCallback, useMemo, useState } from 'react';
import XrayCanvas from '../editor/XrayCanvas.tsx';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { saveImageAnnotations } from '../../lib/ds-viewer/localFixtures.ts';
import { queueAnnotationSave } from '../../lib/ds-viewer/syncAnnotations.ts';
import { applyClinicalPreset, CLINICAL_PRESETS } from '../../lib/ds-viewer/clinicalPresets.ts';
import type { ClinicImage, DrawingShape, EnhancementPreset, ImageAnnotations } from '../../lib/ds-viewer/types.ts';
import type { CockpitMode } from './Toolbar.actions.ts';

/** Compact option tables for the floating Draw settings pill. */
const DRAW_SHAPES: { value: DrawingShape; label: string }[] = [
  { value: 'freehand', label: 'Freehand' },
  { value: 'circle', label: 'Circle' },
  { value: 'square', label: 'Square' },
  { value: 'squircle', label: 'Squircle' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'arrow', label: 'Arrow' },
];
const DRAW_WIDTHS = ['1px', '2px', '4px', '6px'] as const;
const DRAW_COLORS: { value: string; label: string }[] = [
  { value: '#38bdf8', label: 'Sky Blue' },
  { value: '#fbbf24', label: 'Amber' },
  { value: '#f87171', label: 'Red' },
  { value: '#34d399', label: 'Emerald' },
  { value: '#ffffff', label: 'White' },
];
/** Quick-jump zoom percentages offered by the toolbar preset dropdown. */
const ZOOM_PRESETS = [50, 75, 100, 150, 200];

export interface EditorDrawerProps {
  image: ClinicImage;
  studyImages: ClinicImage[];
  mode: CockpitMode;
  onClose: () => void;
  onSaved?: (annotations: ImageAnnotations, imageId: string) => void;
  readOnly?: boolean;
}

/**
 * Three-pane X-ray editor workstation:
 *   left  — Photo List (all study images, click to switch)
 *   center — radiograph canvas viewport (full height, no outer scroll)
 *   right — Function Area (filter sliders, clinical presets, enhancement presets)
 *
 * Persistence choice depends on mode; patients table is never written.
 */
export default function EditorDrawer({
  image,
  studyImages,
  mode,
  onClose,
  onSaved,
  readOnly = false,
}: EditorDrawerProps) {
  const [annotations, setAnnotations] = useState<ImageAnnotations>(image.annotations);
  const [activeImageId, setActiveImageId] = useState(image.imageId);
  const [message, setMessage] = useState('');

  // Filter/viewport state — controlled, passed down to XrayCanvas.
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(1);
  const [gamma, setGamma] = useState(1);
  const [clahe, setClahe] = useState(false);
  const [sharpen, setSharpen] = useState(false);
  const [invert, setInvert] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [turns, setTurns] = useState(0);
  const [editorMode, setEditorMode] = useState<'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis'>('pan');
  const [f34, setF34] = useState(0);
  const [f38, setF38] = useState(4095);
  const [colorR, setColorR] = useState(0);
  const [colorG, setColorG] = useState(0);
  const [colorB, setColorB] = useState(0);
  const [magnifierActive, setMagnifierActive] = useState(false);
  const [magnifierRate, setMagnifierRate] = useState<2 | 3>(2);
  const [magnifierArea, setMagnifierArea] = useState<'small' | 'medium' | 'large'>('medium');
  // Draw tool settings — drive the floating Draw pill, flow down to XrayCanvas
  // and are stored per stroke in annotations.drawings on commit (new strokes
  // only; committed annotations are never edited in place).
  const [drawShape, setDrawShape] = useState<DrawingShape>('freehand');
  const [drawStrokeWidth, setDrawStrokeWidth] = useState(2);
  const [drawColor, setDrawColor] = useState('#38bdf8');
  const [drawHighlighter, setDrawHighlighter] = useState(false);
  // Ruler line style for new measurements — drive the floating Length panel,
  // flow down to XrayCanvas and are stored per ruler in
  // annotations.rulerLines on commit (new measurements only).
  const [rulerColor, setRulerColor] = useState('#38bdf8');
  const [rulerStrokeWidth, setRulerStrokeWidth] = useState(2);
  const [activeDiagnosisTool, setActiveDiagnosisTool] = useState<'saprodontia' | 'root-canal' | 'periodontal' | 'crown' | 'diagnosis' | null>(null);
  const [partitionView, setPartitionView] = useState<'1x1' | '2x1' | '2x2'>('1x1');
  const [relocationAction, setRelocationAction] = useState<string | null>(null);

  // Derive the active image from the study list (allows Photo List switching).
  const activeImage = useMemo(
    () => studyImages.find(img => img.imageId === activeImageId) ?? image,
    [studyImages, activeImageId, image],
  );

  async function persist(next: ImageAnnotations) {
    if (readOnly) return;
    setAnnotations(next);
    const db = openViewerDb();
    try {
      if (mode === 'local') await saveImageAnnotations(db, activeImage.imageId, next);
      else await queueAnnotationSave(db, activeImage.imageId, next);
      setMessage(mode === 'local' ? 'Saved to this device.' : 'Saved offline; queued for sync.');
      onSaved?.(next, activeImage.imageId);
    } catch (cause) {
      setMessage(`Could not save annotations — ${cause instanceof Error ? cause.message : 'unknown error'}.`);
    }
  }

  function applyPreset(preset: EnhancementPreset) {
    setBrightness(preset.brightness);
    setContrast(preset.contrast);
    setGamma(preset.gamma);
    setClahe(preset.clahe);
    setSharpen(preset.sharpen);
    setInvert(preset.invert);
    onChange({ ...annotations, presets: [...annotations.presets, preset] });
  }

  function applyClinicalPresetToCanvas(preset: (typeof CLINICAL_PRESETS)[number]) {
    setBrightness(preset.brightness);
    setContrast(preset.contrast);
    setGamma(preset.gamma);
    setClahe(preset.clahe);
    setSharpen(preset.sharpen);
    setInvert(preset.invert);
    onChange(applyClinicalPreset(annotations, preset));
  }

  function onChange(next: ImageAnnotations) {
    if (!readOnly) void persist(next);
  }

  function switchImage(nextImage: ClinicImage) {
    setActiveImageId(nextImage.imageId);
    setAnnotations(nextImage.annotations);
    setBrightness(0);
    setContrast(1);
    setGamma(1);
    setClahe(false);
    setSharpen(false);
    setInvert(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setTurns(0);
    setEditorMode('pan');
  }

  /** Select exactly one pointer tool — re-clicking the active drawing tool
   *  deselects back to pan, and any non-pan tool drops the loupe so at most
   *  one floating tool card is ever shown. */
  const selectTool = (next: 'pan' | 'ruler' | 'draw' | 'calibrate' | 'diagnosis') => {
    const deselecting = next !== 'pan' && editorMode === next;
    setEditorMode(deselecting ? 'pan' : next);
    if (next !== 'diagnosis') setActiveDiagnosisTool(null);
    if (next !== 'pan') setMagnifierActive(false);
  };

  /** Loupe toggle — re-click turns it off (back to pan); turning it on forces
   *  pan mode and clears diagnosis placement so one tool owns the pointer. */
  const toggleMagnifier = () => {
    const turningOn = !magnifierActive;
    setMagnifierActive(turningOn);
    setEditorMode('pan');
    if (turningOn) setActiveDiagnosisTool(null);
  };

  /** Simulation Diagnosis placement — always drops the loupe (exclusivity). */
  const selectDiagnosisTool = (
    tool: 'saprodontia' | 'root-canal' | 'periodontal' | 'crown' | 'diagnosis',
  ) => {
    setEditorMode('diagnosis');
    setActiveDiagnosisTool(tool);
    setMagnifierActive(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`X-ray editor: ${activeImage.imageId}`}>
      <div
        className="ds-glass ds-rim w-[95vw] max-w-[1440px] h-[90vh] max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">X-ray editor</h2>
            <p className="ds-floating-label">
              {activeImage.imageId} · {readOnly ? 'Preview only' : mode === 'local' ? 'Local fixture mode' : 'Synced workstation'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent">
            Close
          </button>
        </div>

        <div className="flex flex-1 min-w-0 overflow-hidden">
          {/* Left pane — Photo List */}
          <div className="w-40 min-w-40 overflow-y-auto rounded-xl bg-black/20 ds-rim border border-white/10 p-2">
            <p className="text-xs font-semibold text-clinical-muted mb-2 px-2">Photo List</p>
            <div className="space-y-1">
              {studyImages.map((img: ClinicImage, slotIndex: number) => {
                const isActive = img.imageId === activeImageId;
                return (
                  <button
                    key={img.imageId}
                    type="button"
                    onClick={() => switchImage(img)}
                    aria-label={`Slot ${slotIndex + 1}`}
                    aria-pressed={isActive}
                    className={`flex flex-col items-center gap-1 rounded-lg px-1 py-1 outline-none transition ${
                      isActive
                        ? 'bg-clinical-accent/20 border border-clinical-accent/50'
                        : 'border-transparent hover:bg-white/5'
                    }`}>
                    <img
                      src={img.publicUrl || ''}
                      alt={`Slot ${slotIndex + 1} thumbnail`}
                      className="aspect-square w-full rounded-lg bg-black object-contain"
                    />
                    <span className="text-[0.6rem] font-bold text-clinical-accent">
                      {slotIndex + 1}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Center pane — canvas viewport */}
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-black">
            {/* Top action bar — compact icon + dropdown groups, zero clipping */}
            <div
              className="shrink-0 relative z-10 flex flex-nowrap items-center justify-between gap-1 h-9 px-3 bg-black/60 backdrop-blur-sm border-b border-white/10"
            >
              {/* Group A — Reload / Undo / Redo */}
              <div className="ds-rim inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <button
                  type="button"
                  onClick={() => {
                    setBrightness(0);
                    setContrast(1);
                    setGamma(1);
                    setClahe(false);
                    setSharpen(false);
                    setInvert(false);
                    setColorR(0);
                    setColorG(0);
                    setColorB(0);
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                    setTurns(0);
                    onChange({
                      ...annotations,
                      presets: [],
                      rulerLines: [],
                      drawings: [],
                      diagnosisMarkers: [],
                      mmPerPixel: null,
                    });
                    setMessage('Reloaded.');
                  }}
                  aria-label="Reload"
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  ↻
                </button>
                <button
                  type="button"
                  disabled
                  aria-label="Undo"
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-muted outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50">
                  ↶
                </button>
                <button
                  type="button"
                  disabled
                  aria-label="Redo"
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-muted outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50">
                  ↷
                </button>
              </div>

              {/* Group B — Partition view */}
              <div className="ds-rim inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <label className="text-[0.65rem] text-clinical-muted">Partition</label>
                <select
                  value={partitionView}
                  onChange={event => {
                    const view = event.target.value as '1x1' | '2x1' | '2x2';
                    setPartitionView(view);
                    setMessage(`Partition view ${view}.`);
                  }}
                  className="rounded text-[0.65rem] text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent">
                  <option value="1x1">1×1</option>
                  <option value="2x1">2×1</option>
                  <option value="2x2">2×2</option>
                </select>
              </div>

              {/* Group C — Relocation */}
              <div className="ds-rim inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <select
                  value={relocationAction ?? ''}
                  onChange={event => {
                    const action = event.target.value as 'mirror' | 'flip' | 'rotateL' | 'rotateR';
                    setRelocationAction(null);
                    switch (action) {
                      case 'mirror':
                        setMessage('Mirrored horizontally.');
                        break;
                      case 'flip':
                        setMessage('Flipped vertically.');
                        break;
                      case 'rotateL':
                        setTurns(t => (t + 3) % 4);
                        setMessage('Rotated left 90°.');
                        break;
                      case 'rotateR':
                        setTurns(t => (t + 1) % 4);
                        setMessage('Rotated right 90°.');
                        break;
                    }
                  }}
                  className="rounded text-[0.65rem] text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent">
                  <option value="">Relocation ▾</option>
                  <option value="mirror">Mirror</option>
                  <option value="flip">Flip</option>
                  <option value="rotateL">Rotate Left</option>
                  <option value="rotateR">Rotate Right</option>
                </select>
              </div>

              {/* Group D — Zoom: − / preset dropdown / + wired to zoom state */}
              <div className="ds-rim inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <button
                  type="button"
                  onClick={() => setZoom(value => Math.max(0.5, Math.round(value * 75) / 100))}
                  aria-label="Zoom out"
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  −
                </button>
                <select
                  value={Math.round(zoom * 100)}
                  onChange={event => setZoom(Number(event.target.value) / 100)}
                  aria-label="Zoom preset"
                  className="rounded text-[0.65rem] text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent">
                  <option value={50}>50%</option>
                  <option value={75}>75%</option>
                  <option value={100}>100%</option>
                  <option value={150}>150%</option>
                  <option value={200}>200%</option>
                  {ZOOM_PRESETS.includes(Math.round(zoom * 100)) ? null : (
                    <option value={Math.round(zoom * 100)}>{Math.round(zoom * 100)}%</option>
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => setZoom(value => Math.min(6, Math.round(value * 125) / 100))}
                  aria-label="Zoom in"
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  +
                </button>
              </div>
              {/* Group E — Pointer tools (Pan | Loupe | Draw | Ruler | Calibrate | Clear) */}
              <div className="ds-rim inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <button
                  type="button"
                  onClick={() => selectTool('pan')}
                  aria-pressed={editorMode === 'pan'}
                  aria-label="Pan mode"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    editorMode === 'pan'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Pan
                </button>
                <button
                  type="button"
                  onClick={() => toggleMagnifier()}
                  aria-pressed={magnifierActive}
                  aria-label="Magnifier loupe"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    magnifierActive
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Loupe
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('draw')}
                  aria-pressed={editorMode === 'draw'}
                  aria-label="Draw mode"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    editorMode === 'draw'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Draw
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('ruler')}
                  aria-pressed={editorMode === 'ruler'}
                  aria-label="Ruler mode"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    editorMode === 'ruler'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Ruler
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('calibrate')}
                  aria-pressed={editorMode === 'calibrate'}
                  aria-label="Calibrate"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    editorMode === 'calibrate'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Calibrate
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChange({
                      ...annotations,
                      rulerLines: [],
                      drawings: [],
                      diagnosisMarkers: [],
                      mmPerPixel: null,
                    });
                    setMessage('Annotations cleared.');
                  }}
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-muted outline-none transition hover:text-clinical-ink focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50">
                  Clear
                </button>
              </div>

              {/* Group F — Save */}
              <div className="ds-rim inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <button
                  type="button"
                  onClick={() => {
                    onChange({ ...annotations, presets: [] });
                    setMessage('Saved.');
                  }}
                  className="rounded px-2 py-1 text-[0.7rem] font-medium text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Save
                </button>
              </div>
            </div>

            {/* Canvas stage — sits strictly below the toolbar row. `relative`
                anchors the floating Draw settings pill to this stage. */}
            <div className="relative flex-1 min-h-0 w-full flex items-center justify-center bg-black rounded-xl overflow-hidden p-2">
              <XrayCanvas
                image={activeImage}
                annotations={annotations}
                onChange={onChange}
                brightness={brightness}
                contrast={contrast}
                gamma={gamma}
                clahe={clahe}
                sharpen={sharpen}
                invert={invert}
                colorR={colorR}
                colorG={colorG}
                colorB={colorB}
                onBrightnessChange={setBrightness}
                onContrastChange={setContrast}
                onGammaChange={setGamma}
                onClaheChange={setClahe}
                onSharpenChange={setSharpen}
                onInvertChange={setInvert}
                onColorRChange={setColorR}
                onColorGChange={setColorG}
                onColorBChange={setColorB}
                f34={f34}
                f38={f38}
                onF34Change={setF34}
                onF38Change={setF38}
                zoom={zoom}
                pan={pan}
                turns={turns}
                onZoomChange={setZoom}
                onPanChange={setPan}
                onTurnsChange={setTurns}
                mode={editorMode}
                onModeChange={setEditorMode}
                magnifierActive={magnifierActive}
                onMagnifierToggle={() => {
                  setMagnifierActive(false);
                  setEditorMode('pan');
                }}
                magnifierRate={magnifierRate}
                onMagnifierRateChange={setMagnifierRate}
                magnifierArea={magnifierArea}
                onMagnifierAreaChange={setMagnifierArea}
                drawShape={drawShape}
                drawStrokeWidth={drawStrokeWidth}
                drawColor={drawColor}
                drawHighlighter={drawHighlighter}
                rulerColor={rulerColor}
                rulerStrokeWidth={rulerStrokeWidth}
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
                  setColorR(0);
                  setColorG(0);
                  setColorB(0);
                  onChange({ ...annotations, presets: [] });
                }}
                onResetSensorWindow={() => {
                  // Sensor frame defaults handled inside XrayCanvas via sensorFrame prop
                }}
                onClearRulers={() => {
                  onChange({
                    ...annotations,
                    rulerLines: [],
                    drawings: [],
                    diagnosisMarkers: [],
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
                onPartitionChange={view => {
                  setMessage(`Partition view ${view}.`);
                }}
                sensorFrame={undefined}
              />

              {/* Floating Draw settings — compact vertical palette in the
                  black left margin; only while the Draw tool is active,
                  stacked beneath the Loupe pill (top-14) when it is showing. */}
              {editorMode === 'draw' && (
                <div
                  className={`absolute ${magnifierActive ? 'top-14' : 'top-3'} left-3 z-[60] ds-glass ds-rim rounded-lg border border-white/20 bg-black/60 backdrop-blur-sm flex flex-col gap-2 w-32 p-2.5 shadow-2xl`}
                  aria-label="Draw tool settings"
                >
                  {/* Header — title + close returns to pan mode */}
                  <div className="flex items-center justify-between">
                    <h3 className="text-[0.7rem] font-semibold tracking-wide text-clinical-ink">Draw</h3>
                    <button
                      type="button"
                      onClick={() => setEditorMode('pan')}
                      aria-label="Close Draw settings"
                      className="rounded px-1.5 text-[0.75rem] leading-none text-clinical-muted outline-none transition hover:text-clinical-ink">
                      ×
                    </button>
                  </div>

                  {/* Shape — compact 2-column grid */}
                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Shape</span>
                    <div className="grid grid-cols-2 gap-1">
                      {DRAW_SHAPES.map(shape => (
                        <button
                          key={shape.value}
                          type="button"
                          onClick={() => setDrawShape(shape.value)}
                          aria-pressed={drawShape === shape.value}
                          aria-label={`${shape.label} shape`}
                          className={`rounded px-1 py-0.5 text-[0.6rem] font-medium outline-none transition ${
                            drawShape === shape.value
                              ? 'bg-clinical-accent/20 text-clinical-ink'
                              : 'text-clinical-muted hover:text-clinical-ink'
                          }`}>
                          {shape.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Width — compact 4-button row */}
                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Width</span>
                    <div className="grid grid-cols-4 gap-1">
                      {DRAW_WIDTHS.map(width => (
                        <button
                          key={width}
                          type="button"
                          onClick={() => setDrawStrokeWidth(Number.parseInt(width, 10))}
                          aria-pressed={drawStrokeWidth === Number.parseInt(width, 10)}
                          aria-label={`Stroke width ${width}`}
                          className={`rounded px-1 py-0.5 text-[0.6rem] font-medium outline-none transition ${
                            drawStrokeWidth === Number.parseInt(width, 10)
                              ? 'bg-clinical-accent/20 text-clinical-ink'
                              : 'text-clinical-muted hover:text-clinical-ink'
                          }`}>
                          {width}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Highlighter — full-width toggle */}
                  <button
                    type="button"
                    onClick={() => setDrawHighlighter(on => !on)}
                    aria-pressed={drawHighlighter}
                    className={`w-full rounded border px-2 py-1 text-[0.6rem] font-medium outline-none transition ${
                      drawHighlighter
                        ? 'border-amber-300/60 bg-amber-400/20 text-amber-200'
                        : 'border-white/20 text-clinical-muted hover:text-clinical-ink'
                    }`}>
                    Highlighter: {drawHighlighter ? 'On' : 'Off'}
                  </button>

                  {/* Colour — compact horizontal swatch row */}
                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Color</span>
                    <div className="flex items-center gap-1">
                      {DRAW_COLORS.map(swatch => (
                        <button
                          key={swatch.value}
                          type="button"
                          onClick={() => setDrawColor(swatch.value)}
                          aria-pressed={drawColor === swatch.value}
                          aria-label={`Stroke color ${swatch.label}`}
                          title={swatch.label}
                          className={`h-3.5 w-3.5 rounded-full border transition ${
                            drawColor === swatch.value
                              ? 'border-white ring-2 ring-clinical-accent'
                              : 'border-white/40 hover:border-white/80'
                          }`}
                          style={{ backgroundColor: swatch.value }} />
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Floating Length (ruler measurements) — compact vertical card
                  in the black left margin, same glass styling as the Draw
                  palette; shown for both ruler and calibrate modes. */}
              {(editorMode === 'ruler' || editorMode === 'calibrate') && (
                <div
                  className={`absolute ${magnifierActive ? 'top-14' : 'top-3'} left-3 z-[60] flex flex-col gap-2 w-44 p-2.5 ds-glass ds-rim backdrop-blur bg-black/60 border-white/20 rounded-xl shadow-2xl`}
                  aria-label="Length ruler measurements"
                >
                  {/* Header — title + close returns to pan mode */}
                  <div className="flex items-center justify-between">
                    <h3 className="text-[0.7rem] font-semibold tracking-wide text-clinical-ink">Length</h3>
                    <button
                      type="button"
                      onClick={() => setEditorMode('pan')}
                      aria-label="Close Length panel"
                      className="rounded px-1.5 text-[0.75rem] leading-none text-clinical-muted outline-none transition hover:text-clinical-ink">
                      ×
                    </button>
                  </div>

                  {/* Calibration readout + mode-aware tip */}
                  <div className="space-y-0.5 text-[0.6rem] text-clinical-muted">
                    <div className="ds-rim rounded border border-white/10 bg-black/40 px-1.5 py-1 font-mono text-clinical-ink">
                      Rate: {(annotations.mmPerPixel ?? 0.020).toFixed(6)} mm/px
                    </div>
                    <p>
                      {editorMode === 'calibrate'
                        ? 'Drag known reference length'
                        : 'Drag on radiograph to measure'}
                    </p>
                  </div>

                  {/* Ruler line style — applies to NEW measurements only */}
                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Width</span>
                    <div className="grid grid-cols-4 gap-1">
                      {DRAW_WIDTHS.map(width => (
                        <button
                          key={width}
                          type="button"
                          onClick={() => setRulerStrokeWidth(Number.parseInt(width, 10))}
                          aria-pressed={rulerStrokeWidth === Number.parseInt(width, 10)}
                          aria-label={`Ruler width ${width}`}
                          className={`rounded px-1 py-0.5 text-[0.6rem] font-medium outline-none transition ${
                            rulerStrokeWidth === Number.parseInt(width, 10)
                              ? 'bg-clinical-accent/20 text-clinical-ink'
                              : 'text-clinical-muted hover:text-clinical-ink'
                          }`}>
                          {width}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Color</span>
                    <div className="flex items-center gap-1">
                      {DRAW_COLORS.map(swatch => (
                        <button
                          key={swatch.value}
                          type="button"
                          onClick={() => setRulerColor(swatch.value)}
                          aria-pressed={rulerColor === swatch.value}
                          aria-label={`Ruler color ${swatch.label}`}
                          title={swatch.label}
                          className={`h-3.5 w-3.5 rounded-full border transition ${
                            rulerColor === swatch.value
                              ? 'border-white ring-2 ring-clinical-accent'
                              : 'border-white/40 hover:border-white/80'
                          }`}
                          style={{ backgroundColor: swatch.value }} />
                      ))}
                    </div>
                  </div>

                  {/* Scrollable measurement log — endpoint index tags map each
                      row to its exact line on the radiograph. */}
                  {annotations.rulerLines.length === 0 ? (
                    <p className="text-[0.6rem] italic text-clinical-muted">No measurements yet</p>
                  ) : (
                    <>
                      <div className="max-h-48 overflow-y-auto space-y-1.5">
                        {annotations.rulerLines.map((line, i) => (
                          <div
                            key={line.id}
                            className="ds-rim rounded border border-white/10 bg-black/40 px-1.5 py-1">
                            <div className="flex items-start justify-between gap-1">
                              <div className="min-w-0 space-y-0.5 text-[0.6rem] text-clinical-ink">
                                <div className="font-mono">
                                  {`${2 * i}--${2 * i + 1}`}: {(Math.hypot(line.x2 - line.x1, line.y2 - line.y1) * (annotations.mmPerPixel ?? 0.020)).toFixed(2)} mm
                                </div>
                                <div className="text-clinical-muted">
                                  {`${2 * i}--${2 * i + 1}`} Total Length: {(Math.hypot(line.x2 - line.x1, line.y2 - line.y1) * (annotations.mmPerPixel ?? 0.020)).toFixed(2)} mm
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  onChange({
                                    ...annotations,
                                    rulerLines: annotations.rulerLines.filter((_, index) => index !== i),
                                  })
                                }
                                aria-label={`Delete measurement ${2 * i}--${2 * i + 1}`}
                                className="rounded px-1 text-[0.65rem] leading-none text-clinical-muted outline-none transition hover:text-red-400">
                                ×
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => onChange({ ...annotations, rulerLines: [] })}
                        className="w-full rounded border border-white/20 px-2 py-1 text-[0.6rem] font-medium text-clinical-muted outline-none transition hover:text-clinical-ink">
                        Clear Rulers
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right pane — Function Area */}
          <div className="w-80 min-w-80 min-h-0 h-full overflow-y-auto overflow-x-hidden pr-1 space-y-2.5 rounded-xl bg-clinical-surface/50 ds-rim border border-white/10 p-2">
            {/* Color Adjust */}
            <div className="space-y-2">
              <label className="block text-xs font-medium text-clinical-muted">
                Color Adjust
              </label>
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-xs text-clinical-muted">
                  <div className="w-1 h-1 rounded bg-red-500" />
                  <span className="ml-0.5">Red</span>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    value={colorR}
                    onChange={event => setColorR(Number(event.target.value))}
                    className="w-full accent-red-500"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs text-clinical-muted">
                  <div className="w-1 h-1 rounded bg-green-500" />
                  <span className="ml-0.5">Green</span>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    value={colorG}
                    onChange={event => setColorG(Number(event.target.value))}
                    className="w-full accent-green-500"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs text-clinical-muted">
                  <div className="w-1 h-1 rounded bg-blue-500" />
                  <span className="ml-0.5">Blue</span>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    value={colorB}
                    onChange={event => setColorB(Number(event.target.value))}
                    className="w-full accent-blue-500"
                  />
                </label>
              </div>
            </div>

            <div className="mt-4">
              <label className="block text-xs font-medium text-clinical-muted mb-1">
                Bright/Contrast
              </label>
              <label className="block text-xs font-medium text-clinical-muted">
                Contrast: {contrast.toFixed(2)}
                <input
                  type="range"
                  min={0.2}
                  max={2}
                  step={0.05}
                  value={contrast}
                  onChange={event => setContrast(Number(event.target.value))}
                  className="mt-1 w-full accent-clinical-accent"
                />
              </label>
              <label className="block text-xs font-medium text-clinical-muted">
                Gamma: {gamma.toFixed(2)}
                <input
                  type="range"
                  min={0.2}
                  max={3}
                  step={0.05}
                  value={gamma}
                  onChange={event => setGamma(Number(event.target.value))}
                  className="mt-1 w-full accent-clinical-accent"
                />
              </label>
            </div>

            {f34 !== undefined && f38 !== undefined && (
              <div className="mt-4">
                <label className="block text-xs font-medium text-clinical-muted mb-1">
                  F34 / F38 Sensor Window
                </label>
                <label className="block text-xs text-clinical-muted">
                  F34: {f34}
                  <input
                    type="range"
                    min={0}
                    max={4095}
                    value={f34}
                    onChange={event => setF34(Number(event.target.value))}
                    className="mt-1 w-full accent-clinical-accent"
                  />
                </label>
                <label className="block text-xs text-clinical-muted">
                  F38: {f38}
                  <input
                    type="range"
                    min={0}
                    max={4095}
                    value={f38}
                    onChange={event => setF38(Number(event.target.value))}
                    className="mt-1 w-full accent-clinical-accent"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setF34(0);
                    setF38(4095);
                    setGamma(1);
                  }}
                  className="mt-1 text-[0.7rem] text-clinical-muted underline decoration-dotted outline-none hover:text-clinical-ink">
                  Reset Auto Window
                </button>
              </div>
            )}

            <div className="mt-4">
              <label className="block text-xs font-medium text-clinical-muted mb-1">
                Image Process
              </label>
              <div className="mt-1 grid grid-cols-2 gap-1.5">
                <button
                  key="clahe"
                  type="button"
                  onClick={() => {
                    setClahe(true);
                    onChange({
                      ...annotations,
                      presets: [...annotations.presets, { name: 'Smart contrast', brightness: 0, contrast: 1, gamma: 1, clahe: true, sharpen: false, invert: false }],
                    });
                  }}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Smart contrast
                </button>
                <button
                  key="sharpen"
                  type="button"
                  onClick={() => {
                    setSharpen(true);
                    onChange({
                      ...annotations,
                      presets: [
                        ...annotations.presets,
                        { name: 'Smart Sharpen', brightness: 0, contrast: 1, gamma: 1, clahe: false, sharpen: true, invert: false },
                      ],
                    });
                  }}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Smart Sharpen
                </button>
                <button
                  key="invert"
                  type="button"
                  onClick={() => {
                    setInvert(true);
                    onChange({ ...annotations, presets: [...annotations.presets, { name: 'Negative', brightness: 0, contrast: 1, gamma: 1, clahe: false, sharpen: false, invert: true }] });
                  }}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Negative
                </button>
                <button
                  key="colorize"
                  type="button"
                  onClick={() => {
                    onChange({ ...annotations, presets: [...annotations.presets, { name: 'Colorize', brightness: 0, contrast: 1, gamma: 1, clahe: false, sharpen: false, invert: false }] });
                  }}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Colorize
                </button>
                <button
                  key="embossment"
                  type="button"
                  onClick={() => {
                    onChange({ ...annotations, presets: [...annotations.presets, { name: 'Embossment', brightness: 0, contrast: 1, gamma: 1, clahe: false, sharpen: false, invert: false }] });
                  }}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Embossment
                </button>
                <button
                  key="normalize"
                  type="button"
                  onClick={() => {
                    onChange({ ...annotations, presets: [...annotations.presets, { name: 'Normalize', brightness: 0, contrast: 1, gamma: 1, clahe: false, sharpen: false, invert: false }] });
                  }}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Normalize
                </button>
                <button
                  key="denoise"
                  type="button"
                  onClick={() => {
                    onChange({ ...annotations, presets: [...annotations.presets, { name: 'Denoise', brightness: 0, contrast: 1, gamma: 1, clahe: false, sharpen: false, invert: false }] });
                  }}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Denoise
                </button>
                <button
                  key="soft"
                  type="button"
                  onClick={() => {
                    onChange({ ...annotations, presets: [...annotations.presets, { name: 'Soft', brightness: 0, contrast: 1, gamma: 1, clahe: false, sharpen: false, invert: false }] });
                  }}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Soft
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBrightness(0);
                    setContrast(1);
                    setGamma(1);
                    setClahe(false);
                    setSharpen(false);
                    setInvert(false);
                    setColorR(0);
                    setColorG(0);
                    setColorB(0);
                    onChange({ ...annotations, presets: [] });
                  }}
                  className="mt-1 w-full text-[0.7rem] text-clinical-muted underline decoration-dotted outline-none hover:text-clinical-ink">
                  Reset Filters
                </button>
              </div>
            </div>

            <div className="mt-4">
              <label className="block text-xs font-medium text-clinical-muted mb-1">
                Simulation Diagnosis
              </label>
              <div className="mt-1 grid grid-cols-2 gap-1">
                <button
                  key="saprodontia"
                  type="button"
                  onClick={() => selectDiagnosisTool('saprodontia')}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Saprodontia
                </button>
                <button
                  key="rootcanal"
                  type="button"
                  onClick={() => selectDiagnosisTool('root-canal')}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Root canal
                </button>
                <button
                  key="periodontal"
                  type="button"
                  onClick={() => selectDiagnosisTool('periodontal')}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Periodontal
                </button>
                <button
                  key="crown"
                  type="button"
                  onClick={() => selectDiagnosisTool('crown')}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Crown
                </button>
                <button
                  key="diagnosis"
                  type="button"
                  onClick={() => selectDiagnosisTool('diagnosis')}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Diagnosis
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
