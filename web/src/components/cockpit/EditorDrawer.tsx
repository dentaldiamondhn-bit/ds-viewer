'use client';

import { useCallback, useMemo, useState } from 'react';
import XrayCanvas from '../editor/XrayCanvas.tsx';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { saveImageAnnotations } from '../../lib/ds-viewer/localFixtures.ts';
import { queueAnnotationSave } from '../../lib/ds-viewer/syncAnnotations.ts';
import { applyClinicalPreset, CLINICAL_PRESETS } from '../../lib/ds-viewer/clinicalPresets.ts';
import type { ClinicImage, EnhancementPreset, ImageAnnotations } from '../../lib/ds-viewer/types.ts';
import type { CockpitMode } from './Toolbar.actions.ts';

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
  const [editorMode, setEditorMode] = useState<'pan' | 'ruler' | 'calibrate'>('pan');
  const [f34, setF34] = useState(0);
  const [f38, setF38] = useState(4095);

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
              {studyImages.map((img, slotIndex) => {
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
          <div className="flex-1 min-w-0 overflow-hidden relative bg-black">
            {/* Top action bar */}
            <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 px-3 py-2 bg-black/60 backdrop-blur-sm border-b border-white/10">
              <div className="ds-rim inline-flex items-center gap-2 rounded-lg border border-white/10 px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => setZoom(value => Math.max(0.5, Math.round(value * 80) / 100))}
                  aria-label="Zoom out"
                  className="rounded px-2 text-sm text-clinical-ink outline-none hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  −
                </button>
                <span className="min-w-10 text-center text-xs tabular-nums text-clinical-muted">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom(value => Math.min(6, Math.round(value * 125) / 100))}
                  aria-label="Zoom in"
                  className="rounded px-2 text-sm text-clinical-ink outline-none hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  +
                </button>
              </div>
              <div className="ds-rim inline-flex items-center gap-2 rounded-lg border border-white/10 px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => setEditorMode('pan')}
                  aria-pressed={editorMode === 'pan'}
                  aria-label="Pan mode"
                  className={`rounded-md px-2 py-1 text-xs font-medium outline-none transition ${
                    editorMode === 'pan'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Pan
                </button>
                <button
                  type="button"
                  onClick={() => setEditorMode('ruler')}
                  aria-pressed={editorMode === 'ruler'}
                  aria-label="Ruler mode"
                  className={`rounded-md px-2 py-1 text-xs font-medium outline-none transition ${
                    editorMode === 'ruler'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Ruler
                </button>
                <button
                  type="button"
                  onClick={() => setEditorMode('calibrate')}
                  aria-pressed={editorMode === 'calibrate'}
                  aria-label="Calibrate mode"
                  className={`rounded-md px-2 py-1 text-xs font-medium outline-none transition ${
                    editorMode === 'calibrate'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Calibrate
                </button>
                <button
                  type="button"
                  onClick={() => setTurns(value => (value + 1) % 4)}
                  className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Rotate 90°
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                    setTurns(0);
                  }}
                  className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-muted outline-none transition hover:text-clinical-ink focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Reset view
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (annotations.rulerLines.length === 0) return;
                    onChange({ ...annotations, rulerLines: [] });
                  }}
                  disabled={annotations.rulerLines.length === 0}
                  className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-muted outline-none transition hover:text-clinical-ink focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50">
                  Clear rulers ({annotations.rulerLines.length})
                </button>
              </div>
            </div>

            <div className="flex flex-1 min-w-0 overflow-hidden">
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
                onBrightnessChange={setBrightness}
                onContrastChange={setContrast}
                onGammaChange={setGamma}
                onClaheChange={setClahe}
                onSharpenChange={setSharpen}
                onInvertChange={setInvert}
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
                  onChange({ ...annotations, presets: [] });
                }}
                onResetSensorWindow={() => {
                  // Sensor frame defaults handled inside XrayCanvas via sensorFrame prop
                }}
                onClearRulers={() => {
                  onChange({ ...annotations, rulerLines: [] });
                }}
              />
            </div>
          </div>

          {/* Right pane — Function Area */}
          <div className="w-80 min-w-80 overflow-y-auto rounded-xl bg-clinical-surface/50 ds-rim border border-white/10 p-3">
            {/* Filter sliders */}
            <div className="space-y-3">
              <label className="block text-xs font-medium text-clinical-muted">
                Brightness: {brightness}
                <input
                  type="range"
                  min={-100}
                  max={100}
                  value={brightness}
                  onChange={event => setBrightness(Number(event.target.value))}
                  className="mt-1 w-full accent-clinical-accent"
                />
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

            <div className="mt-4">
              <label className="block text-xs font-medium text-clinical-muted mb-2">
                Clinical presets
              </label>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {CLINICAL_PRESETS.map(preset => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => applyClinicalPresetToCanvas(preset)}
                    className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-3 py-1.5 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <label className="block text-xs font-medium text-clinical-muted mb-2">
                Enhancement presets
              </label>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                  placeholder="Preset name"
                />
                <button
                  type="button"
                  className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50">
                  Save preset
                </button>
                {annotations.presets.map(preset => (
                  <button
                    key={preset.id ?? preset.name}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="rounded-lg bg-clinical-accent/10 px-3 py-1.5 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                    Apply {preset.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <div className="flex items-center gap-1.5 text-xs text-clinical-muted mb-2">
                <label className="flex items-center gap-1.5 text-xs text-clinical-muted">
                  <input
                    type="checkbox"
                    checked={clahe}
                    onChange={event => setClahe(event.target.checked)}
                    className="accent-clinical-accent"
                  />
                  CLAHE
                </label>
                <label className="flex items-center gap-1.5 text-xs text-clinical-muted">
                  <input
                    type="checkbox"
                    checked={sharpen}
                    onChange={event => setSharpen(event.target.checked)}
                    className="accent-clinical-accent"
                  />
                  Sharpen
                </label>
                <label className="flex items-center gap-1.5 text-xs text-clinical-muted">
                  <input
                    type="checkbox"
                    checked={invert}
                    onChange={event => setInvert(event.target.checked)}
                    className="accent-clinical-accent"
                  />
                  Invert
                </label>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBrightness(0);
                  setContrast(1);
                  setGamma(1);
                  setClahe(false);
                  setSharpen(false);
                  setInvert(false);
                  onChange({
                    ...annotations,
                    presets: [],
                  });
                }}
                className="text-xs text-clinical-muted underline decoration-dotted outline-none hover:text-clinical-ink focus-visible:ring-2 focus-visible:ring-clinical-accent">
                Reset filters
              </button>
            </div>

            {message && (
              <p className="mt-3 text-xs text-clinical-ink" aria-live="polite">
                {message}
              </p>
            )}
          </div>
        </div>

        <p className="ds-floating-label border-t border-clinical-rim/30 px-4 py-2" aria-live="polite">
          {readOnly
            ? 'Preview only — not saved'
            : message || 'Filters are transient; ruler lines, calibration and presets are saved.'}
        </p>
      </div>
    </div>
  );
}
