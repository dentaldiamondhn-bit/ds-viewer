import test from 'node:test';
import assert from 'node:assert/strict';
import { fdiToUniversal, formatTooth, universalToFdi } from './notation.ts';

test('Universal -> FDI quadrant boundaries', () => {
  const expected: Array<[number, string]> = [
    [1, '11'], [8, '18'], [9, '21'], [16, '28'],
    [17, '31'], [24, '38'], [25, '41'], [32, '48'],
  ];
  for (const [universal, fdi] of expected) {
    assert.equal(universalToFdi(universal), fdi);
  }
});

test('FDI -> Universal quadrant boundaries', () => {
  assert.equal(fdiToUniversal('11'), 1);
  assert.equal(fdiToUniversal('18'), 8);
  assert.equal(fdiToUniversal('21'), 9);
  assert.equal(fdiToUniversal('28'), 16);
  assert.equal(fdiToUniversal('31'), 17);
  assert.equal(fdiToUniversal('38'), 24);
  assert.equal(fdiToUniversal('41'), 25);
  assert.equal(fdiToUniversal('48'), 32);
});

test('all 32 teeth round-trip', () => {
  for (let tooth = 1; tooth <= 32; tooth++) {
    assert.equal(fdiToUniversal(universalToFdi(tooth)), tooth);
  }
});

test('formatTooth honours the display toggle without changing storage', () => {
  assert.equal(formatTooth(3, 'universal'), '3');
  assert.equal(formatTooth(3, 'fdi'), '13');
});

test('CH/Palmer notation repeats digits 1-8 in each quadrant', () => {
  assert.equal(formatTooth(1, 'ch'), '1');
  assert.equal(formatTooth(8, 'ch'), '8');
  assert.equal(formatTooth(9, 'ch'), '1');
  assert.equal(formatTooth(16, 'ch'), '8');
});

test('CH notation covers all 32 Universal teeth without gaps', () => {
  for (let tooth = 1; tooth <= 32; tooth++) {
    assert.equal(formatTooth(tooth, 'ch'), String(((tooth - 1) % 8) + 1));
  }
});

test('notation toggle changes labels without changing the Universal tooth', () => {
  assert.equal(formatTooth(3, 'universal'), '3');
  assert.equal(formatTooth(3, 'fdi'), '13');
  assert.equal(formatTooth(3, 'ch'), '3');
});

test('invalid codes are rejected', () => {
  assert.throws(() => universalToFdi(0), /out of range/);
  assert.throws(() => universalToFdi(33), /out of range/);
  assert.throws(() => fdiToUniversal('51'), /Invalid FDI/);
  assert.throws(() => fdiToUniversal('19'), /Invalid FDI/);
});
