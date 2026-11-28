import test from 'node:test';
import assert from 'node:assert/strict';
import { toneMap, type Window } from '../../../../packages/handy-sensor/src/index.ts';
import type { StoredSensorFrame } from '../../lib/ds-viewer/db.ts';
import { sensorWindowDefaults, toneMapSensorFrame } from './sensorWindow.ts';

const autoWindow: Window = {
  f34: 136,
  f38: 255,
  threshold: 0,
  cumulativeBelow: 0,
  cumulativeAbove: 0,
};

function frame(): StoredSensorFrame {
  return {
    imageId: 'legacy-78-56-8',
    width: 3,
    height: 2,
    corrected: Uint16Array.from([0, 100, 200, 300, 500, 900]),
    autoWindow,
    gamma: 0.8,
    updatedAt: 1,
  };
}

test('sensorWindowDefaults restores stored auto window and gamma', () => {
  assert.deepEqual(sensorWindowDefaults(frame()), { f34: 136, f38: 255, gamma: 0.8 });
});

test('toneMapSensorFrame applies explicit window without gamma or mutation', () => {
  const stored = frame();
  const before = stored.corrected.slice();
  const sliders = { f34: 40, f38: 800 };

  const actual = toneMapSensorFrame(stored, sliders.f34, sliders.f38);
  const expected = toneMap(stored.corrected, {
    gamma: 1,
    window: { ...autoWindow, ...sliders },
  });

  assert.equal(actual.width, 3);
  assert.equal(actual.height, 2);
  assert.deepEqual(Array.from(actual.data), Array.from(expected.tonemapped));
  assert.deepEqual(Array.from(stored.corrected), Array.from(before));
});
