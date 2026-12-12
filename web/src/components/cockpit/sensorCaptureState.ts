/** Pure state decisions for the clinical sensor capture panel. */

import { resolveLayout, type LayoutDefinition } from '../../lib/ds-viewer/layouts.ts';
import type { ClinicalCaptureMode, TriggerTelemetry } from '../../lib/ds-viewer/sensorAdapter.ts';
import type { ClinicImage } from '../../lib/ds-viewer/types.ts';

export type CapturePanelStatus =
  | 'idle' | 'connecting' | 'calibrating' | 'waiting'
  | 'transferring' | 'saving' | 'ready' | 'saved' | 'error' | 'complete';

export interface StatusPresentation {
  label: string;
  toneClass: string;
  ariaTone: string;
}

export const STATUS_PRESENTATION: Record<CapturePanelStatus, StatusPresentation> = {
  idle: {
    label: 'Inactivo',
    toneClass: 'border-slate-500/40 bg-slate-500/10 text-slate-200',
    ariaTone: 'slate',
  },
  connecting: {
    label: 'Conectando al sensor...',
    toneClass: 'border-sky-400/40 bg-sky-500/10 text-sky-200',
    ariaTone: 'sky',
  },
  calibrating: {
    label: 'Calibrando l?nea base...',
    toneClass: 'border-indigo-400/40 bg-indigo-500/10 text-indigo-200',
    ariaTone: 'indigo',
  },
  waiting: {
    label: 'Esperando disparo de rayos X...',
    toneClass: 'border-emerald-500/60 bg-emerald-950 text-emerald-100',
    ariaTone: 'green',
  },
  transferring: {
    label: 'Transfiriendo imagen...',
    toneClass: 'border-amber-300 bg-amber-400 text-slate-950',
    ariaTone: 'amber',
  },
  saving: {
    label: 'Guardando imagen...',
    toneClass: 'border-amber-300 bg-amber-400 text-slate-950',
    ariaTone: 'amber',
  },
  ready: {
    label: 'Radiograf?a lista',
    toneClass: 'border-cyan-400/40 bg-cyan-500/10 text-cyan-200',
    ariaTone: 'cyan',
  },
  saved: {
    label: 'Guardado',
    toneClass: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200',
    ariaTone: 'emerald',
  },
  complete: {
    label: 'Serie completa',
    toneClass: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200',
    ariaTone: 'emerald',
  },
  error: {
    label: 'Error',
    toneClass: 'border-rose-400/40 bg-rose-500/10 text-rose-200',
    ariaTone: 'rose',
  },
};

const STATUS_PROMPTS: Record<CapturePanelStatus, string> = {
  idle: 'A?n no hay conexi?n con el sensor.',
  connecting: 'Conectando al sensor...',
  calibrating: 'Midiendo la l?nea base oscura. Mantenga el sensor sin exponer.',
  waiting: 'Esperando disparo de rayos X...',
  transferring: 'Transfiriendo imagen...',
  saving: 'Guardando imagen...',
  ready: 'Radiograf?a lista',
  saved: 'Guardado en el estudio',
  complete: 'Serie completa ? todas las ranuras est?n ocupadas.',
  error: 'Error de captura',
};

/** Direct readout has an operator instruction; the armed wait does not. */
export function capturePrompt(status: CapturePanelStatus, mode: ClinicalCaptureMode): string {
  if (status === 'transferring' && mode === 'immediate') {
    return 'Lectura directa del sensor ? transfiriendo imagen...';
  }
  return STATUS_PROMPTS[status];
}

export interface CaptureStartGate {
  busy: boolean;
  armPending: boolean;
  rezeroing: boolean;
  switching: boolean;
}

/** A direct capture may pre-empt an arm, but never itself or a re-zero. */
export function canStartCaptureNow(gate: CaptureStartGate): boolean {
  return !gate.switching && !gate.rezeroing && (!gate.busy || gate.armPending);
}

/** Cancel bumps the operation generation so a paused handoff cannot resume. */
export function shouldResumeCapture(startGeneration: number, currentGeneration: number): boolean {
  return startGeneration === currentGeneration;
}

export interface CaptureSlotInput {
  sAlignment: number | null | undefined;
  description: string | null | undefined;
  images: readonly Pick<ClinicImage, 'studyId' | 'iArrayPos' | 'isDeleted'>[];
  studyId: string;
  selectedSlot: number | null;
}

export interface CaptureSlotState {
  layout: LayoutDefinition;
  occupiedSlots: ReadonlySet<number>;
  selectedSlot: number;
  firstOpenSlot: number | null;
}

function candidateSlots(
  layout: LayoutDefinition,
  occupiedSlots: ReadonlySet<number>,
): number[] {
  if (layout.kind !== 'responsive' && layout.slots > 0) {
    return Array.from({ length: layout.slots }, (_, slot) => slot);
  }
  // Responsive/unknown layouts have no declared geometry: keep the used slots
  // and offer exactly one new trailing slot.
  const candidates = new Set(occupiedSlots);
  candidates.add((occupiedSlots.size ? Math.max(...occupiedSlots) : -1) + 1);
  return [...candidates].sort((a, b) => a - b);
}

function occupiedSlotsFor(input: CaptureSlotInput): Set<number> {
  const occupied = new Set<number>();
  for (const image of input.images) {
    if (image.studyId !== input.studyId) continue;
    const slot = image.iArrayPos;
    // Soft-deleted rows still own their slot, so only an unassigned position
    // frees a slot for reuse.
    if (slot == null || !Number.isInteger(slot) || slot < 0) continue;
    occupied.add(slot);
  }
  return occupied;
}

export function resolveCaptureSlot(input: CaptureSlotInput): CaptureSlotState {
  const layout = resolveLayout(input.sAlignment);
  const occupiedSlots = occupiedSlotsFor(input);
  const candidates = candidateSlots(layout, occupiedSlots);
  const firstOpenSlot = candidates.find(slot => !occupiedSlots.has(slot)) ?? null;
  const selectedSlot =
    input.selectedSlot != null && candidates.includes(input.selectedSlot)
      ? input.selectedSlot
      : (firstOpenSlot ?? 0);

  return { layout, occupiedSlots, selectedSlot, firstOpenSlot };
}

export function nextCaptureSlot(input: {
  occupiedSlots: ReadonlySet<number>;
  currentSlot: number;
  layout: LayoutDefinition;
}): number | null {
  const openSlots = candidateSlots(input.layout, input.occupiedSlots).filter(
    slot => !input.occupiedSlots.has(slot),
  );
  if (openSlots.length === 0) return null;
  return openSlots.find(slot => slot > input.currentSlot) ?? openSlots[0] ?? null;
}

export function mergeTelemetry(
  previous: { peakSignal: number; bad: number; baseline: number | null },
  next: TriggerTelemetry,
): { peakSignal: number; bad: number; baseline: number | null } {
  return {
    // The controller owns the running peak for the arm session, so respect a
    // published value (it resets on re-arm) and fall back for older callers.
    peakSignal: next.peakSignal ?? Math.max(previous.peakSignal, next.signal),
    bad: next.bad,
    baseline: next.baseline ?? previous.baseline,
  };
}

export interface CaptureFailureState {
  status: 'idle' | 'error';
  message: string;
}

export interface SaveGate {
  hasStudy: boolean;
  hasResult: boolean;
  busy: boolean;
  saving: boolean;
}

export interface AutoSaveGate extends SaveGate {
  enabled: boolean;
  status: CapturePanelStatus;
  alreadySaved: boolean;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Intentional cancellation is not a device failure and must not surface as one. */
export function captureFailureState(
  signal: { readonly aborted: boolean },
  error: unknown,
): CaptureFailureState {
  if (signal.aborted) return { status: 'idle', message: 'Captura cancelada.' };
  return { status: 'error', message: errorMessage(error) };
}

/** A second save would reuse the same legacy id/slot before Dexie is updated. */
export function canStartSave({ hasStudy, hasResult, busy, saving }: SaveGate): boolean {
  return hasStudy && hasResult && !busy && !saving;
}

/** Auto-save must not fire for a disabled toggle, a non-ready result or a result already saved. */
export function canAutoSave(input: AutoSaveGate): boolean {
  return (
    input.enabled &&
    canStartSave(input) &&
    input.status === 'ready' &&
    !input.alreadySaved
  );
}

export const EMPTY_SLOT_ALERT = 'Seleccione una ranura vac?a';

export function resolveSensorOpenSlot(input: CaptureSlotInput): { open: boolean; slot: number | null; alert: string | null } {
  const state = resolveCaptureSlot(input);
  const selectedOccupied = state.occupiedSlots.has(state.selectedSlot);
  if (selectedOccupied) {
    if (state.firstOpenSlot == null) return { open: false, slot: null, alert: EMPTY_SLOT_ALERT };
    // occupied selected, but there is an open slot: do NOT auto-steal unless nothing selected was meaningful; caller decides.
    return { open: false, slot: null, alert: EMPTY_SLOT_ALERT };
  }
  return { open: true, slot: state.selectedSlot, alert: null };
}

export function pickInitialSensorSlot(input: CaptureSlotInput): { slot: number | null; alert: string | null } {
  const state = resolveCaptureSlot(input);
  if (input.selectedSlot == null) {
    if (state.firstOpenSlot == null) return { slot: null, alert: EMPTY_SLOT_ALERT };
    return { slot: state.firstOpenSlot, alert: null };
  }
  if (state.occupiedSlots.has(input.selectedSlot)) {
    return { slot: null, alert: EMPTY_SLOT_ALERT };
  }
  return { slot: state.selectedSlot, alert: null };
}
