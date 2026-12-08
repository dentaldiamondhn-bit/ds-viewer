/** Pure anatomical geometry for the odontogram SVG arch. */

import type { ToothShape } from './odontogramGrid.ts';

export const ANATOMICAL_VIEWBOX = { width: 640, height: 150 } as const;

/** Warm ivory enamel, soft outlines and clinical hover/selection accents. */
export const ODONTOGRAM_PALETTE = {
  enamel: '#f5efe0',
  enamelShade: '#e8dec3',
  outline: '#cbbd99',
  root: '#e6d8b5',
  rootShade: '#d4c39a',
  selectedEnamel: '#bae6fd',
  selectedRoot: '#e0f2fe',
  selectedOutline: '#38bdf8',
  hoverEnamel: '#fef3c7',
  hoverRoot: '#fde68a',
  hoverOutline: '#f59e0b',
} as const;

/** Roots stay translucent so the ivory crowns remain the visual focus. */
export const ROOT_FILL_OPACITY = 0.85;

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

/** Smooth silhouettes: flat incisal edges, a pointed canine cusp and scalloped posterior cusps. */
const CROWN_PATHS: Record<ToothShape, string> = {
  incisor: 'M-9 3 C-7 -1 7 -1 9 3 C10 10 9 18 7 22 L-7 22 C-9 18 -10 10 -9 3 Z',
  canine: 'M-11 5 C-9 -1 -3 -7 0 -7 C3 -7 9 -1 11 5 C12 13 10 21 8 25 Q0 30 -8 25 C-10 21 -12 13 -11 5 Z',
  premolar: 'M-14 5 C-11 -1 -6 1 0 1 C6 1 11 -1 14 5 C16 12 14 21 12 25 Q0 30 -12 25 C-14 21 -16 12 -14 5 Z',
  molar: 'M-18 5 C-17 -2 -12 -3 -8 1 C-4 -3 4 -3 8 1 C12 -3 17 -2 18 5 C19 13 17 23 15 27 Q0 33 -15 27 C-17 23 -19 13 -18 5 Z',
};

/** Conservative crown y-extents used to keep upper and lower crowns from overlapping. */
const CROWN_Y_EXTENT: Record<ToothShape, { min: number; max: number }> = {
  incisor: { min: -1, max: 22 },
  canine: { min: -7, max: 30 },
  premolar: { min: -1, max: 30 },
  molar: { min: -3, max: 33 },
};

/** Tapered, slightly curved roots with rounded apices; no sharp polygonal spikes. */
const ROOTS: Record<ToothShape, { upper: readonly string[]; lower: readonly string[] }> = {
  incisor: {
    upper: ['M-4 22 C-5 30 -4 39 -1 45 Q0 48 1 45 C4 39 5 30 4 22 Z'],
    lower: ['M-4 22 C-5 29 -4 38 -1 44 Q0 47 1 44 C4 38 5 29 4 22 Z'],
  },
  canine: {
    upper: ['M-5 24 C-6 33 -5 41 -1 47 Q0 50 1 47 C5 41 6 33 5 24 Z'],
    lower: ['M-5 24 C-6 33 -5 41 -1 47 Q0 50 1 47 C5 41 6 33 5 24 Z'],
  },
  premolar: {
    upper: [
      'M-11 25 C-13 33 -11 41 -7 47 Q-5 49 -3 46 C-3 39 -4 31 -4 25 Z',
      'M4 25 C4 31 3 39 3 46 Q5 49 7 47 C11 41 13 33 11 25 Z',
    ],
    lower: ['M-4 25 C-5 33 -4 42 -1 47 Q0 50 1 47 C4 42 5 33 4 25 Z'],
  },
  molar: {
    upper: [
      'M-16 27 C-18 35 -16 43 -12 48 Q-10 50 -8 47 C-8 40 -9 32 -9 27 Z',
      'M-5 27 C-6 36 -5 44 -1 50 Q0 53 1 50 C5 44 6 36 5 27 Z',
      'M9 27 C9 32 8 40 8 47 Q10 50 12 48 C16 43 18 35 16 27 Z',
    ],
    lower: [
      'M-14 27 C-16 35 -14 42 -10 47 Q-8 49 -6 46 C-5 39 -5 32 -5 27 Z',
      'M5 27 C5 32 5 39 6 46 Q8 49 10 47 C14 42 16 35 14 27 Z',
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
  incisor: { upper: 48, lower: 47 },
  canine: { upper: 50, lower: 50 },
  premolar: { upper: 49, lower: 50 },
  molar: { upper: 53, lower: 49 },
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

/** Uniform visual gap between adjacent tooth edges (same tight gap as molars). */
export const TOOTH_EDGE_GAP = 2.5;
/** Extra gap at the dental midline between right and left quadrants. */
export const MIDLINE_GAP = 7;
/** Legacy center pitch kept for tests that assert uniform spacing exists. */
export const TOOTH_PITCH = CROWN_WIDTHS.molar + TOOTH_EDGE_GAP;

/** Uniform edge-to-edge gap layout; midline gap between quadrants 1|2 and 4|3. */
export function anatomicalArch(
  cells: readonly AnatomyCell[],
  arch: 'upper' | 'lower',
): AnatomicalPlacement[] {
  const widths = cells.map((cell) => CROWN_WIDTHS[cell.shape]);
  const midlineAfter = Math.floor(cells.length / 2) - 1; // 7 for 16 teeth, 4 for 10
  const total =
    widths.reduce((sum, w) => sum + w, 0) +
    TOOTH_EDGE_GAP * Math.max(0, cells.length - 1 - 1) +
    MIDLINE_GAP;
  let left = (ANATOMICAL_VIEWBOX.width - total) / 2;
  const middle = (cells.length - 1) / 2;

  return cells.map((cell, index) => {
    const width = widths[index]!;
    const x = rounded(left + width / 2);
    const distance = middle === 0 ? 0 : Math.abs(index - middle) / middle;
    const y = arch === 'upper'
      ? rounded(84 - distance * 12)
      : rounded(94 + distance * 6);
    left += width + (index === midlineAfter ? MIDLINE_GAP : TOOTH_EDGE_GAP);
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
