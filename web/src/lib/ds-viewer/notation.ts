/**
 * Display-only notation conversion. Internal storage is always Universal
 * numbers 1-32; FDI is produced on demand for the clinician-facing toggle.
 */

export type ToothNotation = 'universal' | 'fdi' | 'ch';

export function universalToFdi(tooth: number): string {
  if (!Number.isInteger(tooth) || tooth < 1 || tooth > 32) {
    throw new RangeError(`Tooth number out of range 1-32: ${tooth}`);
  }
  const offset = tooth <= 8 ? 10 : tooth <= 16 ? 12 : tooth <= 24 ? 14 : 16;
  return String(tooth + offset);
}

export function fdiToUniversal(fdi: string): number {
  if (!/^[1-4][1-8]$/.test(fdi)) {
    throw new Error(`Invalid FDI tooth code: ${fdi}`);
  }
  const quadrant = Number(fdi[0]);
  const within = Number(fdi[1]);
  return within + (quadrant - 1) * 8;
}

/** CH/Palmer repeats digits 1-8 in each Universal quadrant. */
export function universalToCh(tooth: number): string {
  if (!Number.isInteger(tooth) || tooth < 1 || tooth > 32) {
    throw new RangeError(`Tooth number out of range 1-32: ${tooth}`);
  }
  return String(((tooth - 1) % 8) + 1);
}

export function formatTooth(tooth: number, notation: ToothNotation): string {
  if (notation === 'fdi') return universalToFdi(tooth);
  if (notation === 'ch') return universalToCh(tooth);
  return String(tooth);
}
