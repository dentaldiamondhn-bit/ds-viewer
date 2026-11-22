import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBrightnessContrast,
  applyGamma,
  applyInvert,
  applyClahe,
  applyUnsharpMask,
  rotate90,
} from './filters.ts';

test('invert maps 0->255 and 255->0', () => {
  assert.deepEqual([...applyInvert(new Uint8ClampedArray([0, 128, 255]))], [255, 127, 0]);
});

test('gamma 1 is identity and gamma 2 darkens midtones', () => {
  const input = new Uint8ClampedArray([0, 128, 255]);
  assert.deepEqual([...applyGamma(input, 1)], [0, 128, 255]);
  assert.ok(applyGamma(input, 2)[1] < 128);
});

test('CLAHE with a flat image leaves it unchanged', () => {
  const gray = new Uint8ClampedArray(9 * 9).fill(100);
  assert.deepEqual([...applyClahe(gray, 9, 9)], [...gray]);
});

test('rotate90 swaps dimensions', () => {
  const r = rotate90(new Uint8ClampedArray(6), 3, 2);
  assert.equal(r.width, 2);
  assert.equal(r.height, 3);
});
