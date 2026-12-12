import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLayout } from '../../lib/ds-viewer/layouts.ts';
import type { TriggerTelemetry } from '../../lib/ds-viewer/sensorAdapter.ts';
import type { ClinicImage } from '../../lib/ds-viewer/types.ts';
import {
  canAutoSave,
  canStartCaptureNow,
  canStartSave,
  captureFailureState,
  capturePrompt,
  mergeTelemetry,
  nextCaptureSlot,
  resolveCaptureSlot,
  shouldResumeCapture,
  STATUS_PRESENTATION,
  EMPTY_SLOT_ALERT,
  pickInitialSensorSlot,
} from './sensorCaptureState.ts';

test('an aborted capture stays cancelled instead of becoming an error', () => {
  assert.deepEqual(
    captureFailureState({ aborted: true }, new Error('The operation was aborted')),
    { status: 'idle', message: 'Captura cancelada.' },
  );
});

test('a real capture failure still surfaces its error', () => {
  assert.deepEqual(
    captureFailureState({ aborted: false }, new Error('device lost')),
    { status: 'error', message: 'device lost' },
  );
});

test('capturePrompt uses the direct-readout instruction during immediate capture', () => {
  assert.equal(
    capturePrompt('transferring', 'immediate'),
    'Lectura directa del sensor — transfiriendo imagen...',
  );
  assert.equal(
    capturePrompt('waiting', 'auto-trigger'),
    'Esperando disparo de rayos X...',
  );
  assert.equal(capturePrompt('transferring', 'auto-trigger'), 'Transfiriendo imagen...');
});

test('capture start gate blocks re-entry during an arm handoff', () => {
  assert.equal(
    canStartCaptureNow({ busy: true, armPending: true, rezeroing: false, switching: false }),
    true,
  );
  assert.equal(
    canStartCaptureNow({ busy: true, armPending: true, rezeroing: false, switching: true }),
    false,
  );
  assert.equal(
    canStartCaptureNow({ busy: true, armPending: false, rezeroing: false, switching: false }),
    false,
  );
  assert.equal(
    canStartCaptureNow({ busy: false, armPending: false, rezeroing: true, switching: false }),
    false,
  );
});

test('cancel invalidates an arm handoff before the readout starts', () => {
  assert.equal(shouldResumeCapture(3, 3), true);
  assert.equal(shouldResumeCapture(3, 4), false);
});

test('save cannot start while a previous save is still in progress', () => {
  assert.equal(
    canStartSave({ hasStudy: true, hasResult: true, busy: false, saving: true }),
    false,
  );
});

test('save starts only with a study, a result and no active capture', () => {
  assert.equal(canStartSave({ hasStudy: true, hasResult: true, busy: false, saving: false }), true);
  assert.equal(canStartSave({ hasStudy: false, hasResult: true, busy: false, saving: false }), false);
  assert.equal(canStartSave({ hasStudy: true, hasResult: false, busy: false, saving: false }), false);
  assert.equal(canStartSave({ hasStudy: true, hasResult: true, busy: true, saving: false }), false);
});

test('auto-save requires an enabled toggle, ready status, idle capture and an unsaved result', () => {
  const readyGate = {
    enabled: true,
    hasStudy: true,
    hasResult: true,
    busy: false,
    saving: false,
    status: 'ready' as const,
    alreadySaved: false,
  };

  assert.equal(canAutoSave({ ...readyGate, enabled: false }), false);
  assert.equal(canAutoSave({ ...readyGate, status: 'idle' as const }), false);
  assert.equal(canAutoSave({ ...readyGate, busy: true }), false);
  assert.equal(canAutoSave({ ...readyGate, saving: true }), false);
  assert.equal(canAutoSave({ ...readyGate, alreadySaved: true }), false);
  assert.equal(canAutoSave(readyGate), true);
});

test('status presentation maps waiting to dark green and transferring/saving to yellow', () => {
  assert.equal(STATUS_PRESENTATION.waiting.label, 'Esperando disparo de rayos X...');
  assert.match(STATUS_PRESENTATION.waiting.toneClass, /bg-emerald-950/);
  assert.match(STATUS_PRESENTATION.waiting.toneClass, /border-emerald-500/);
  assert.equal(STATUS_PRESENTATION.waiting.ariaTone, 'green');
  assert.equal(STATUS_PRESENTATION.transferring.label, 'Transfiriendo imagen...');
  assert.match(STATUS_PRESENTATION.transferring.toneClass, /bg-amber-400/);
  assert.equal(STATUS_PRESENTATION.saving.label, 'Guardando imagen...');
  assert.match(STATUS_PRESENTATION.saving.toneClass, /bg-amber-400/);
  assert.match(STATUS_PRESENTATION.saved.toneClass, /emerald/);
  assert.equal(STATUS_PRESENTATION.complete.label, 'Serie completa');
});

test('resolveCaptureSlot reports occupied slots and first open slot for a 4x5 layout', () => {
  const images: readonly Pick<ClinicImage, 'studyId' | 'iArrayPos' | 'isDeleted'>[] = [
    { studyId: 'study-1', iArrayPos: 0, isDeleted: false },
    { studyId: 'study-1', iArrayPos: 2, isDeleted: false },
    { studyId: 'study-1', iArrayPos: 5, isDeleted: true },
    { studyId: 'study-1', iArrayPos: null, isDeleted: false },
    { studyId: 'other-study', iArrayPos: 1, isDeleted: false },
  ];
  const state = resolveCaptureSlot({
    sAlignment: 20,
    description: 'four by five',
    images,
    studyId: 'study-1',
    selectedSlot: null,
  });

  assert.equal(state.layout.code, 20);
  assert.equal(state.layout.slots, 20);
  assert.deepEqual([...state.occupiedSlots].sort((a, b) => a - b), [0, 2, 5]);
  assert.equal(state.firstOpenSlot, 1);
  assert.equal(state.selectedSlot, 1);

  assert.equal(
    resolveCaptureSlot({
      sAlignment: 20,
      description: null,
      images,
      studyId: 'study-1',
      selectedSlot: 19,
    }).selectedSlot,
    19,
  );
  assert.equal(
    resolveCaptureSlot({
      sAlignment: 20,
      description: null,
      images,
      studyId: 'study-1',
      selectedSlot: 99,
    }).selectedSlot,
    1,
  );
});

test('nextCaptureSlot advances forward and wraps only when no later slot is open', () => {
  const layout = resolveLayout(6);
  assert.equal(layout.slots, 4);
  const occupiedSlots = new Set([0, 2]);

  assert.equal(nextCaptureSlot({ occupiedSlots, currentSlot: 0, layout }), 1);
  assert.equal(nextCaptureSlot({ occupiedSlots, currentSlot: 1, layout }), 3);
  assert.equal(nextCaptureSlot({ occupiedSlots, currentSlot: 3, layout }), 1);
  assert.equal(
    nextCaptureSlot({
      occupiedSlots: new Set([0, 1, 2, 3]),
      currentSlot: 0,
      layout,
    }),
    null,
  );
});

test('mergeTelemetry tracks peak signal and latest bad count', () => {
  const previous = { peakSignal: 120, bad: 4, baseline: 90 };
  const next: TriggerTelemetry = {
    phase: 'armed',
    baseline: 92,
    signal: 135,
    bad: 2,
    margin: 12,
    triggered: false,
    cycle: 3,
  };

  assert.deepEqual(mergeTelemetry(previous, next), { peakSignal: 135, bad: 2, baseline: 92 });
  assert.deepEqual(
    mergeTelemetry({ peakSignal: 135, bad: 2, baseline: 92 }, {
      ...next,
      signal: 100,
      bad: 7,
      baseline: null,
    }),
    { peakSignal: 135, bad: 7, baseline: 92 },
  );
  assert.deepEqual(previous, { peakSignal: 120, bad: 4, baseline: 90 }, 'previous state is not mutated');
});

test('mergeTelemetry prefers the controller running peak when provided', () => {
  const previous = { peakSignal: 120, bad: 4, baseline: 90 };
  const next: TriggerTelemetry = {
    phase: 'armed',
    baseline: 92,
    signal: 70,
    peakSignal: 135,
    bad: 2,
    margin: 10,
    triggered: false,
    cycle: 4,
  };

  assert.deepEqual(mergeTelemetry(previous, next), { peakSignal: 135, bad: 2, baseline: 92 });
});


test('pickInitialSensorSlot requires an empty selected slot and shows Spanish alert when occupied', () => {
  const images: readonly Pick<ClinicImage, 'studyId' | 'iArrayPos' | 'isDeleted'>[] = [
    { studyId: 'study-1', iArrayPos: 0, isDeleted: false },
  ];
  const occupied = pickInitialSensorSlot({
    sAlignment: 6,
    description: null,
    images,
    studyId: 'study-1',
    selectedSlot: 0,
  });
  assert.equal(occupied.slot, null);
  assert.equal(occupied.alert, EMPTY_SLOT_ALERT);

  const empty = pickInitialSensorSlot({
    sAlignment: 6,
    description: null,
    images,
    studyId: 'study-1',
    selectedSlot: 1,
  });
  assert.equal(empty.slot, 1);
  assert.equal(empty.alert, null);
});

test('pickInitialSensorSlot auto-selects first empty slot only when none selected and layout is configured', () => {
  const images: readonly Pick<ClinicImage, 'studyId' | 'iArrayPos' | 'isDeleted'>[] = [
    { studyId: 'study-1', iArrayPos: 0, isDeleted: false },
    { studyId: 'study-1', iArrayPos: 1, isDeleted: false },
  ];
  const picked = pickInitialSensorSlot({
    sAlignment: 6,
    description: null,
    images,
    studyId: 'study-1',
    selectedSlot: null,
  });
  assert.equal(picked.slot, 2);
  assert.equal(picked.alert, null);
});

test('pickInitialSensorSlot reports no empty slot when series is full', () => {
  const images: readonly Pick<ClinicImage, 'studyId' | 'iArrayPos' | 'isDeleted'>[] = [0,1,2,3].map(iArrayPos => ({ studyId: 'study-1', iArrayPos, isDeleted: false }));
  const picked = pickInitialSensorSlot({
    sAlignment: 6,
    description: null,
    images,
    studyId: 'study-1',
    selectedSlot: null,
  });
  assert.equal(picked.slot, null);
  assert.equal(picked.alert, EMPTY_SLOT_ALERT);
});

test('full series has no next slot so capture flow can disarm with completion message', () => {
  const layout = resolveLayout(6);
  assert.equal(nextCaptureSlot({ occupiedSlots: new Set([0,1,2,3]), currentSlot: 3, layout }), null);
  assert.equal(STATUS_PRESENTATION.complete.toneClass.includes('emerald'), true);
});
