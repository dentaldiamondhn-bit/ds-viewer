import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCalibration, measureMm } from './calibration.ts';

test('buildCalibration stores mm per pixel', () => {
  assert.deepEqual(buildCalibration(100, 12), { pixelDistance: 100, mmDistance: 12, ratio: 0.12 });
});

test('measurement is null until calibration exists', () => {
  const line = { id: 'l', x1: 0, y1: 0, x2: 50, y2: 0, mm: null };
  assert.equal(measureMm(line, null), null);
  assert.equal(measureMm(line, buildCalibration(100, 12)), 6);
});
