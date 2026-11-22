import type { Calibration, RulerLine } from '../../lib/ds-viewer/types.ts';

/** Build a calibration from a known two-point pixel span and its true mm span. */
export function buildCalibration(pixelDistance: number, mmDistance: number): Calibration {
  return { pixelDistance, mmDistance, ratio: mmDistance / pixelDistance };
}

/**
 * Measure a ruler line in millimetres. Binary floats make e.g. 50 * 0.12
 * evaluate to 6.000000000000001, so the reading is quantised to 3 decimals.
 */
export function measureMm(line: RulerLine, calibration: Calibration | null): number | null {
  if (!calibration) return null;
  const dx = line.x2 - line.x1;
  const dy = line.y2 - line.y1;
  const mm = Math.hypot(dx, dy) * calibration.ratio;
  return Math.round(mm * 1000) / 1000;
}
