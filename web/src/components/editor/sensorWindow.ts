/** Pure re-windowing helpers for locally captured raw sensor frames. */

import { toneMap } from '../../../../packages/handy-sensor/src/index.ts';
import type { StoredSensorFrame } from '../../lib/ds-viewer/db.ts';

export interface SensorSource {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface SensorWindowDefaults {
  f34: number;
  f38: number;
  gamma: number;
}

export function sensorWindowDefaults(frame: StoredSensorFrame): SensorWindowDefaults {
  return { f34: frame.autoWindow.f34, f38: frame.autoWindow.f38, gamma: frame.gamma };
}

/**
 * Window mapping runs at gamma 1 here; the editor's existing gamma control
 * stays the single place where display gamma is applied.
 */
export function toneMapSensorFrame(
  frame: StoredSensorFrame,
  f34: number,
  f38: number,
): SensorSource {
  const toned = toneMap(frame.corrected, {
    gamma: 1,
    window: { ...frame.autoWindow, f34, f38 },
  }).tonemapped;
  return {
    data: Uint8ClampedArray.from(toned),
    width: frame.width,
    height: frame.height,
  };
}
