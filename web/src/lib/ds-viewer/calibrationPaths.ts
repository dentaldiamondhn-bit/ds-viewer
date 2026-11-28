/** Pure allow-list for the dev-only calibration fixture route. */

import * as path from 'node:path';

const CALIBRATION_FILES = new Set([
  'offset.u16',
  'gain.u16',
  'pixmap.bin',
  'pixmap_format.json',
]);

export function resolveCalibrationPath(name: string, fixturesRoot: string): string | null {
  if (typeof name !== 'string' || !CALIBRATION_FILES.has(name)) return null;

  const calibrationRoot = path.resolve(fixturesRoot, 'calibration');
  const resolved = path.resolve(calibrationRoot, name);
  if (!resolved.startsWith(calibrationRoot + path.sep)) return null;
  return resolved;
}
