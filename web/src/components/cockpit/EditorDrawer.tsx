'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import XrayCanvas from '../editor/XrayCanvas.tsx';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { saveImageAnnotations } from '../../lib/ds-viewer/localFixtures.ts';
import { queueAnnotationSave } from '../../lib/ds-viewer/syncAnnotations.ts';
import { applyClinicalPreset, CLINICAL_PRESETS } from '../../lib/ds-viewer/clinicalPresets.ts';
import { compareImageSlots } from '../../lib/ds-viewer/layouts.ts';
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
    // Don't start drag if clicking the close button or other interactive elements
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
        aria-label={`Close ${title} settings`}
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
  // Relocation view flips — mirrored through XrayCanvas's paint pass and every
  // annotation / pointer mapping, and recorded in undo history.
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [editorMode, setEditorMode] = useState<'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis' | 'text'>('pan');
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

  // Keep the active thumbnail visible as the Photo List selection moves.
  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeImageId]);

  // The active pane owns the active radiograph: clicking a pane (or dropping
  // an image onto it) promotes that slot's image into the editor; Photo List
  // clicks go the other way through switchImage's slot assignment.
  useEffect(() => {
    const paneId = partitionSlots[activePaneIndex];
    if (!paneId || paneId === activeImageId) return;
    const found = studyImages.find(img => img.imageId === paneId);
    if (found) switchImage(found);
  }, [partitionSlots, activePaneIndex, activeImageId]);

  // Keyboard shortcuts — Ctrl+Z undo, Ctrl+Y / Ctrl+Shift+Z redo (ignored while typing).
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'z' && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if ((event.ctrlKey || event.metaKey) && (event.key === 'y' || (event.key === 'z' && event.shiftKey))) {
        event.preventDefault();
        redo();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Persist annotations + view state to local DB / queue for sync.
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

  /** Undo/Redo walk the per-image history stacks. */
  function undo() {
    const entry = history[activeImageId];
    if (!entry || entry.past.length === 0) return;
    const previous = entry.past[entry.past.length - 1];
    setHistory(state => ({
      ...state,
      [activeImageId]: {
        past: entry.past.slice(0, -1),
        future: [previous, ...entry.future].slice(-100),
      },
    }));
    setAnnotations(previous.annotations);
    setTurns(previous.turns);
    setFlipH(previous.flipH);
    setFlipV(previous.flipV);
  }
  function redo() {
    const entry = history[activeImageId];
    if (!entry || entry.future.length === 0) return;
    const next = entry.future[0];
    setHistory(state => ({
      ...state,
      [activeImageId]: {
        past: [...entry.past, next].slice(-100),
        future: entry.future.slice(1),
      },
    }));
    setAnnotations(next.annotations);
    setTurns(next.turns);
    setFlipH(next.flipH);
    setFlipV(next.flipV);
  }

  /** Unified annotation change handler — writes to local state, pushes
   *  history, then persists asynchronously. */
  function onChange(next: ImageAnnotations) {
    pushHistory();
    persist(next);
  }

  /** Promote a Photo List thumbnail into the active pane. */
  function switchImage(img: ClinicImage) {
    const pane = activePaneIndex;
    const nextSlots = partitionSlots.map((id, i) => i === pane ? img.imageId : id);
    setPartitionSlots(nextSlots);
    setActiveImageId(img.imageId);
    setActivePaneIndex(pane);
    setFlipH(false);
    setFlipV(false);
  }

  /** Add a centered text label via XrayCanvas's one-shot request. */
  function addCenteredText() {
    const value = textCardValue.trim();
    if (!value) {
      setMessage('Type a label first.');
      return;
    }
    setCenterTextRequest({
      text: value,
      color: textColor,
      fontSize: textFontSize,
      nonce: crypto.randomUUID(),
    });
    setTextCardValue('');
    setMessage('Text label added.');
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
    setMessage(`Partition view ${view}.`);
  }

  /** Select exactly one pointer tool — re-clicking the active drawing tool
   *  deselects back to pan, and any non-pan tool drops the loupe so at most
   *  one floating tool card is ever shown. */
  const selectTool = (next: 'pan' | 'ruler' | 'draw' | 'calibrate' | 'diagnosis' | 'text') => {
    const deselecting = next !== 'pan' && editorMode === next;
    setEditorMode(deselecting ? 'pan' : next);
    if (next !== 'diagnosis') setActiveDiagnosisTool(null);
    if (next !== 'pan') setMagnifierActive(false);
  }

  /** Loupe toggle — re-click turns it off (back to pan); turning it on forces
   *  pan mode and clears diagnosis placement so one tool owns the pointer. */
  const toggleMagnifier = () => {
    const turningOn = !magnifierActive;
    setMagnifierActive(turningOn);
    setEditorMode('pan');
    if (turningOn) setActiveDiagnosisTool(null);
  }

  /** Simulation Diagnosis placement — always drops the loupe (exclusivity). */
  const selectDiagnosisTool = (
    tool: 'saprodontia' | 'root-canal' | 'periodontal' | 'crown' | 'diagnosis'
  ) => {
    setEditorMode('diagnosis');
    setActiveDiagnosisTool(tool);
    setMagnifierActive(false);
  }

  /** Relocation menu — Mirror / Flip toggle the view flips and Rotate turns
   *  the image; every action snapshots the view first so Undo walks it back. */
  function runRelocation(action: 'mirror' | 'flip' | 'rotate-left' | 'rotate-right') {
    pushHistory();
    switch (action) {
      case 'mirror':
        setFlipH(value => !value);
        setMessage('Mirrored horizontally.');
        break;
      case 'flip':
        setFlipV(value => !value);
        setMessage('Flipped vertically.');
        break;
      case 'rotate-left':
        setTurns(t => (t + 3) % 4);
        setMessage('Rotated left 90°.');
        break;
      case 'rotate-right':
        setTurns(t => (t + 1) % 4);
        setMessage('Rotated right 90°.');
        break;
    }
  }

  /** CSS grid shape for the current partition view (1 cell / 2 / 4). */
  const paneGridClass =
    partitionView === '1x1'
      ? 'grid-cols-1'
      : partitionView === '2x1'
        ? 'grid-cols-2 grid-rows-1'
        : 'grid-cols-2 grid-rows-2';

  /** Photo List images — sorted by cockpit mount order (IArrayPos, then date, then ID). */
  const sortedImages = [...studyImages]
    .map(img => ({
      IArrayPos: img.iArrayPos ?? null,
      ImageDate: img.tLocationRaw ?? null,
      ImageID: img.legacyImageId ?? 0,
      image: img,
    }))
    .sort(compareImageSlots)
    .map(({ image }) => image);

  /** Currently active radiograph — derived from activeImageId. */
  const activeImage = studyImages.find(img => img.imageId === activeImageId) ?? image;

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
                  aria-label={`Slot ${slotIndex + 1}`}
                  aria-pressed={isActive}
                  className={`flex flex-col items-center gap-1 rounded-lg px-1 py-1 outline-none transition ${
                    isActive
                      ? 'bg-clinical-accent/20 border border-clinical-accent/50'
                      : 'border-transparent hover:bg-white/5'
                  }`}>
                  <img
                    src={img.publicUrl || '/placeholder.png'}
                    alt={`Radiograph ${slotIndex + 1}`}
                    className="aspect-square w-full rounded-lg bg-black object-contain"
                    draggable={false}
                  />
                  <span className="text-[0.55rem] font-medium text-clinical-ink">{slotIndex + 1}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Center pane — Viewport */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-black">
          {/* Top toolbar */}
          <div className="flex flex-nowrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-4 py-3 h-9 shrink-0">
            {/* Group A — Reload / Undo / Redo */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => { setMessage('Reloaded.'); setFlipH(false); setFlipV(false); }}
                aria-label="Reload image"
                className="ds-rim rounded-lg p-2 text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
                title="Reload">
                  ↻
              </button>
              <button
                type="button"
                onClick={undo}
                disabled={(history[activeImageId]?.past.length ?? 0) === 0}
                aria-label="Undo"
                className="ds-rim rounded-lg p-2 text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50"
                title="Undo (Ctrl+Z)">
                  ↶
              </button>
              <button
                type="button"
                onClick={redo}
                disabled={(history[activeImageId]?.future.length ?? 0) === 0}
                aria-label="Redo"
                className="ds-rim rounded-lg p-2 text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-50"
                title="Redo (Ctrl+Y / Ctrl+Shift+Z)">
                  ↷
              </button>
            </div>

            {/* Group B — Partition / Relocation dropdowns */}
            <div className="flex items-center gap-1">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setPartitionOpen(!partitionOpen)}
                  aria-haspopup="listbox"
                  aria-expanded={partitionOpen}
                  aria-label="Partition"
                  className="ds-rim flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent">
                    <DropdownIcon name={`partition-${partitionView}`} />
                    <span className="font-medium">{partitionView === '1x1' ? '1×1' : partitionView === '2x1' ? '2×1' : '2×2'}</span>
                    ▾
                  </button>
                  {partitionOpen && (
                    <div
                      ref={partitionDropdownRef}
                      className="absolute top-full left-0 mt-1 z-50 ds-glass ds-rim rounded-lg border border-white/20 bg-black/60 p-1 min-w-[120px] shadow-xl">
                      {(['1x1', '2x1', '2x2'] as const).map(view => (
                        <button
                          key={view}
                          type="button"
                          onClick={() => { choosePartition(view); setPartitionOpen(false); }}
                          className="w-full flex items-center gap-2 px-2 py-1.5 text-xs text-clinical-ink outline-none hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                            <DropdownIcon name={`partition-${view}`} />
                            <span>{view === '1x1' ? '1×1 Single' : view === '2x1' ? '2×1 Side-by-side' : '2×2 Quad'}</span>
                          </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setRelocationOpen(!relocationOpen)}
                    aria-haspopup="listbox"
                    aria-expanded={relocationOpen}
                    aria-label="Relocation"
                    className="ds-rim flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent">
                      <DropdownIcon name="relocation" />
                      <span className="font-medium">Relocation</span>
                      ▾
                    </button>
                    {relocationOpen && (
                      <div
                        ref={relocationDropdownRef}
                        className="absolute top-full left-0 mt-1 z-50 ds-glass ds-rim rounded-lg border border-white/20 bg-black/60 p-1 min-w-[120px] shadow-xl">
                        {(['mirror', 'flip', 'rotate-left', 'rotate-right'] as const).map(action => (
                          <button
                            key={action}
                            type="button"
                            onClick={() => { runRelocation(action); setRelocationOpen(false); }}
                            className="w-full flex items-center gap-2 px-2 py-1.5 text-xs text-clinical-ink outline-none hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                              <DropdownIcon name={action} />
                              <span className="font-medium">{action.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ')}</span>
                            </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Group C — Magnifier */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={toggleMagnifier}
                  aria-label={magnifierActive ? 'Disable magnifier' : 'Enable magnifier'}
                  aria-pressed={magnifierActive}
                  className="ds-rim flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent">
                    <span>🔍</span>
                    <span className="font-medium">Magnifier</span>
                  </button>
                <div className="relative" style={{ display: magnifierActive ? 'flex' : 'none' }}>
                  <select
                    value={String(magnifierRate)}
                    onChange={e => setMagnifierRate(e.target.value === '3' ? 3 : 2)}
                    className="rounded text-[0.65rem] text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent"
                    aria-label="Magnifier rate">
                    <option value="2">2.0×</option>
                    <option value="3">3.0×</option>
                  </select>
                  <select
                    value={magnifierArea}
                    onChange={e => setMagnifierArea(e.target.value as 'small' | 'medium' | 'large')}
                    className="rounded text-[0.65rem] text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent"
                    aria-label="Magnifier area">
                    <option value="small">Small</option>
                    <option value="medium">Medium</option>
                    <option value="large">Large</option>
                  </select>
                </div>
              </div>

              {/* Group D — Zoom */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoom(v => Math.max(0.5, Math.round(v * 75) / 100))}
                  aria-label="Zoom out"
                  className="ds-rim rounded-lg p-2 text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  −
                </button>
                <select
                  value={String(Math.round(zoom * 100))}
                  onChange={e => setZoom(Number(e.target.value) / 100)}
                  className="ds-rim rounded-lg px-2 py-1 text-xs text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent"
                  aria-label="Zoom preset">
                  {ZOOM_PRESETS.map(p => (
                    <option key={p} value={String(p)}>{p}%</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setZoom(v => Math.min(2, Math.round(v * 125) / 100))}
                  aria-label="Zoom in"
                  className="ds-rim rounded-lg p-2 text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent">
                  +
                </button>
              </div>

              {/* Group E — Pointer tools (Pan | Loupe | Draw | Text | Ruler | Calibrate | Clear) */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => selectTool('pan')}
                  aria-pressed={editorMode === 'pan'}
                  aria-label="Pan mode"
                  className="ds-rim flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
                  title="Pan (P)">
                    <span>✋</span>
                    <span className="font-medium">Pan</span>
                </button>
                <button
                  type="button"
                  onClick={toggleMagnifier}
                  aria-pressed={magnifierActive}
                  aria-label="Magnifier loupe"
                  className="ds-rim flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
                  title="Magnifier (M)">
                    <span>🔍</span>
                    <span className="font-medium">Loupe</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('draw')}
                  aria-pressed={editorMode === 'draw'}
                  aria-label="Draw mode"
                  className="ds-rim flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
                  title="Draw (D)">
                    <span>✏️</span>
                    <span className="font-medium">Draw</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('text')}
                  aria-pressed={editorMode === 'text'}
                  aria-label="Text mode"
                  className="ds-rim flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
                  title="Text (T)">
                    <span>📝</span>
                    <span className="font-medium">Text</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('ruler')}
                  aria-pressed={editorMode === 'ruler'}
                  aria-label="Ruler mode"
                  className="ds-rim flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
                  title="Ruler (R)">
                    <span>📏</span>
                    <span className="font-medium">Ruler</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectTool('calibrate')}
                  aria-pressed={editorMode === 'calibrate'}
                  aria-label="Calibrate mode"
                  className="ds-rim flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
                  title="Calibrate (C)">
                    <span>📐</span>
                    <span className="font-medium">Calibrate</span>
                </button>
                <button
                  type="button"
                  onClick={() => { onChange({ ...annotations, rulerLines: [], drawings: [], diagnosisMarkers: [], texts: [], mmPerPixel: null }); setMessage('Annotations cleared.'); }}
                  aria-label="Clear all annotations"
                  className="ds-rim rounded-lg px-2 py-1.5 text-xs text-clinical-muted outline-none hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
                  title="Clear all">
                    <span>🗑️</span>
                    <span className="font-medium">Clear</span>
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
                anchors the floating Draw settings pill to this stage. The pane
                grid splits it for Partition: only the active pane runs the live
                XrayCanvas; inactive panes are static radiograph previews. */}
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
                            setMessage(`Partition view ${view}.`);
                          }}
                          sensorFrame={undefined}
                        />
                      ) : paneImage ? (
                        <img
                          src={paneImage.publicUrl || ''}
                          alt={`Pane ${paneIndex + 1} radiograph`}
                          draggable={false}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center rounded-lg border border-dashed border-white/15 text-[0.65rem] text-clinical-muted">
                          Drop radiograph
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
                title="Magnifier"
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
                    <option value="3">3.0×</option>
                  </select>
                  <select
                    value={magnifierArea}
                    onChange={e => setMagnifierArea(e.target.value as 'small' | 'medium' | 'large')}
                    className="rounded text-[0.65rem] text-clinical-ink outline-none border border-white/20 bg-black/60 focus:ring-1 focus:ring-clinical-accent">
                    <option value="small">Small</option>
                    <option value="medium">Medium</option>
                    <option value="large">Large</option>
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
                title="Draw"
                initialPos={{ x: 12, y: 12 }}
                cardPositions={cardPositions}
                setCardPositions={setCardPositions}
                stageContainerRef={stageContainerRef}>
                <div aria-label="Draw tool settings">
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
              </DraggableFloatingCard>

              {/* Floating Text settings — draggable via DraggableFloatingCard. */}
              <DraggableFloatingCard
                id="text"
                isOpen={editorMode === 'text'}
                onClose={() => {
                  setEditorMode('pan');
                  setCardPositions(prev => ({ ...prev, text: { x: 12, y: 12 } }));
                }}
                title="Text"
                initialPos={{ x: 12, y: 12 }}
                cardPositions={cardPositions}
                setCardPositions={setCardPositions}
                stageContainerRef={stageContainerRef}>
                <div aria-label="Text tool settings">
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
                      placeholder="Type label..."
                      aria-label="New text label"
                      className="w-full rounded border border-white/20 bg-black/60 px-1.5 py-1 text-[0.65rem] text-clinical-ink outline-none focus:ring-1 focus:ring-clinical-accent"
                    />
                    <button
                      type="button"
                      onClick={addCenteredText}
                      className="w-full rounded border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-[0.65rem] font-medium text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent">
                      Add Text
                    </button>
                  </div>

                  {/* Size — compact 4-button row (stage/screen px, WYSIWYG).
                      When a label is selected/editing, buttons update that label live;
                      otherwise they set the default for new labels. */}
                  <div className="space-y-1">
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Size</span>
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
                          aria-label={`Font size ${size}`}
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
                          aria-label={`Text color ${swatch.label}`}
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
                    <span className="text-[0.6rem] font-medium text-clinical-muted">Placed Labels</span>
                    {(annotations.texts ?? []).length === 0 ? (
                      <p className="text-[0.6rem] italic text-clinical-muted">No labels yet</p>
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
                                    Save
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
                                      aria-label={`Edit label ${item.text}`}
                                      className="rounded px-1 text-[0.65rem] leading-none text-clinical-muted outline-none transition hover:text-clinical-ink"
                                      title="Edit">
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
                                    aria-label={`Delete label ${item.text}`}
                                    className="rounded px-1 text-[0.65rem] leading-none text-clinical-muted outline-none transition hover:text-red-400"
                                    title="Delete">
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
                title="Length"
                initialPos={{ x: 12, y: 12 }}
                cardPositions={cardPositions}
                setCardPositions={setCardPositions}
                stageContainerRef={stageContainerRef}>
                <div aria-label="Length ruler measurements">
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
                    Highlighter: {(annotations.rulerLines.find(l => l.id === selectedRulerId)?.highlighter ?? rulerHighlighter) ? 'On' : 'Off'}
                  </button>

                  {/* Scrollable measurement log — endpoint index tags map each
                      row to its exact line on the radiograph. */}
                  {(annotations.rulerLines ?? []).length === 0 ? (
                    <p className="text-[0.6rem] italic text-clinical-muted">No measurements yet</p>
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
                                    {`${2 * i}--${2 * i + 1}`} Total Length: {(Math.hypot(line.x2 - line.x1, line.y2 - line.y1) * (annotations.mmPerPixel ?? 0.020)).toFixed(2)} mm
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
                                  aria-label={`Delete measurement ${2 * i}--${2 * i + 1}`}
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
                        Clear Rulers
                      </button>
                    </>
                  )}
                </div>
              </DraggableFloatingCard>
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

            {f34 !== undefined && f38 !== undefined ? (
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
            ) : null}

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
  );
}