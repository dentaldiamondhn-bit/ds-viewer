import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTooth } from '../../lib/ds-viewer/notation.ts';
import { displayTeeth } from './Odontogram.teeth.ts';

test('deciduous 21-character string produces no teeth and no guessed labels', () => {
  assert.deepEqual(displayTeeth('100000000100000000000'), []);
});

test('permanent string displays Universal and FDI labels for the same tooth', () => {
  const raw = '000000001100000000000000000000000'; // teeth 8,9
  assert.deepEqual(displayTeeth(raw).map(t => t.label), ['8', '9']);
  // component switches to notation="fdi" via formatTooth -> ['18','21']
  assert.deepEqual(displayTeeth(raw).map(t => formatTooth(t.tooth, 'fdi')), ['18', '21']);
});

test('permanent string displays CH labels while preserving Universal tooth numbers', () => {
  const raw = '000000001100000000000000000000000'; // teeth 8,9
  assert.deepEqual(displayTeeth(raw, 'ch'), [
    { tooth: 8, label: '8' },
    { tooth: 9, label: '1' },
  ]);
});

test('deciduous string produces no invented teeth in any notation', () => {
  const raw = '100000000100000000000';
  for (const notation of ['universal', 'fdi', 'ch'] as const) {
    assert.deepEqual(displayTeeth(raw, notation), []);
  }
});
