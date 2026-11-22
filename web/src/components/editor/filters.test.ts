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

test('CLAHE low pixel at a two-tile boundary is not brightened by the neighbouring tile LUT', () => {
  const width = 9;
  const height = 3;
  const gray = new Uint8ClampedArray(width * height);
  // Left tile: distinct high intensities (min 200). Right tile: distinct low
  // intensities (min 50). Both tiles have no clipped bins at clipLimit=2.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < 4; x++) gray[y * width + x] = 200 + y * 4 + x;
    for (let x = 4; x < width; x++) gray[y * width + x] = 50 + y * 5 + (x - 4);
  }
  const out = applyClahe(gray, width, height, 2);
  // The boundary pixel (50) blends both tile LUTs: the bright tile has no
  // samples below 200, so it must contribute 0, not a wrapped negative value.
  assert.equal(out[4], 0);
});
