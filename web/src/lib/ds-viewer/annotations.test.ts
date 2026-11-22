import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyAnnotations, normaliseAnnotations } from './annotations.ts';

test('normaliseAnnotations tolerates null, legacy junk and unknown keys', () => {
  assert.deepEqual(normaliseAnnotations(null), emptyAnnotations());
  assert.deepEqual(normaliseAnnotations({ rulerLines: null, presets: 'bad' }), emptyAnnotations());
  const good = { calibration: { pixelDistance: 100, mmDistance: 12, ratio: 0.12 } };
  assert.equal(normaliseAnnotations(good).calibration?.ratio, 0.12);
});
