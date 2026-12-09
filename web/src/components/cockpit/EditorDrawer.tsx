'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import XrayCanvas from '../editor/XrayCanvas.tsx';
import { openViewerDb, getSensorFrame } from '../../lib/ds-viewer/db.ts';
import type { StoredSensorFrame } from '../../lib/ds-viewer/db.ts';
import { saveImageAnnotations } from '../../lib/ds-viewer/localFixtures.ts';
import { queueAnnotationSave } from '../../lib/ds-viewer/syncAnnotations.ts';
import { applyClinicalPreset, CLINICAL_PRESETS } from '../../lib/ds-viewer/clinicalPresets.ts';
import { compareImageSlots } from '../../lib/ds-viewer/layouts.ts';
import type { ClinicImage, ClinicStudy, DrawingShape, EnhancementPreset, ImageAnnotations } from '../../lib/ds-viewer/types.ts';
import type { CockpitMode } from './Toolbar.actions.ts';

/** Compact option tables for the floating Draw settings pill. */
const DRAW_SHAPES: { value: DrawingShape; label: string }[] = [
  { value: 'freehand', label: 'Mano Alzada' },
  { value: 'circle', label: 'Círculo' },
  { value: 'square', label: 'Cuadrado' },
  { value: 'squircle', label: 'Rectángulo Redondeado' },
  { value: 'triangle', label: 'Triángulo' },
  { value: 'arrow', label: 'Flecha' },
];
const DRAW_WIDTHS = ['1px', '2px', '4px', '6px'] as const;
const DRAW_COLORS: { value: string; label: string }[] = [
  { value: '#38bdf8', label: 'Azul Cielo' },
  { value: '#fbbf24', label: 'Ámbar' },
  { value: '#f87171', label: 'Rojo' },
  { value: '#34d399', label: 'Esmeralda' },
  { value: '#ffffff', label: 'Blanco' },
];
/** Quick-jump zoom percentages offered by the toolbar preset dropdown. */
const ZOOM_PRESETS = [50, 75, 100, 150, 200];

/** Undo/redo snapshot: annotations + view transforms ONLY. Continuous filter
 *  slider drags are deliberately excluded — Reset Filters is their undo path. */
interface EditorSnapshot {
  annotations: ImageAnnotations;
  turns: number;
  flipH: boolean;
  flipV: boolean;
}
/** Per-image history so switching radiographs never loses either stack. */
type HistoryState = Record<string, { past: EditorSnapshot[]; future: EditorSnapshot[] }>;

/** Inline SVG glyphs for the Partition and Relocation dropdowns — a native
 *  <select> cannot render icons, so both menus are custom button + listbox
 *  pairs whose options carry matching `data-icon` keys. */
function DropdownIcon({ name }: { name: string }) {
  const stroke = {
    width: 12,
    height: 12,
    viewBox: '0 0 12 12',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.25,
    'aria-hidden': true as const,
    className: 'shrink-0',
  };
  switch (name) {
    case 'partition-1x1':
      return <svg {...stroke}><rect x="1.5" y="1.5" width="9" height="9" /></svg>;
    case 'partition-2x1':
      return (
        <svg {...stroke}>
          <rect x="1.5" y="1.5" width="9" height="9" />
          <line x1="6" y1="1.5" x2="6" y2="10.5" />
        </svg>
      );
    case 'partition-2x2':
      return (
        <svg {...stroke}>
          <rect x="1.5" y="1.5" width="9" height="9" />
          <line x1="6" y1="1.5" x2="6" y2="10.5" />
          <line x1="1.5" y1="6" x2="10.5" y2="6" />
        </svg>
      );
    case 'relocation':
      // Circular arrow — the relocation menu's umbrella glyph.
      return (
        <svg {...stroke}>
          <path d="M10.4 6A4.4 4.4 0 1 1 8.9 2.6" />
          <polyline points="10.6 1.4 10.6 4.2 7.8 4.2" />
        </svg>
      );
    case 'mirror':
      // Two halves mirrored across a dashed centre line.
      return (
        <svg {...stroke}>
          <line x1="6" y1="1.5" x2="6" y2="10.5" strokeDasharray="1.6 1.4" />
          <path d="M4.6 3.4 1.8 6l2.8 2.6z" fill="currentColor" stroke="none" />
          <path d="M7.4 3.4 10.2 6 7.4 8.6z" />
        </svg>
      );
    case 'flip':
      // Two halves mirrored across a dashed centre row.
      return (
        <svg {...stroke}>
          <line x1="1.5" y1="6" x2="10.5" y2="6" strokeDasharray="1.6 1.4" />
          <path d="M3.4 4.6 6 1.8l2.6 2.8z" fill="currentColor" stroke="none" />
          <path d="M3.4 7.4 6 10.2l2.6-2.8z" />
        </svg>
      );
    case 'rotate-left':
      return (
        <svg {...stroke}>
          <polyline points="4.8 1.5 1.8 1.5 1.8 4.5" />
          <path d="M2.2 7.6A4.4 4.4 0 1 0 6.4 2.6H4.6" />
        </svg>
      );
    case 'rotate-right':
      return (
        <svg {...stroke}>
          <polyline points="7.2 1.5 10.2 1.5 10.2 4.5" />
          <path d="M9.8 7.6A4.4 4.4 0 1 1 5.6 2.6h1.8" />
        </svg>
      );
    default:
      return null;
  }
}

/** Draggable floating card wrapper — shared by Magnifier, Draw, Text, Length. */
function DraggableFloatingCard({
  isOpen,
  onClose,
  title,
  children,
  id,
  initialPos = { x: 12, y: 12 },
  cardPositions,
  setCardPositions,
  stageContainerRef,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  id: string;
  initialPos?: { x: number; y: number };
  cardPositions: Record<string, { x: number; y: number }>;
  setCardPositions: React.Dispatch<React.SetStateAction<Record<string, { x: number; y: number }>>>;
  stageContainerRef: React.RefObject<HTMLDivElement | null>;
}): React.ReactElement | null {
  if (!isOpen) return null;
  const pos = cardPositions[id] ?? initialPos;
  const cardRef = useRef<HTMLDivElement>(null);
  const dragOriginRef = useRef<{
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    stageWidth: number;
    stageHeight: number;
    cardWidth: number;
    cardHeight: number;
  } | null>(null);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;

    e.preventDefault();
    e.stopPropagation();

    const cardEl = cardRef.current;
    const stageEl = stageContainerRef.current;
    if (!cardEl || !stageEl) return;

    const cardRect = cardEl.getBoundingClientRect();
    const stageRect = stageEl.getBoundingClientRect();

    dragOriginRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      stageWidth: stageRect.width,
      stageHeight: stageRect.height,
      cardWidth: cardRect.width,
      cardHeight: cardRect.height,
    };

    const handlePointerMove = (ev: PointerEvent) => {
      const origin = dragOriginRef.current;
      if (!origin) return;

      const nextX = Math.max(0, Math.min(
        origin.originX + (ev.clientX - origin.startClientX),
        Math.max(0, origin.stageWidth - origin.cardWidth)
      ));
      const nextY = Math.max(0, Math.min(
        origin.originY + (ev.clientY - origin.startClientY),
        Math.max(0, origin.stageHeight - origin.cardHeight)
      ));

      setCardPositions(prev => ({ ...prev, [id]: { x: nextX, y: nextY } }));
    };

    const handlePointerUp = () => {
      dragOriginRef.current = null;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  };

  const handleHeaderDoubleClick = () => {
    setCardPositions(prev => ({ ...prev, [id]: initialPos }));
  };

  return (
    <div
      ref={cardRef}
      onPointerDown={e => e.stopPropagation()}
      className="ds-glass ds-rim rounded-lg border border-white/20 bg-black/60 backdrop-blur-sm flex flex-col gap-2 w-32 p-2.5 shadow-2xl z-[60] absolute"
      style={{ left: pos.x, top: pos.y }}>
      <div
        onPointerDown={handleHeaderPointerDown}
        onDoubleClick={handleHeaderDoubleClick}
        className="flex items-center justify-between gap-1 cursor-grab active:cursor-grabbing select-none px-1 pb-1 touch-none"
        data-drag-handle="true">
        <div className="flex items-center gap-1">
          <span className="text-clinical-muted select-none">⋮⋮</span>
          <h3 className="text-[0.7rem] font-semibold tracking-wide text-clinical-ink">{title}</h3>
        </div>
        <button
          type="button"
          onPointerDown={e => e.stopPropagation()}
          onClick={onClose}
          aria-label={`Cerrar configuración de ${title}`}
          className="rounded px-1.5 text-[0.75rem] leading-none text-clinical-muted outline-none transition hover:text-clinical-ink">
          ×
        </button>
      </div>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

export interface EditorDrawerProps {
  image: ClinicImage;
  studyImages: ClinicImage[];
  study: ClinicStudy | null;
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
  study,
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
  // Clinical filters (legacy Procesamiento de Imagen)
  const [colorize, setColorize] = useState(false);
  const [embossment, setEmbossment] = useState(false);
  const [normalize, setNormalize] = useState(false);
  const [denoise, setDenoise] = useState(false);
  const [soft, setSoft] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [turns, setTurns] = useState(0);
  // Relocation view flips — mirrored through XrayCanvas's paint pass and every
  // annotation / pointer mapping, and recorded in undo history.
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [editorMode, setEditorMode] = useState<'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis' | 'text'>('pan');
  const [f34, setF34] = useState(0);
  const [f38, setF38] = useState(4095);
  const [sensorFrame, setSensorFrame] = useState<StoredSensorFrame | null>(null);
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
  // Text tool settings — drive the floating Text card, flow down to XrayCanvas
  // and are stored per label in annotations.texts on commit (new labels only).
  const [textFontSize, setTextFontSize] = useState(16);
  const [textColor, setTextColor] = useState('#38bdf8');
  // Bidirectional selection state — lifted from XrayCanvas so the floating
  // cards and the radiograph stay in sync.
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [selectedRulerId, setSelectedRulerId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [editingTextDraft, setEditingTextDraft] = useState('');
  const [rulerHighlighter, setRulerHighlighter] = useState(false);
  // Text card direct input — "Add Text" drops the typed label at the active
  // radiograph's center through a one-shot XrayCanvas request (the drawer
  // can't know the decoded bitmap size).
  const [textCardValue, setTextCardValue] = useState('');
  const [centerTextRequest, setCenterTextRequest] = useState<{
    text: string;
    color: string;
    fontSize: number;
    nonce: string;
  } | null>(null);
  const [activeDiagnosisTool, setActiveDiagnosisTool] = useState<'saprodontia' | 'root-canal' | 'periodontal' | 'crown' | 'diagnosis' | null>(null);
  const [partitionView, setPartitionView] = useState<'1x1' | '2x1' | '2x2'>('1x1');
  // Real split viewport: slot assignments per pane (null = empty drop zone)
  // and which pane owns the active radiograph — and therefore every tool,
  // filter and the Undo/Redo stacks.
  const [partitionSlots, setPartitionSlots] = useState<(string | null)[]>([image.imageId]);
  const [activePaneIndex, setActivePaneIndex] = useState(0);
  // Custom dropdown open state — native <select> cannot render SVG icons.
  const [partitionOpen, setPartitionOpen] = useState(false);
  const [relocationOpen, setRelocationOpen] = useState(false);
  // Per-image undo/redo stacks (annotations + view transforms only).
  const [history, setHistory] = useState<HistoryState>({});
  /** Guards the `image` prop sync: only resync when the prop ID really changed. */
  const lastImagePropIdRef = useRef(image.imageId);
  /** Photo List scroll target — the active thumbnail follows the selection. */
  const activeThumbRef = useRef<HTMLButtonElement | null>(null);
  /** Custom dropdown containers — outside pointerdown / Escape closes them. */
  const partitionDropdownRef = useRef<HTMLDivElement | null>(null);
  const relocationDropdownRef = useRef<HTMLDivElement | null>(null);
  /** Row refs for scroll-into-view when selection changes. */
  const textRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const rulerRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  /** Stage container ref (active pane wrapper) for drag bounds clamping. */
  const stageContainerRef = useRef<HTMLDivElement>(null);
  /** Floating card positions — keyed by card id, default {x:12,y:12}. */
  const [cardPositions, setCardPositions] = useState<Record<string, { x: number; y: number }>>({});

  // Clear text selection/editing when leaving Text mode; clear ruler selection
  // when leaving Ruler/Calibrate mode.
  useEffect(() => {
    if (editorMode !== 'text') {
      setSelectedTextId(null);
      setEditingTextId(null);
      setEditingTextDraft('');
    }
    if (editorMode !== 'ruler' && editorMode !== 'calibrate') {
      setSelectedRulerId(null);
    }
  }, [editorMode]);

  // Scroll the focused text row into view.
  useEffect(() => {
    if (selectedTextId) {
      const el = textRowRefs.current.get(selectedTextId);
      el?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedTextId]);

  // Scroll the focused ruler row into view.
  useEffect(() => {
    if (selectedRulerId) {
      const el = rulerRowRefs.current.get(selectedRulerId);
      el?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedRulerId]);

  // Derive the active image from the study list (allows Photo List switching).
  const activeImage = useMemo(
    () => studyImages.find(img => img.imageId === activeImageId) ?? image,
    [studyImages, activeImageId, image],
  );

  /** Photo List order = the cockpit's exact mount order: iArrayPos first (the
   *  layout slot), then date, then legacy id, with imageId as the
   *  deterministic tie-break — so the 1-based slot numbers match the mount
   *  layout 1:1. */
  const sortedImages = useMemo(
    () =>
      [...studyImages].sort((a, b) => {
        const order = compareImageSlots(
          { IArrayPos: a.iArrayPos, ImageDate: null, ImageID: a.legacyImageId },
          { IArrayPos: b.iArrayPos, ImageDate: null, ImageID: b.legacyImageId },
        );
        if (order !== 0) return order;
        return a.imageId < b.imageId ? -1 : a.imageId > b.imageId ? 1 : 0;
      }),
    [studyImages],
  );

  async function persist(next: ImageAnnotations) {
    if (readOnly) return;
    setAnnotations(next);
    const db = openViewerDb();
    try {
      if (mode === 'local') await saveImageAnnotations(db, activeImage.imageId, next);
      else await queueAnnotationSave(db, activeImage.imageId, next);
      setMessage(mode === 'local' ? 'Guardado en este dispositivo.' : 'Guardado sin conexión; en cola para sincronizar.');
      onSaved?.(next, activeImage.imageId);
    } catch (cause) {
      setMessage(`No se pudieron guardar las anotaciones — ${cause instanceof Error ? cause.message : 'error desconocido'}.`);
    }
  }

  /** Push the pre-commit snapshot onto the ACTIVE image's past stack; a new
   *  branch kills the redo future. Both stacks stay capped at 100 entries. */
  function pushHistory() {
    const leaving: EditorSnapshot = { annotations, turns, flipH, flipV };
    setHistory(state => {
      const entry = state[activeImageId];
      return {
        ...state,
        [activeImageId]: {
          past: [...(entry?.past ?? []), leaving].slice(-100),
          future: [],
        },
      };
    });
  }

  /** Apply a snapshot: view transforms directly, annotations through persist
   *  when writable (read-only previews only update local state). */
  function restore(snapshot: EditorSnapshot) {
    setTurns(snapshot.turns);
    setFlipH(snapshot.flipH);
    setFlipV(snapshot.flipV);
    if (readOnly) setAnnotations(snapshot.annotations);
    else void persist(snapshot.annotations);
  }

  function undo() {
    const entry = history[activeImageId];
    const previous =
      entry && entry.past.length > 0 ? entry.past[entry.past.length - 1] : undefined;
    if (!previous) return;
    const leaving: EditorSnapshot = { annotations, turns, flipH, flipV };
    setHistory(state => {
      const current = state[activeImageId];
      if (!current) return state;
      return {
        ...state,
        [activeImageId]: {
          past: current.past.slice(0, -1),
          future: [...current.future, leaving].slice(-100),
        },
      };
    });
    restore(previous);
  }

  function redo() {
    const entry = history[activeImageId];
    const next =
      entry && entry.future.length > 0 ? entry.future[entry.future.length - 1] : undefined;
    if (!next) return;
    const leaving: EditorSnapshot = { annotations, turns, flipH, flipV };
    setHistory(state => {
      const current = state[activeImageId];
      if (!current) return state;
      return {
        ...state,
        [activeImageId]: {
          past: [...current.past, leaving].slice(-100),
          future: current.future.slice(0, -1),
        },
      };
    });
    restore(next);
  }

  // Ctrl+Z / Ctrl+Y (+ Ctrl+Shift+Z) — never while the clinician is typing
  // into an input, textarea, select or contentEditable region.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
        event.preventDefault();
        redo();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [history, activeImageId, annotations, turns, flipH, flipV, readOnly]);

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
    if (readOnly) return;
    pushHistory();
    void persist(next);
  }

  function switchImage(nextImage: ClinicImage) {
    setActiveImageId(nextImage.imageId);
    // The clicked radiograph lands in the ACTIVE pane (every load funnels here).
    setPartitionSlots(slots =>
      slots.map((id, i) => (i === activePaneIndex ? nextImage.imageId : id)),
    );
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
    setFlipH(false);
    setFlipV(false);
    setEditorMode('pan');
  }

  // Double-click (or selection change) swaps the `image` prop while the drawer
  // stays mounted — resync the internal active image exactly like a Photo List
  // click, so the canvas, header and highlight all follow the clicked tile.
  useEffect(() => {
    if (lastImagePropIdRef.current === image.imageId) return;
    lastImagePropIdRef.current = image.imageId;
    switchImage(image);
  }, [image.imageId]);

  // The active pane owns the active radiograph: clicking a pane (or dropping
  // an image onto it) promotes that slot's image into the editor; Photo List
  // clicks go the other way through switchImage's slot assignment.
  useEffect(() => {
    const paneId = partitionSlots[activePaneIndex];
    if (!paneId || paneId === activeImageId) return;
    const found = studyImages.find(img => img.imageId === paneId);
    if (found) switchImage(found);
  }, [partitionSlots, activePaneIndex, activeImageId]);

  // Fetch sensor frame for the active image (for auto-window button)
  useEffect(() => {
    let cancelled = false;
    async function loadSensorFrame() {
      const db = openViewerDb();
      try {
        const frame = await getSensorFrame(db, activeImage.imageId);
        if (!cancelled) setSensorFrame(frame ?? null);
      } catch {
        if (!cancelled) setSensorFrame(null);
      }
    }
    loadSensorFrame();
    return () => { cancelled = true; };
  }, [activeImage.imageId]);

  // Keep the active thumbnail visible as the Photo List selection moves.
  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeImageId]);

  // Outside pointerdown / Escape closes the custom dropdowns (native
  // <select>s like the Zoom preset close themselves, so only the Partition
  // and Relocation menus need this).
  useEffect(() => {
    if (!partitionOpen && !relocationOpen) return;
    function onDocumentPointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (target && partitionDropdownRef.current?.contains(target)) return;
      if (target && relocationDropdownRef.current?.contains(target)) return;
      setPartitionOpen(false);
      setRelocationOpen(false);
    }
    function onDocumentKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setPartitionOpen(false);
        setRelocationOpen(false);
      }
    }
    document.addEventListener('pointerdown', onDocumentPointerDown);
    document.addEventListener('keydown', onDocumentKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onDocumentPointerDown);
      document.removeEventListener('keydown', onDocumentKeyDown);
    };
  }, [partitionOpen, relocationOpen]);

  /** Select exactly one pointer tool — re-clicking the active drawing tool
   *  deselects back to pan, and any non-pan tool drops the loupe so at most
   *  one floating tool card is ever shown. */
  const selectTool = (next: 'pan' | 'ruler' | 'draw' | 'calibrate' | 'diagnosis' | 'text') => {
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

  /** Relocation menu — Mirror / Flip toggle the view flips and Rotate turns
   *  the image; every action snapshots the view first so Undo walks it back. */
  function runRelocation(action: 'mirror' | 'flip' | 'rotate-left' | 'rotate-right') {
    pushHistory();
    switch (action) {
      case 'mirror':
        setFlipH(value => !value);
        setMessage('Espejado horizontalmente.');
        break;
      case 'flip':
        setFlipV(value => !value);
        setMessage('Volteado verticalmente.');
        break;
      case 'rotate-left':
        setTurns(t => (t + 3) % 4);
        setMessage('Girado 90° a la izquierda.');
        break;
      case 'rotate-right':
        setTurns(t => (t + 1) % 4);
        setMessage('Girado 90° a la derecha.');
        break;
    }
  }

  /** Text card "Add Text" / Enter: drop the typed label at the active
   *  radiograph's center. XrayCanvas owns the decoded bitmap, so it performs
   *  the commit (once per nonce) through the normal onChange → undo path. */
  function addCenteredText() {
    const value = textCardValue.trim();
    if (!value) {
      setMessage('Escriba una etiqueta primero.');
      return;
    }
    setCenterTextRequest({
      text: value,
      color: textColor,
      fontSize: textFontSize,
      nonce: crypto.randomUUID(),
    });
    setTextCardValue('');
    setMessage('Etiqueta de texto agregada.');
  }

  /** Split the stage into 1 / 2 / 4 panes. Pane 0 keeps the active
   *  radiograph; every other slot starts as an empty black drop zone
   *  (`null`) so the clinician chooses comparison radiographs intentionally
   *  — by dragging from the Photo List or clicking one into the active pane. */
  function choosePartition(view: '1x1' | '2x1' | '2x2') {
    const length = view === '1x1' ? 1 : view === '2x1' ? 2 : 4;
    const next: (string | null)[] = [activeImageId];
    while (next.length < length) next.push(null);
    setPartitionSlots(next);
    setActivePaneIndex(0);
    setPartitionView(view);
    setPartitionOpen(false);
    setMessage(`Vista de partición ${view}.`);
  }

  /** CSS grid shape for the current partition view (1 cell / 2 / 4). */
  const paneGridClass =
    partitionView === '1x1'
      ? 'grid-cols-1'
      : partitionView === '2x1'
        ? 'grid-cols-2 grid-rows-1'
        : 'grid-cols-2 grid-rows-2';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Editor de rayos X: ${activeImage.imageId}`}>
      <div
        className="ds-glass ds-rim w-[95vw] max-w-[1440px] h-[94vh] max-h-[94vh] flex flex-col overflow-hidden">
        <div className="flex flex-nowrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-4 py-3 h-9 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">Editor de Rayos X</h2>
            <p className="ds-floating-label">
              {study?.patientName ?? 'Paciente desconocido'} · ID: {study?.patientNo ?? study?.legacyPatientId?.toString() ?? '—'} · Ranura {(activeImage.iArrayPos ?? 0) + 1} · {readOnly ? 'Solo vista previa' : mode === 'local' ? 'Modo local de prueba' : 'Estación sincronizada'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent">
            Cerrar
          </button>
        </div>

        <div className="flex flex-1 min-w-0 overflow-hidden">
          {/* Left pane — Photo List */}
          <div className="w-40 min-w-40 overflow-y-auto rounded-xl bg-black/20 ds-rim border border-white/10 p-2">
            <p className="text-xs font-semibold text-clinical-muted mb-2 px-2">Lista de Fotos</p>
            <div className="space-y-1">
              {sortedImages.map((img: ClinicImage, slotIndex: number) => {
                const isActive = img.imageId === activeImageId;
                return (
                  <button
                    key={img.imageId}
                    ref={isActive ? activeThumbRef : undefined}
                    type="button"
                    draggable
                    onDragStart={event => event.dataTransfer.setData('text/plain', img.imageId)}
                    onClick={() => switchImage(img)}
                    aria-label={`Ranura ${slotIndex + 1}`}
                    aria-pressed={isActive}
                    className={`flex flex-col items-center gap-1 rounded-lg px-1 py-1 outline-none transition ${
                      isActive
                        ? 'bg-clinical-accent/20 border border-clinical-accent/50'
                        : 'border-transparent hover:bg-white/5'
                    }`}>
                    {img.publicUrl && (
                      <img
                        src={img.publicUrl}
                        alt={`Miniatura de la ranura ${slotIndex + 1}`}
                        draggable={false}
                        className="aspect-square w-full rounded-lg bg-black object-contain"
                      />
                    )}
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
                    setFlipH(false);
                    setFlipV(false);
                    onChange({
                      ...annotations,
                      presets: [],
                      rulerLines: [],
                      drawings: [],
                      diagnosisMarkers: [],
                      texts: [],
                      mmPerPixel: null,
                    });
                    setMessage('Recargado.');
                  }}
                  aria-label="Recargar"
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  ↻
                </button>
                <button
                  type="button"
                  onClick={undo}
                  disabled={(history[activeImageId]?.past.length ?? 0) === 0}
                  aria-label="Deshacer"
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-muted outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50">
                  ↶
                </button>
                <button
                  type="button"
                  onClick={redo}
                  disabled={(history[activeImageId]?.future.length ?? 0) === 0}
                  aria-label="Rehacer"
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-muted outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50">
                  ↷
                </button>
              </div>

              {/* Group B — Partition view (custom dropdown: native <select>
                  cannot render the per-view SVG icons) */}
              <div
                ref={partitionDropdownRef}
                className="ds-rim relative inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <label className="text-[0.65rem] text-clinical-muted">Partición</label>
                <button
                  type="button"
                  onClick={() => {
                    setPartitionOpen(open => !open);
                    setRelocationOpen(false);
                  }}
                  aria-haspopup="listbox"
                  aria-expanded={partitionOpen}
                  aria-label="Vista de partición"
                  data-icon={`partition-${partitionView}`}
                  className="flex items-center gap-1 rounded border border-white/20 bg-black/60 px-1.5 py-0.5 text-[0.65rem] text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-1 focus-visible:ring-clinical-accent">
                  <DropdownIcon name={`partition-${partitionView}`} />
                  {partitionView === '1x1' ? '1×1' : partitionView === '2x1' ? '2×1' : '2×2'}
                  <span aria-hidden="true">▾</span>
                </button>
                {partitionOpen && (
                  <ul
                    role="listbox"
                    aria-label="Vistas de partición"
                    className="absolute left-0 top-full z-[70] mt-1 w-28 rounded-lg border border-white/20 bg-black/90 p-1 shadow-2xl backdrop-blur-sm">
                    <li>
                      <button
                        type="button"
                        role="option"
                        aria-selected={partitionView === '1x1'}
                        data-icon="partition-1x1"
                        onClick={() => choosePartition('1x1')}
                        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-[0.65rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20">
                        <DropdownIcon name="partition-1x1" />
                        1×1
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        role="option"
                        aria-selected={partitionView === '2x1'}
                        data-icon="partition-2x1"
                        onClick={() => choosePartition('2x1')}
                        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-[0.65rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20">
                        <DropdownIcon name="partition-2x1" />
                        2×1
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        role="option"
                        aria-selected={partitionView === '2x2'}
                        data-icon="partition-2x2"
                        onClick={() => choosePartition('2x2')}
                        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-[0.65rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20">
                        <DropdownIcon name="partition-2x2" />
                        2×2
                      </button>
                    </li>
                  </ul>
                )}
              </div>

              {/* Group C — Relocation (custom dropdown with action icons;
                  Mirror / Flip drive XrayCanvas's view flips) */}
              <div
                ref={relocationDropdownRef}
                className="ds-rim relative inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <button
                  type="button"
                  onClick={() => {
                    setRelocationOpen(open => !open);
                    setPartitionOpen(false);
                  }}
                  aria-haspopup="listbox"
                  aria-expanded={relocationOpen}
                  aria-label="Reubicación"
                  data-icon="relocation"
                  className="flex items-center gap-1 rounded border border-white/20 bg-black/60 px-1.5 py-0.5 text-[0.65rem] text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-1 focus-visible:ring-clinical-accent">
                  <DropdownIcon name="relocation" />
                  Reubicación ▾
                </button>
                {relocationOpen && (
                  <ul
                    role="listbox"
                    aria-label="Acciones de reubicación"
                    className="absolute left-0 top-full z-[70] mt-1 w-32 rounded-lg border border-white/20 bg-black/90 p-1 shadow-2xl backdrop-blur-sm">
                    <li>
                      <button
                        type="button"
                        role="option"
                        aria-selected={flipH}
                        data-icon="mirror"
                        onClick={() => runRelocation('mirror')}
                        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-[0.65rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20">
                        <DropdownIcon name="mirror" />
                        Espejo
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        role="option"
                        aria-selected={flipV}
                        data-icon="flip"
                        onClick={() => runRelocation('flip')}
                        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-[0.65rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20">
                        <DropdownIcon name="flip" />
                        Voltear
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        role="option"
                        aria-selected={false}
                        data-icon="rotate-left"
                        onClick={() => runRelocation('rotate-left')}
                        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-[0.65rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20">
                        <DropdownIcon name="rotate-left" />
                        Girar a la Izquierda
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        role="option"
                        aria-selected={false}
                        data-icon="rotate-right"
                        onClick={() => runRelocation('rotate-right')}
                        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-[0.65rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20">
                        <DropdownIcon name="rotate-right" />
                        Girar a la Derecha
                      </button>
                    </li>
                  </ul>
                )}
              </div>

              {/* Group D — Zoom: − / preset dropdown / + wired to zoom state */}
              <div className="ds-rim inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <button
                  type="button"
                  onClick={() => setZoom(value => Math.max(0.5, Math.round(value * 75) / 100))}
                  aria-label="Alejar"
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  −
                </button>
                <select
                  value={Math.round(zoom * 100)}
                  onChange={event => setZoom(Number(event.target.value) / 100)}
                  aria-label="Zoom predefinido"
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
                  aria-label="Acercar"
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  +
                </button>
              </div>
              {/* Group E — Pointer tools (Pan | Loupe | Draw | Text | Ruler | Calibrate | Clear) */}
              <div className="ds-rim inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <button
                  type="button"
                  onClick={() => selectTool('pan')}
                  aria-pressed={editorMode === 'pan'}
                  aria-label="Modo Mover"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    editorMode === 'pan'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Mover
                </button>
                <button
                  type="button"
                  onClick={() => toggleMagnifier()}
                  aria-pressed={magnifierActive}
                  aria-label="Lupa de aumento"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    magnifierActive
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Lupa
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('draw')}
                  aria-pressed={editorMode === 'draw'}
                  aria-label="Modo Dibujar"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    editorMode === 'draw'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Dibujar
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('text')}
                  aria-pressed={editorMode === 'text'}
                  aria-label="Modo Texto"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    editorMode === 'text'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Texto
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('ruler')}
                  aria-pressed={editorMode === 'ruler'}
                  aria-label="Modo Regla"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    editorMode === 'ruler'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Regla
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('calibrate')}
                  aria-pressed={editorMode === 'calibrate'}
                  aria-label="Calibrar"
                  className={`rounded px-2 py-1 text-[0.7rem] font-medium outline-none transition ${
                    editorMode === 'calibrate'
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}>
                  Calibrar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChange({
                      ...annotations,
                      rulerLines: [],
                      drawings: [],
                      diagnosisMarkers: [],
                      texts: [],
                      mmPerPixel: null,
                    });
                    setMessage('Anotaciones borradas.');
                  }}
                  className="rounded px-2 py-1 text-[0.7rem] text-clinical-muted outline-none transition hover:text-clinical-ink focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50">
                  Borrar
                </button>
              </div>

              {/* Group F — Save */}
              <div className="ds-rim inline-flex items-center gap-1 rounded-lg border border-white/10 px-1 py-1">
                <button
                  type="button"
                  onClick={() => {
                    onChange({ ...annotations, presets: [] });
                    setMessage('Guardado.');
                  }}
                  className="rounded px-2 py-1 text-[0.7rem] font-medium text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Guardar
                </button>
              </div>
            </div>

            {/* Canvas stage — sits strictly below the toolbar row. `relative`
                anchors the floating tool cards to this stage. The pane
                grid splits it for Partition: only the active pane runs the live
                XrayCanvas; inactive panes are static radiograph previews.
                The stageContainerRef is on the FULL center stage so cards can
                be dragged anywhere across the entire stage (including empty panes). */}
            <div
              ref={stageContainerRef}
              className="relative flex-1 min-h-0 w-full flex items-center justify-center bg-black rounded-xl overflow-hidden p-2">
              <div className={`grid ${paneGridClass} gap-1.5 h-full w-full`}>
                {partitionSlots.map((slotId, paneIndex) => {
                  const isActivePane = paneIndex === activePaneIndex;
                  const paneImage = slotId
                    ? studyImages.find(img => img.imageId === slotId)
                    : undefined;
                  return (
                    <div
                      key={paneIndex}
                      onClick={() => setActivePaneIndex(paneIndex)}
                      onDragOver={event => event.preventDefault()}
                      onDrop={event => {
                        const droppedId = event.dataTransfer.getData('text/plain');
                        if (!droppedId || !studyImages.some(img => img.imageId === droppedId)) return;
                        setPartitionSlots(slots =>
                          slots.map((id, index) => (index === paneIndex ? droppedId : id)),
                        );
                        setActivePaneIndex(paneIndex);
                      }}
                      className={`relative min-h-0 min-w-0 overflow-hidden rounded-lg ${
                        // The blue selection halo only makes sense comparing
                        // panes — a lone 1x1 viewport stays un-ringed.
                        isActivePane && partitionView !== '1x1' ? 'ring-2 ring-sky-400' : 'ring-1 ring-white/10'
                      }`}>
                      {isActivePane ? (
              <XrayCanvas
                centerTextRequest={centerTextRequest}
                image={activeImage}
                annotations={annotations}
                onChange={onChange}
                brightness={brightness}
                contrast={contrast}
                gamma={gamma}
                clahe={clahe}
                sharpen={sharpen}
                invert={invert}
                colorize={colorize}
                embossment={embossment}
                normalize={normalize}
                denoise={denoise}
                soft={soft}
                colorR={colorR}
                colorG={colorG}
                colorB={colorB}
                onBrightnessChange={setBrightness}
                onContrastChange={setContrast}
                onGammaChange={setGamma}
                onClaheChange={setClahe}
                onSharpenChange={setSharpen}
                onInvertChange={setInvert}
                onColorizeChange={setColorize}
                onEmbossmentChange={setEmbossment}
                onNormalizeChange={setNormalize}
                onDenoiseChange={setDenoise}
                onSoftChange={setSoft}
                onColorRChange={setColorR}
                onColorGChange={setColorG}
                onColorBChange={setColorB}
                f34={f34}
                f38={f38}
                onF34Change={setF34}
                onF38Change={setF38}
                sensorFrame={sensorFrame}
                zoom={zoom}
                pan={pan}
                turns={turns}
                flipH={flipH}
                flipV={flipV}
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
                textFontSize={textFontSize}
                textColor={textColor}
                selectedTextId={selectedTextId}
                selectedRulerId={selectedRulerId}
                onSelectText={setSelectedTextId}
                onSelectRuler={setSelectedRulerId}
                onRequestTextEdit={setEditingTextId}
                rulerHighlighter={rulerHighlighter}
                activeDiagnosisTool={activeDiagnosisTool}
                onDiagnosisToolChange={setActiveDiagnosisTool}
                onResetView={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                  setTurns(0);
                  setFlipH(false);
                  setFlipV(false);
                }}
                onResetFilters={() => {
                  setBrightness(0);
                  setContrast(1);
                  setGamma(1);
                  setClahe(false);
                  setSharpen(false);
                  setInvert(false);
                  setColorize(false);
                  setEmbossment(false);
                  setNormalize(false);
                  setDenoise(false);
                  setSoft(false);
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
                onPartitionChange={view => {
                  setMessage(`Vista de partición ${view}.`);
                }}
              />
                      ) : paneImage && paneImage.publicUrl ? (
                        <img
                          src={paneImage.publicUrl}
                          alt={`Radiografía del panel ${paneIndex + 1}`}
                          draggable={false}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center rounded-lg border border-dashed border-white/15 text-[0.65rem] text-clinical-muted">
                          Suelte la radiografía
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Floating Magnifier settings — draggable via DraggableFloatingCard. */}
              <DraggableFloatingCard
                id="magnifier"
                isOpen={magnifierActive}
                onClose={() => {
                  setMagnifierActive(false);
                  setCardPositions(prev => ({ ...prev, magnifier: { x: 12, y: 12 } }));
                }}
                title="Lupa"
                initialPos={{ x: 12, y: 12 }}
                cardPositions={cardPositions}
                setCardPositions={setCardPositions}
                stageContainerRef={stageContainerRef}>
                <div className="flex items-center gap-1">
                  <select
                    value={String(magnifierRate)}
                    onChange={e => setMagnifierRate(e.target.value === '3' ? 3 : 2)}
                    className="rounded text-[0.65rem] text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent">
                    <option value={2}>2.0×</option>
                    <option value={3}>3.0×</option>
                  </select>
                  <select
                    value={magnifierArea}
                    onChange={e => setMagnifierArea(e.target.value as 'small' | 'medium' | 'large')}
                    className="rounded text-[0.65rem] text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent">
                    <option value="small">Pequeña</option>
                    <option value="medium">Mediana</option>
                    <option value="large">Grande</option>
                  </select>
                </div>
              </DraggableFloatingCard>

              {/* Floating Draw settings — draggable via DraggableFloatingCard. */}
              <DraggableFloatingCard
                id="draw"
                isOpen={editorMode === 'draw'}
                onClose={() => {
                  setEditorMode('pan');
                  setCardPositions(prev => ({ ...prev, draw: { x: 12, y: 12 } }));
                }}
                title="Dibujar"
                initialPos={{ x: 12, y: 12 }}
                cardPositions={cardPositions}
                setCardPositions={setCardPositions}
                stageContainerRef={stageContainerRef}>
                <div aria-label="Configuración de la herramienta Dibujar">

                  {/* Shape — compact 2-column grid */}
                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Forma</span>
                    <div className="grid grid-cols-2 gap-1">
                      {DRAW_SHAPES.map(shape => (
                        <button
                          key={shape.value}
                          type="button"
                          onClick={() => setDrawShape(shape.value)}
                          aria-pressed={drawShape === shape.value}
                          aria-label={`Forma ${shape.label}`}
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
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Ancho</span>
                    <div className="grid grid-cols-4 gap-1">
                      {DRAW_WIDTHS.map(width => (
                        <button
                          key={width}
                          type="button"
                          onClick={() => setDrawStrokeWidth(Number.parseInt(width, 10))}
                          aria-pressed={drawStrokeWidth === Number.parseInt(width, 10)}
                          aria-label={`Grosor del trazo ${width}`}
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
                    Resaltador: {drawHighlighter ? 'Sí' : 'No'}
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
                          aria-label={`Color del trazo ${swatch.label}`}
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
              </DraggableFloatingCard>

              {/* Floating Text settings — draggable via DraggableFloatingCard. */}
              <DraggableFloatingCard
                id="text"
                isOpen={editorMode === 'text'}
                onClose={() => {
                  setEditorMode('pan');
                  setCardPositions(prev => ({ ...prev, text: { x: 12, y: 12 } }));
                }}
                title="Texto"
                initialPos={{ x: 12, y: 12 }}
                cardPositions={cardPositions}
                setCardPositions={setCardPositions}
                stageContainerRef={stageContainerRef}>
                <div aria-label="Configuración de la herramienta Texto">

                  {/* Direct input — type a label, Add Text (or Enter) drops
                      it at the radiograph center with the chosen size and
                      colour; no canvas click required. */}
                  <div className="space-y-1">
                    <input
                      type="text"
                      value={textCardValue}
                      onChange={event => setTextCardValue(event.target.value)}
                      onKeyDown={event => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          addCenteredText();
                        }
                      }}
                      placeholder="Escriba una etiqueta..."
                      aria-label="Nueva etiqueta de texto"
                      className="w-full rounded border border-white/20 bg-black/60 px-1.5 py-1 text-[0.65rem] text-clinical-ink outline-none focus:ring-1 focus:ring-clinical-accent"
                    />
                    <button
                      type="button"
                      onClick={addCenteredText}
                      className="w-full rounded border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-[0.65rem] font-medium text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                      Agregar Texto
                    </button>
                  </div>

                  {/* Size — compact 4-button row (stage/screen px, WYSIWYG).
                      When a label is selected/editing, buttons update that label live;
                      otherwise they set the default for new labels. */}
                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Tamaño</span>
                    <div className="grid grid-cols-4 gap-1">
                      {[12, 16, 20, 28].map(size => (
                        <button
                          key={size}
                          type="button"
                          onClick={() => {
                            setTextFontSize(size);
                            const activeTextId = editingTextId ?? selectedTextId;
                            if (activeTextId) {
                              onChange({
                                ...annotations,
                                texts: annotations.texts.map(t =>
                                  t.id === activeTextId ? { ...t, fontSize: size } : t,
                                ),
                              });
                            }
                          }}
                          aria-pressed={
                            (editingTextId ?? selectedTextId)
                              ? annotations.texts.find(t => t.id === (editingTextId ?? selectedTextId))?.fontSize === size
                              : textFontSize === size
                          }
                          aria-label={`Tamaño de fuente ${size}`}
                          className={`rounded px-1 py-0.5 text-[0.6rem] font-medium outline-none transition ${
                            (editingTextId ?? selectedTextId)
                              ? annotations.texts.find(t => t.id === (editingTextId ?? selectedTextId))?.fontSize === size
                                ? 'bg-clinical-accent/20 text-clinical-ink'
                                : 'text-clinical-muted hover:text-clinical-ink'
                              : textFontSize === size
                              ? 'bg-clinical-accent/20 text-clinical-ink'
                              : 'text-clinical-muted hover:text-clinical-ink'
                          }`}>
                          {size}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Colour — the shared five-swatch row.
                      When a label is selected/editing, swatches update that label live;
                      otherwise they set the default for new labels. */}
                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Color</span>
                    <div className="flex items-center gap-1">
                      {DRAW_COLORS.map(swatch => (
                        <button
                          key={swatch.value}
                          type="button"
                          onClick={() => {
                            setTextColor(swatch.value);
                            const activeTextId = editingTextId ?? selectedTextId;
                            if (activeTextId) {
                              onChange({
                                ...annotations,
                                texts: annotations.texts.map(t =>
                                  t.id === activeTextId ? { ...t, color: swatch.value } : t,
                                ),
                              });
                            }
                          }}
                          aria-pressed={
                            (editingTextId ?? selectedTextId)
                              ? annotations.texts.find(t => t.id === (editingTextId ?? selectedTextId))?.color === swatch.value
                              : textColor === swatch.value
                          }
                          aria-label={`Color del texto ${swatch.label}`}
                          title={swatch.label}
                          className={`h-3.5 w-3.5 rounded-full border transition ${
                            (editingTextId ?? selectedTextId)
                              ? annotations.texts.find(t => t.id === (editingTextId ?? selectedTextId))?.color === swatch.value
                                ? 'border-white ring-2 ring-clinical-accent'
                                : 'border-white/40 hover:border-white/80'
                              : textColor === swatch.value
                              ? 'border-white ring-2 ring-clinical-accent'
                              : 'border-white/40 hover:border-white/80'
                          }`}
                          style={{ backgroundColor: swatch.value }} />
                      ))}
                    </div>
                  </div>

                  {/* Placed Labels — scrollable list with inline edit & delete */}
                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Etiquetas Colocadas</span>
                    {(annotations.texts ?? []).length === 0 ? (
                      <p className="text-[0.6rem] italic text-clinical-muted">Aún no hay etiquetas</p>
                    ) : (
                      <div className="max-h-48 overflow-y-auto space-y-1.5">
                        {annotations.texts.map(item => {
                          const isSelected = selectedTextId === item.id;
                          const isEditing = editingTextId === item.id;
                          const activeTextId = editingTextId ?? selectedTextId;
                          const isActive = activeTextId === item.id;
                          return (
                            <div
                              key={item.id}
                              ref={el => {
                                if (el) textRowRefs.current.set(item.id, el);
                                else textRowRefs.current.delete(item.id);
                              }}
                              onClick={() => {
                                if (!isEditing) {
                                  setSelectedTextId(item.id);
                                  setTextFontSize(item.fontSize);
                                  setTextColor(item.color);
                                }
                              }}
                              className={`ds-rim rounded border px-1.5 py-1 transition ${
                                isSelected || isActive
                                  ? 'ring-1 ring-sky-400 bg-sky-500/15 border-sky-400/30'
                                  : 'border-white/10 bg-black/40 hover:border-white/20'
                              }`}>
                              {isEditing ? (
                                <div className="space-y-1">
                                  <input
                                    type="text"
                                    value={editingTextDraft}
                                    onChange={event => setEditingTextDraft(event.target.value)}
                                    onKeyDown={event => {
                                      if (event.key === 'Enter') {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        const value = editingTextDraft.trim();
                                        if (value) {
                                          onChange({
                                            ...annotations,
                                            texts: annotations.texts.map(t =>
                                              t.id === item.id ? { ...t, text: value } : t,
                                            ),
                                          });
                                        }
                                        setEditingTextId(null);
                                        setEditingTextDraft('');
                                      } else if (event.key === 'Escape') {
                                        setEditingTextId(null);
                                        setEditingTextDraft('');
                                      }
                                    }}
                                    className="w-full rounded border border-white/20 bg-black/60 px-1.5 py-0.5 text-[0.65rem] text-clinical-ink outline-none focus:ring-1 focus:ring-clinical-accent"
                                    autoFocus
                                  />
                                  <button
                                    type="button"
                                    onMouseDown={event => event.preventDefault()}
                                    onClick={() => {
                                      const value = editingTextDraft.trim();
                                      if (value) {
                                        onChange({
                                          ...annotations,
                                          texts: annotations.texts.map(t =>
                                            t.id === item.id ? { ...t, text: value } : t,
                                          ),
                                        });
                                      }
                                      setEditingTextId(null);
                                      setEditingTextDraft('');
                                    }}
                                    className="w-full rounded border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-0.5 text-[0.6rem] font-medium text-clinical-ink outline-none transition hover:bg-clinical-accent/20">
                                    Guardar
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-between gap-1 min-w-0">
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    <span
                                      style={{ backgroundColor: item.color }}
                                      className="h-2.5 w-2.5 rounded-full shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span className="truncate text-[0.6rem] text-clinical-ink">{item.text}</span>
                                    <span className="text-[0.55rem] text-clinical-muted whitespace-nowrap">{item.fontSize}px</span>
                                  </div>
                                  <div className="flex items-center gap-0.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={event => {
                                        event.stopPropagation();
                                        setEditingTextDraft(item.text);
                                        setEditingTextId(item.id);
                                      }}
                                      aria-label={`Editar etiqueta ${item.text}`}
                                      className="rounded px-1 text-[0.65rem] leading-none text-clinical-muted outline-none transition hover:text-clinical-ink"
                                      title="Editar">
                                      ✎
                                    </button>
                                    <button
                                      type="button"
                                      onClick={event => {
                                        event.stopPropagation();
                                        onChange({
                                          ...annotations,
                                          texts: annotations.texts.filter(t => t.id !== item.id),
                                        });
                                        if (selectedTextId === item.id) setSelectedTextId(null);
                                        if (editingTextId === item.id) {
                                            setEditingTextId(null);
                                            setEditingTextDraft('');
                                          }
                                      }}
                                      aria-label={`Eliminar etiqueta ${item.text}`}
                                      className="rounded px-1 text-[0.65rem] leading-none text-clinical-muted outline-none transition hover:text-red-400"
                                      title="Eliminar">
                                      ×
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </DraggableFloatingCard>

              {/* Floating Length (ruler measurements) — draggable via DraggableFloatingCard. */}
              <DraggableFloatingCard
                id="length"
                isOpen={editorMode === 'ruler' || editorMode === 'calibrate'}
                onClose={() => {
                  setEditorMode('pan');
                  setCardPositions(prev => ({ ...prev, length: { x: 12, y: 12 } }));
                }}
                title="Longitud"
                initialPos={{ x: 12, y: 12 }}
                cardPositions={cardPositions}
                setCardPositions={setCardPositions}
                stageContainerRef={stageContainerRef}>
                <div aria-label="Mediciones de la regla de longitud">

                  {/* Calibration readout + mode-aware tip */}
                  <div className="space-y-0.5 text-[0.6rem] text-clinical-muted">
                    <div className="ds-rim rounded border border-white/10 bg-black/40 px-1.5 py-1 font-mono text-clinical-ink">
                      Tasa: {(annotations.mmPerPixel ?? 0.020).toFixed(6)} mm/px
                    </div>
                    <p>
                      {editorMode === 'calibrate'
                        ? 'Arrastre la longitud de referencia conocida'
                        : 'Arrastre sobre la radiografía para medir'}
                    </p>
                  </div>

                  {/* Ruler line style — applies to NEW measurements only */}
                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Ancho</span>
                    <div className="grid grid-cols-4 gap-1">
                      {DRAW_WIDTHS.map(width => (
                        <button
                          key={width}
                          type="button"
                          onClick={() => setRulerStrokeWidth(Number.parseInt(width, 10))}
                          aria-pressed={rulerStrokeWidth === Number.parseInt(width, 10)}
                          aria-label={`Ancho de la regla ${width}`}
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
                          aria-label={`Color de la regla ${swatch.label}`}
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

                  {/* Highlighter — full-width toggle (matches Draw pill style).
                      When a ruler is selected, flips that ruler live + updates the
                      default for new rulers; otherwise just toggles the default. */}
                  <button
                    type="button"
                    onClick={() => {
                      const activeRuler = annotations.rulerLines.find(l => l.id === selectedRulerId) ?? null;
                      const next = !(activeRuler ? (activeRuler.highlighter ?? false) : rulerHighlighter);
                      setRulerHighlighter(next);
                      if (activeRuler) {
                        onChange({
                          ...annotations,
                          rulerLines: annotations.rulerLines.map(l =>
                            l.id === activeRuler.id ? { ...l, highlighter: next } : l,
                          ),
                        });
                      }
                    }}
                    aria-pressed={
                      (annotations.rulerLines.find(l => l.id === selectedRulerId)?.highlighter ?? rulerHighlighter)
                    }
                    className={`w-full rounded border px-2 py-1 text-[0.6rem] font-medium outline-none transition ${
                      (annotations.rulerLines.find(l => l.id === selectedRulerId)?.highlighter ?? rulerHighlighter)
                        ? 'border-amber-300/60 bg-amber-400/20 text-amber-200'
                        : 'border-white/20 text-clinical-muted hover:text-clinical-ink'
                    }`}>
                    Resaltador: {(annotations.rulerLines.find(l => l.id === selectedRulerId)?.highlighter ?? rulerHighlighter) ? 'Sí' : 'No'}
                  </button>

                  {/* Scrollable measurement log — endpoint index tags map each
                      row to its exact line on the radiograph. */}
                  {(annotations.rulerLines ?? []).length === 0 ? (
                    <p className="text-[0.6rem] italic text-clinical-muted">Aún no hay mediciones</p>
                  ) : (
                    <>
                      <div className="max-h-48 overflow-y-auto space-y-1.5">
                        {(annotations.rulerLines ?? []).map((line, i) => {
                          const isSelected = selectedRulerId === line.id;
                          return (
                            <div
                              key={line.id}
                              ref={el => {
                                if (el) rulerRowRefs.current.set(line.id, el);
                                else rulerRowRefs.current.delete(line.id);
                              }}
                              onClick={() => setSelectedRulerId(line.id)}
                              className={`ds-rim rounded border px-1.5 py-1 transition ${
                                isSelected
                                  ? 'ring-1 ring-sky-400 bg-sky-500/15 border-sky-400/30'
                                  : 'border-white/10 bg-black/40 hover:border-white/20'
                              }`}>
                              <div className="flex items-start justify-between gap-1">
                                <div className="min-w-0 space-y-0.5 text-[0.6rem] text-clinical-ink">
                                  <div className="font-mono">
                                    {`${2 * i}--${2 * i + 1}`}: {(Math.hypot(line.x2 - line.x1, line.y2 - line.y1) * (annotations.mmPerPixel ?? 0.020)).toFixed(2)} mm
                                  </div>
                                  <div className="text-clinical-muted">
                                    {`${2 * i}--${2 * i + 1}`} Longitud Total: {(Math.hypot(line.x2 - line.x1, line.y2 - line.y1) * (annotations.mmPerPixel ?? 0.020)).toFixed(2)} mm
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={event => {
                                    event.stopPropagation();
                                    onChange({
                                      ...annotations,
                                      rulerLines: annotations.rulerLines.filter((_, index) => index !== i),
                                    });
                                    if (selectedRulerId === line.id) setSelectedRulerId(null);
                                  }}
                                  aria-label={`Eliminar medición ${2 * i}--${2 * i + 1}`}
                                  className="rounded px-1 text-[0.65rem] leading-none text-clinical-muted outline-none transition hover:text-red-400 shrink-0">
                                  ×
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={() => onChange({ ...annotations, rulerLines: [] })}
                        className="w-full rounded border border-white/20 px-2 py-1 text-[0.6rem] font-medium text-clinical-muted outline-none transition hover:text-clinical-ink">
                        Borrar Reglas
                      </button>
                    </>
                  )}
                </div>
              </DraggableFloatingCard>
            </div>
          </div>

          {/* Right pane — Function Area */}
          <div className="w-[272px] shrink-0 min-w-[272px] max-w-[272px] min-h-0 h-full overflow-y-auto overflow-x-hidden pr-1 pb-3 space-y-1.5 rounded-xl bg-clinical-surface/50 ds-rim border border-white/10 p-1.5">
            {/* Color Adjust */}
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-clinical-muted">
                Ajuste de Color
              </label>
              <div className="space-y-0.75">
                <label className="flex items-center gap-2 text-xs text-clinical-muted">
                  <div className="w-1 h-1 rounded bg-red-500" />
                  <span className="ml-0.5">Rojo</span>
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
                  <span className="ml-0.5">Verde</span>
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
                  <span className="ml-0.5">Azul</span>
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
                Brillo/Contraste
              </label>
              <label className="block text-xs font-medium text-clinical-muted">
                Contraste: {contrast.toFixed(2)}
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
              <div className="mt-2.5">
                <label className="block text-xs font-medium text-clinical-muted mb-0.5">
                  Ventana del Sensor F34 / F38
                </label>
                <label className="block text-xs text-clinical-muted">
                  F34: {f34}
                  <input
                    type="range"
                    min={0}
                    max={4095}
                    value={f34}
                    onChange={event => setF34(Number(event.target.value))}
                    className="mt-0.5 w-full accent-clinical-accent"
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
                    className="mt-0.5 w-full accent-clinical-accent"
                  />
                </label>
                <button
                  type="button"
                  disabled={!sensorFrame}
                  onClick={() => {
                    if (sensorFrame) {
                      setF34(sensorFrame.autoWindow.f34);
                      setF38(sensorFrame.autoWindow.f38);
                      setGamma(sensorFrame.gamma);
                    } else {
                      setF34(0);
                      setF38(4095);
                      setGamma(1);
                    }
                  }}
                  className="mt-1 text-[0.7rem] text-clinical-muted underline decoration-dotted outline-none hover:text-clinical-ink disabled:opacity-50 disabled:cursor-not-allowed">
                  Restablecer Ventana Automática
                </button>
              </div>
            )}

            <div className="mt-2.5">
              <label className="block text-xs font-medium text-clinical-muted mb-0.5">
                Procesamiento de Imagen
              </label>
              <div className="mt-0.5 grid grid-cols-2 gap-1">
                <button
                  key="clahe"
                  type="button"
                  onClick={() => {
                    setClahe(true);
                    onChange({
                      ...annotations,
                      presets: [...annotations.presets, { name: 'Contraste Inteligente', brightness: 0, contrast: 1, gamma: 1, clahe: true, sharpen: false, invert: false }],
                    });
                  }}
                  className={`rounded-lg border px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent ${clahe ? 'border-clinical-accent bg-clinical-accent/20' : 'border-clinical-accent/40 bg-clinical-accent/10'}`}>
                  Contraste Inteligente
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
                        { name: 'Nitidez Inteligente', brightness: 0, contrast: 1, gamma: 1, clahe: false, sharpen: true, invert: false },
                      ],
                    });
                  }}
                  className={`rounded-lg border px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent ${sharpen ? 'border-clinical-accent bg-clinical-accent/20' : 'border-clinical-accent/40 bg-clinical-accent/10'}`}>
                  Nitidez Inteligente
                </button>
                <button
                  key="invert"
                  type="button"
                  onClick={() => {
                    setInvert(true);
                    onChange({ ...annotations, presets: [...annotations.presets, { name: 'Negativo', brightness: 0, contrast: 1, gamma: 1, clahe: false, sharpen: false, invert: true }] });
                  }}
                  className={`rounded-lg border px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent ${invert ? 'border-clinical-accent bg-clinical-accent/20' : 'border-clinical-accent/40 bg-clinical-accent/10'}`}>
                  Negativo
                </button>
                <button
                  key="colorize"
                  type="button"
                  onClick={() => setColorize(!colorize)}
                  className={`rounded-lg border px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent ${colorize ? 'border-clinical-accent bg-clinical-accent/20' : 'border-clinical-accent/40 bg-clinical-accent/10'}`}>
                  Colorizar
                </button>
                <button
                  key="embossment"
                  type="button"
                  onClick={() => setEmbossment(!embossment)}
                  className={`rounded-lg border px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent ${embossment ? 'border-clinical-accent bg-clinical-accent/20' : 'border-clinical-accent/40 bg-clinical-accent/10'}`}>
                  Relieve
                </button>
                <button
                  key="normalize"
                  type="button"
                  onClick={() => setNormalize(!normalize)}
                  className={`rounded-lg border px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent ${normalize ? 'border-clinical-accent bg-clinical-accent/20' : 'border-clinical-accent/40 bg-clinical-accent/10'}`}>
                  Normalizar
                </button>
                <button
                  key="denoise"
                  type="button"
                  onClick={() => setDenoise(!denoise)}
                  className={`rounded-lg border px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent ${denoise ? 'border-clinical-accent bg-clinical-accent/20' : 'border-clinical-accent/40 bg-clinical-accent/10'}`}>
                  Reducir Ruido
                </button>
                <button
                  key="soft"
                  type="button"
                  onClick={() => setSoft(!soft)}
                  className={`rounded-lg border px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent ${soft ? 'border-clinical-accent bg-clinical-accent/20' : 'border-clinical-accent/40 bg-clinical-accent/10'}`}>
                  Suavizar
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
                    setColorize(false);
                    setEmbossment(false);
                    setNormalize(false);
                    setDenoise(false);
                    setSoft(false);
                    setColorR(0);
                    setColorG(0);
                    setColorB(0);
                    onChange({ ...annotations, presets: [] });
                  }}
                  className="mt-1 w-full text-[0.7rem] text-clinical-muted underline decoration-dotted outline-none hover:text-clinical-ink">
                  Restablecer Filtros
                </button>
              </div>
            </div>

            <div className="mt-2.5">
              <label className="block text-xs font-medium text-clinical-muted mb-0.5">
                Diagnóstico de Simulación
              </label>
              <div className="mt-0.5 grid grid-cols-2 gap-0.75">
                <button
                  key="saprodontia"
                  type="button"
                  onClick={() => selectDiagnosisTool('saprodontia')}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-1.5 py-0.75 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Caries
                </button>
                <button
                  key="rootcanal"
                  type="button"
                  onClick={() => selectDiagnosisTool('root-canal')}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-1.5 py-0.75 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Conducto Radicular
                </button>
                <button
                  key="periodontal"
                  type="button"
                  onClick={() => selectDiagnosisTool('periodontal')}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-1.5 py-0.75 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Periodontal
                </button>
                <button
                  key="crown"
                  type="button"
                  onClick={() => selectDiagnosisTool('crown')}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-1.5 py-0.75 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Corona
                </button>
                <button
                  key="diagnosis"
                  type="button"
                  onClick={() => selectDiagnosisTool('diagnosis')}
                  className="rounded-lg border border-clinical-accent/40 bg-clinical-accent/10 px-1.5 py-0.75 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  Diagnóstico
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
