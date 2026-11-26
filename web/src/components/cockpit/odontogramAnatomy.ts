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
  x: number;
  y: number;
  transform: string;
  tooth: AnatomicalTooth;
}

const CROWN_PATHS: Record<ToothShape, string> = {
  incisor: 'M-10 3 Q0 -2 10 3 L9 21 Q0 27 -9 21 Z',
  canine: 'M0 -6 L12 4 L9 22 Q0 29 -9 22 L-12 4 Z',
  premolar: 'M-15 5 Q-7 -2 0 2 Q7 -2 15 5 L13 23 Q0 30 -13 23 Z',
  molar: 'M-18 4 Q-13 -3 -6 2 Q0 -4 6 2 Q13 -3 18 4 L17 24 Q0 32 -17 24 Z',
};

const ROOTS: Record<ToothShape, { upper: readonly string[]; lower: readonly string[] }> = {
  incisor: {
    upper: ['M-4 23 Q-5 40 -1 55 Q0 59 1 55 Q5 40 4 23 Z'],
    lower: ['M-4 23 Q-5 42 -1 58 Q0 62 1 58 Q5 42 4 23 Z'],
  },
  canine: {
    upper: ['M-5 24 Q-6 52 -1 73 Q0 78 1 73 Q6 52 5 24 Z'],
    lower: ['M-5 24 Q-6 54 -1 75 Q0 80 1 75 Q6 54 5 24 Z'],
  },
  premolar: {
    upper: [
      'M-10 24 Q-12 40 -7 56 Q-3 46 -3 24 Z',
      'M3 24 Q3 46 7 56 Q12 40 10 24 Z',
    ],
    lower: ['M-4 24 Q-5 46 -1 62 Q0 66 1 62 Q5 46 4 24 Z'],
  },
  molar: {
    upper: [
      'M-16 25 Q-19 41 -14 57 Q-9 46 -9 25 Z',
      'M-5 25 Q-6 48 0 63 Q6 48 5 25 Z',
      'M9 25 Q9 46 14 57 Q19 41 16 25 Z',
    ],
    lower: [
      'M-14 25 Q-17 46 -10 60 Q-4 47 -4 25 Z',
      'M4 25 Q4 47 10 60 Q17 46 14 25 Z',
    ],
  },
};

const CROWN_WIDTHS: Record<ToothShape, number> = {
  incisor: 20,
  canine: 24,
  premolar: 30,
  molar: 36,
};

const ROOT_HEIGHTS: Record<ToothShape, number> = {
  incisor: 56,
  canine: 78,
  premolar: 56,
  molar: 63,
};

/** Upper molars show three roots; lower molars and premolars bifurcate. */
export function anatomicalTooth(shape: ToothShape, arch: 'upper' | 'lower'): AnatomicalTooth {
  return {
    shape,
    crownPath: CROWN_PATHS[shape],
    rootPaths: ROOTS[shape][arch],
    crownWidth: CROWN_WIDTHS[shape],
    rootHeight: ROOT_HEIGHTS[shape],
  };
}

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Positions are mirrored around x=320; upper crowns face the occlusal line. */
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
      ? rounded(92 - distance * 14)
      : rounded(56 + distance * 8);
    return {
      key: cell.key,
      shape: cell.shape,
      x,
      y,
      transform: arch === 'upper'
        ? `translate(${x} ${y}) scale(1,-1)`
        : `translate(${x} ${y})`,
      tooth: anatomicalTooth(cell.shape, arch),
    };
  });
}
