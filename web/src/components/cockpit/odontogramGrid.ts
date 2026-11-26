/** Pure display helpers for the compact three-part cockpit odontogram. */

import { formatTooth, type ToothNotation } from '../../lib/ds-viewer/notation.ts';
import { ODONTOGRAM_QUADRANTS } from './odontogramQuadrants.ts';

export type QuadrantId = (typeof ODONTOGRAM_QUADRANTS)[number]['id'];
export type QuadrantRows<T> = Record<QuadrantId, T[]>;

const REVERSED_QUADRANTS: ReadonlySet<QuadrantId> = new Set(['ur', 'll']);

/** Underlying Universal teeth in screen order across the mirrored arch. */
export function quadrantTeeth(): QuadrantRows<number> {
  const rows = {} as QuadrantRows<number>;
  for (const quadrant of ODONTOGRAM_QUADRANTS) {
    const teeth = [...quadrant.teeth];
    rows[quadrant.id] = REVERSED_QUADRANTS.has(quadrant.id) ? teeth.reverse() : teeth;
  }
  return rows;
}

/** Clinician-facing labels matched index-for-index with `quadrantTeeth()`. */
export function quadrantLabels(notation: ToothNotation): QuadrantRows<string> {
  const teeth = quadrantTeeth();
  const rows = {} as QuadrantRows<string>;
  for (const quadrant of ODONTOGRAM_QUADRANTS) {
    rows[quadrant.id] = teeth[quadrant.id].map(tooth => formatTooth(tooth, notation));
  }
  return rows;
}

export type ToothShape = 'incisor' | 'canine' | 'premolar' | 'molar';

/** Crown group derived from the tooth's position within its Universal quadrant. */
export function toothShape(universal: number): ToothShape {
  if (!Number.isInteger(universal) || universal < 1 || universal > 32) {
    throw new RangeError(`Tooth number out of range 1-32: ${universal}`);
  }
  const within = ((universal - 1) % 8) + 1;
  if (within <= 2) return 'incisor';
  if (within === 3) return 'canine';
  if (within <= 5) return 'premolar';
  return 'molar';
}
