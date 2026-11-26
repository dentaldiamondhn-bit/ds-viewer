/** Pure anatomical geometry for the odontogram SVG arch. */

import type { ToothShape } from './odontogramGrid.ts';

export const ANATOMICAL_VIEWBOX = { width: 640, height: 150 } as const;

export interface AnatomicalTooth {
  shape: ToothShape;
  crownPath: string;
  rootPaths: readonly string[];
  crownWidth: number;
  rootHeight: number;
}

export interface AnatomyCell {
  key: string;
  shape: ToothShape;
}

export interface AnatomicalPlacement {
  key: string;
  shape: ToothShape;
  arch: 'upper' | 'lower';
  x: number;
  y: number;
  transform: string;
  tooth: AnatomicalTooth;
}

export interface VerticalBounds {
  top: number;
  bottom: number;
}

const CROWN_PATHS: Record<ToothShape, string> = {
  incisor: 'M-10 3 Q0 -2 10 3 L9 21 Q0 27 -9 21 Z',
  canine: 'M0 -6 L12 4 L9 22 Q0 29 -9 22 L-12 4 Z',
  premolar: 'M-15 5 Q-7 -2 0 2 Q7 -2 15 5 L13 23 Q0 30 -13 23 Z',
  molar: 'M-18 4 Q-13 -3 -6 2 Q0 -4 6 2 Q13 -3 18 4 L17 24 Q0 32 -17 24 Z',
};

/** Local crown y-extents, used to keep upper and lower crowns from overlapping. */
const CROWN_Y_EXTENT: Record<ToothShape, { min: number; max: number }> = {
  incisor: { min: -2, max: 27 },
  canine: { min: -6, max: 29 },
  premolar: { min: -2, max: 30 },
  molar: { min: -4, max: 32 },
};

const ROOTS: Record<ToothShape, { upper: readonly string[]; lower: readonly string[] }> = {
  incisor: {
    upper: ['M-4 23 Q-5 34 -1 43 Q0 47 1 43 Q5 34 4 23 Z'],
    lower: ['M-4 23 Q-5 36 -1 44 Q0 47 1 44 Q5 36 4 23 Z'],
  },
  canine: {
    upper: ['M-5 24 Q-6 40 -1 48 Q0 50 1 48 Q6 40 5 24 Z'],
    lower: ['M-5 24 Q-6 40 -1 48 Q0 50 1 48 Q6 40 5 24 Z'],
  },
  premolar: {
    upper: [
      'M-10 24 Q-12 35 -7 46 Q-3 38 -3 24 Z',
      'M3 24 Q3 38 7 46 Q12 35 10 24 Z',
    ],
    lower: ['M-4 24 Q-5 37 -1 46 Q0 49 1 46 Q5 37 4 24 Z'],
  },
  molar: {
    upper: [
      'M-16 25 Q-18 37 -14 48 Q-9 40 -9 25 Z',
      'M-5 25 Q-6 40 0 52 Q6 40 5 25 Z',
      'M9 25 Q9 40 14 48 Q18 37 16 25 Z',
    ],
    lower: [
      'M-14 25 Q-16 38 -10 48 Q-4 39 -4 25 Z',
      'M4 25 Q4 39 10 48 Q16 38 14 25 Z',
    ],
  },
};

const CROWN_WIDTHS: Record<ToothShape, number> = {
  incisor: 20,
  canine: 24,
  premolar: 30,
  molar: 36,
};

const ROOT_HEIGHTS: Record<ToothShape, { upper: number; lower: number }> = {
  incisor: { upper: 47, lower: 47 },
  canine: { upper: 50, lower: 50 },
  premolar: { upper: 46, lower: 49 },
  molar: { upper: 52, lower: 48 },
};

/** Upper molars show three roots; lower molars and lower premolars bifurcate. */
export function anatomicalTooth(shape: ToothShape, arch: 'upper' | 'lower'): AnatomicalTooth {
  return {
    shape,
    crownPath: CROWN_PATHS[shape],
    rootPaths: ROOTS[shape][arch],
    crownWidth: CROWN_WIDTHS[shape],
    rootHeight: ROOT_HEIGHTS[shape][arch],
  };
}

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Screen bounds of the crown after the arch's vertical transform. */
export function crownBounds(placement: AnatomicalPlacement): VerticalBounds {
  const extent = CROWN_Y_EXTENT[placement.shape];
  return placement.arch === 'upper'
    ? { top: placement.y - extent.max, bottom: placement.y - extent.min }
    : { top: placement.y + extent.min, bottom: placement.y + extent.max };
}

/** Anchors are mirrored around x=320 and curve toward the occlusal line at the incisors. */
export function anatomicalArch(
  cells: readonly AnatomyCell[],
  arch: 'upper' | 'lower',
): AnatomicalPlacement[] {
  const margin = cells.length > 12 ? 20 : 40;
  const step = cells.length > 1
    ? (ANATOMICAL_VIEWBOX.width - margin * 2) / (cells.length - 1)
    : 0;
  const middle = (cells.length - 1) / 2;

  return cells.map((cell, index) => {
    const x = rounded(margin + index * step);
    const distance = middle === 0 ? 0 : Math.abs(index - middle) / middle;
    const y = arch === 'upper'
      ? rounded(84 - distance * 12)
      : rounded(94 + distance * 6);
    return {
      key: cell.key,
      shape: cell.shape,
      arch,
      x,
      y,
      transform: arch === 'upper'
        ? `translate(${x} ${y}) scale(1,-1)`
        : `translate(${x} ${y})`,
      tooth: anatomicalTooth(cell.shape, arch),
    };
  });
}
