import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  EMPTY_SLOT_ALERT,
  nextCaptureSlot,
  pickInitialSensorSlot,
  resolveCaptureSlot,
  STATUS_PRESENTATION,
} from '../cockpit/sensorCaptureState.ts';
import { resolveLayout } from '../../lib/ds-viewer/layouts.ts';

function source(rel: string): string {
  return readFileSync(new URL(rel, import.meta.url), 'utf8');
}

test('sensor capture opens armed for an empty slot and blocks occupied slot with Spanish alert', () => {
  const images = [{ studyId: 's1', iArrayPos: 0, isDeleted: false }] as const;
  const occupied = pickInitialSensorSlot({ sAlignment: 6, description: null, images, studyId: 's1', selectedSlot: 0 });
  assert.deepEqual(occupied, { slot: null, alert: EMPTY_SLOT_ALERT });

  const open = pickInitialSensorSlot({ sAlignment: 6, description: null, images, studyId: 's1', selectedSlot: 1 });
  assert.deepEqual(open, { slot: 1, alert: null });
});

test('exposure state contract: waiting green, transferring yellow, saving yellow, then saved/advance', () => {
  assert.match(STATUS_PRESENTATION.waiting.toneClass, /bg-emerald-950/);
  assert.match(STATUS_PRESENTATION.transferring.toneClass, /bg-amber-400/);
  assert.match(STATUS_PRESENTATION.saving.toneClass, /bg-amber-400/);
  const state = resolveCaptureSlot({ sAlignment: 6, description: null, images: [{ studyId: 's1', iArrayPos: 1, isDeleted: false }], studyId: 's1', selectedSlot: 1 });
  // slot 1 occupied, selected 1 -> next empty after 1 is 2 (0 also empty but advance picks first after current)
  assert.equal(nextCaptureSlot({ occupiedSlots: new Set([1]), currentSlot: 1, layout: state.layout }), 2);
});

test('panel source wires armed waiting, save/advance, and full-series completion', () => {
  const s = source('../cockpit/SensorCapturePanel.tsx');
  assert.ok(s.includes("setStatus('waiting')"));
  assert.ok(s.includes("Esperando disparo de rayos X..."));
  assert.ok(s.includes("setStatus('transferring')") || s.includes("status === 'transferring'"));
  assert.ok(s.includes("setStatus('saving')"));
  assert.ok(s.includes("saveCapturedRadiograph"));
  assert.ok(s.includes("nextCaptureSlot"));
  assert.ok(s.includes("Serie completa \u2014 todas las ranuras est\u00e1n ocupadas."));
  assert.ok(s.includes("Ubicaci\u00f3n de Dientes"));
  assert.ok(s.includes("Informaci\u00f3n"));
});

test('panel shows disconnected USB state with connect action and no window.alert', () => {
  const panel = source('../cockpit/SensorCapturePanel.tsx');
  const cockpit = source('../cockpit/Cockpit.tsx');
  assert.ok(panel.includes("No se encontr\u00f3 dispositivo USB"));
  assert.ok(panel.includes('Conectar Sensor USB'));
  assert.ok(panel.includes('requestWebUsbSensor'));
  assert.ok(panel.includes('bg-red-600'));
  assert.ok(!cockpit.includes('window.alert'));
  assert.ok(cockpit.includes('Seleccione una ranura vac\\u00eda'));
  assert.ok(cockpit.includes('slotAlertOpen'));
});

