/** Read-only display data for the 20 primary teeth. No TLocation semantics are inferred. */

import type { ToothNotation } from '../../lib/ds-viewer/notation.ts';

export type PrimaryArch = 'upper' | 'lower';
export type PrimarySide = 'R' | 'L';

export interface PrimaryTooth {
  /** Universal primary letter; also the stable sync key between arch and matrix. */
  key: string;
  fdi: string;
  ch: string;
  arch: PrimaryArch;
  side: PrimarySide;
  /** Clinical position from the midline: 1 central incisor … 5 second molar. */
  position: 1 | 2 | 3 | 4 | 5;
}

function rightUpper(position: PrimaryTooth['position'], key: string, fdi: string): PrimaryTooth {
  return { key, fdi, ch: String(position), arch: 'upper', side: 'R', position };
}

function leftUpper(position: PrimaryTooth['position'], key: string, fdi: string): PrimaryTooth {
  return { key, fdi, ch: String(position), arch: 'upper', side: 'L', position };
}

function rightLower(position: PrimaryTooth['position'], key: string, fdi: string): PrimaryTooth {
  return { key, fdi, ch: String(position), arch: 'lower', side: 'R', position };
}

function leftLower(position: PrimaryTooth['position'], key: string, fdi: string): PrimaryTooth {
  return { key, fdi, ch: String(position), arch: 'lower', side: 'L', position };
}

/** Screen order: right side first, then left side; upper arch before lower arch. */
export const PRIMARY_TEETH: readonly PrimaryTooth[] = [
  rightUpper(5, 'A', '55'),
  rightUpper(4, 'B', '54'),
  rightUpper(3, 'C', '53'),
  rightUpper(2, 'D', '52'),
  rightUpper(1, 'E', '51'),
  leftUpper(1, 'F', '61'),
  leftUpper(2, 'G', '62'),
  leftUpper(3, 'H', '63'),
  leftUpper(4, 'I', '64'),
  leftUpper(5, 'J', '65'),
  rightLower(5, 'K', '85'),
  rightLower(4, 'L', '84'),
  rightLower(3, 'M', '83'),
  rightLower(2, 'N', '82'),
  rightLower(1, 'O', '81'),
  leftLower(1, 'P', '91'),
  leftLower(2, 'Q', '92'),
  leftLower(3, 'R', '93'),
  leftLower(4, 'S', '94'),
  leftLower(5, 'T', '95'),
] as const;

export function primaryLabel(tooth: PrimaryTooth, notation: ToothNotation): string {
  if (notation === 'fdi') return tooth.fdi;
  if (notation === 'ch') return tooth.ch;
  return tooth.key;
}
