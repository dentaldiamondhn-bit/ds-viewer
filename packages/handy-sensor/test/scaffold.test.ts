import test from 'node:test';
import assert from 'node:assert/strict';

import { decodeFrame } from '../src/index.ts';

test('decodeFrame exposes the pure TypeScript pipeline without platform APIs', () => {
  const frame = Uint16Array.of(10, 20, 30, 40, 50, 60);
  const result = decodeFrame(frame, { width: 2, height: 3, gamma: 1 });

  assert.deepEqual(result.unpacked, frame);
  assert.deepEqual(result.corrected, frame);
  assert.deepEqual(
    Array.from(result.windowed),
    [255, 207, 154, 100, 47, 0],
  );
  assert.deepEqual(Array.from(result.tonemapped), Array.from(result.windowed));
  assert.equal(result.window.f34, 11);
  assert.equal(result.window.f38, 59);
});
