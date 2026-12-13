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
  assert.equal(nextCaptureSlot({ occupiedSlots: new Set([1]), currentSlot: 1, layout: state.layout }), 2);
});

test('panel source wires armed waiting, save/advance, and full-series completion', () => {
  const s = source('../cockpit/SensorCapturePanel.tsx');
  assert.ok(s.includes("setStatus('waiting')"));
  assert.ok(s.includes('Esperando disparo de rayos X...'));
  assert.ok(s.includes("setStatus('transferring')") || s.includes("status === 'transferring'"));
  assert.ok(s.includes("setStatus('saving')"));
  assert.ok(s.includes('saveCapturedRadiograph'));
  assert.ok(s.includes('nextCaptureSlot'));
  assert.ok(s.includes('Serie completa \u2014 todas las ranuras est\u00e1n ocupadas.'));
  assert.ok(s.includes('Ubicaci\u00f3n de Dientes'));
  assert.ok(s.includes('Informaci\u00f3n'));
});

test('panel shows disconnected USB state with connect action and no window.alert', () => {
  const panel = source('../cockpit/SensorCapturePanel.tsx');
  const cockpit = source('../cockpit/Cockpit.tsx');
  assert.ok(panel.includes('No se encontr\u00f3 dispositivo USB'));
  assert.ok(panel.includes('Conectar Sensor USB'));
  assert.ok(panel.includes('requestWebUsbSensor'));
  assert.ok(panel.includes('bg-red-950'));
  assert.ok(!cockpit.includes('window.alert'));
  assert.ok(cockpit.includes('Seleccione una ranura vac\u00eda'));
  assert.ok(cockpit.includes('slotAlertOpen'));
});

test('panel has simplified 2-column glassmorphic layout without tone controls or USB debug', () => {
  const panel = source('../cockpit/SensorCapturePanel.tsx');
  // Should NOT have the removed sections
  assert.ok(!panel.includes('Controles de tono'));
  assert.ok(!panel.includes('Depuraci\u00f3n USB'));
  assert.ok(!panel.includes('L\u00cdNEA BASE'));
  assert.ok(!panel.includes('SE\u00d1AL M\u00c1XIMA'));
  assert.ok(!panel.includes('P\u00cdXELES DEFECTUOSOS'));
  assert.ok(!panel.includes('F34'));
  assert.ok(!panel.includes('F38'));
  assert.ok(!panel.includes('Gamma'));
  assert.ok(!panel.includes('Invertir escala de grises'));
  assert.ok(!panel.includes('Restablecer Ventana Autom\u00e1tica'));
  // Should have the simplified layout
  assert.ok(panel.includes('flex-1 min-h-0 flex gap-3 overflow-hidden'));
  assert.ok(panel.includes('Calibraciones'));
  assert.ok(panel.includes('Config. Avanzada'));
  assert.ok(panel.includes('Ubicaci\u00f3n de Dientes'));
  assert.ok(panel.includes('Informaci\u00f3n'));
  assert.ok(panel.includes('Avance auto.'));
});

test('layout fix: Sensibilidad select and Avance auto. checkbox on separate non-overlapping rows', () => {
  const panel = source('../cockpit/SensorCapturePanel.tsx');
  // Sensibilidad on its own row with flex items-center justify-between
  assert.ok(panel.includes('flex items-center justify-between gap-2'));
  assert.ok(panel.includes('Sensibilidad'));
  assert.ok(panel.includes('sensor-sensitivity'));
  // Avance auto. on its own separate row with flex items-center gap-2
  assert.ok(panel.includes('Avance auto.'));
  assert.ok(panel.includes('aria-label="Avance autom\u00e1tico"'));
  // They should be in separate divs, not in same grid grid-cols-2
  assert.ok(panel.includes('grid grid-cols-2 gap-1.5')); // for Calibraciones / Config. Avanzada
  // Sensibilidad and Avance auto. should NOT be in grid grid-cols-2 together
  const topCard = panel.slice(panel.indexOf('Calibraciones'), panel.indexOf('Ubicaci\u00f3n de Dientes'));
  // Count occurrences of grid grid-cols-2 - should be 2 (one for Calibraciones/Config buttons, one for expanded config panel)
  const gridCols2Matches = topCard.match(/grid grid-cols-2/g) ?? [];
  assert.equal(gridCols2Matches.length, 2, 'Two grid grid-cols-2: one for Calibraciones/Config buttons, one for expanded config panel');
});

test('Informaci\u00f3n card and Conectar Sensor USB button always visible at bottom (shrink-0)', () => {
  const panel = source('../cockpit/SensorCapturePanel.tsx');
  // Informaci\u00f3n card has shrink-0
  assert.ok(panel.includes('shrink-0'));
  // Connect button inside Informaci\u00f3n card with mt-2 w-full
  assert.ok(panel.includes('mt-2 w-full'));
  assert.ok(panel.includes('Conectar Sensor USB'));
  // Secondary connect button in preview pane
  const previewPane = panel.slice(panel.indexOf('Right Column'), panel.indexOf('Footer with Guardar'));
  assert.ok(previewPane.includes('Conectar Sensor USB'), 'Secondary connect button in preview pane');
});

test('Ubicaci\u00f3n de Dientes mini-grid is compact with h-6 tiles', () => {
  const panel = source('../cockpit/SensorCapturePanel.tsx');
  assert.ok(panel.includes('h-6'));
  assert.ok(panel.includes('text-[11px]'));
  assert.ok(panel.includes('gap-1'));
});

test('WebUSB filters include VID 0x04B4 / PID 0x0042 and fallback vendorId only', () => {
  const transport = source('../../../../packages/handy-sensor/src/transport/WebUsbTransport.ts');
  assert.ok(transport.includes('vendorId: VENDOR_ID, productId: PRODUCT_ID'));
  assert.ok(transport.includes('vendorId: VENDOR_ID'));
  assert.ok(transport.includes('connectExisting') && transport.includes('getDevices'));
});