/** Cross-hair matrix data shared by the anatomical arch and the clickable checkboxes. */

import type { ToothNotation } from '../../lib/ds-viewer/notation.ts';
import {
  quadrantLabels,
  quadrantTeeth,
  toothShape,
  type QuadrantId,
  type ToothShape,
} from './odontogramGrid.ts';
import { PRIMARY_TEETH, primaryLabel } from './primaryTeeth.ts';

export type MatrixDentition = 'permanent' | 'deciduous';
export type MatrixArch = 'upper' | 'lower';
export type MatrixSide = 'R' | 'L';

export interface MatrixCell {
  /** Stable sync key: Universal number for permanent, Universal letter for primary. */
  key: string;
  label: string;
  side: MatrixSide;
  row: MatrixArch;
  column: number;
  shape: ToothShape;
}

export interface QuadrantMatrix {
  columns: 5 | 8;
  upper: readonly MatrixCell[];
  lower: readonly MatrixCell[];
}

function permanentCells(notation: ToothNotation, arch: MatrixArch): MatrixCell[] {
  const teeth = quadrantTeeth();
  const labels = quadrantLabels(notation);
  const quadrants: readonly QuadrantId[] = arch === 'upper' ? ['ur', 'ul'] : ['lr', 'll'];

  return quadrants.flatMap((quadrant, quadrantIndex) =>
    teeth[quadrant].map((tooth, index) => ({
      key: String(tooth),
      label: labels[quadrant][index]!,
      side: quadrantIndex === 0 ? 'R' : 'L',
      row: arch,
      column: quadrantIndex * 8 + index,
      shape: toothShape(tooth),
    })),
  );
}

function deciduousCells(notation: ToothNotation, arch: MatrixArch): MatrixCell[] {
  return PRIMARY_TEETH.filter(tooth => tooth.arch === arch).map((tooth, index) => ({
    key: tooth.key,
    label: primaryLabel(tooth, notation),
    side: tooth.side,
    row: arch,
    column: index,
    shape: tooth.position <= 2 ? 'incisor' : tooth.position === 3 ? 'canine' : 'molar',
  }));
}

/** Screen order is R half then L half for both arches, with one stable key per tooth. */
export function quadrantMatrix(notation: ToothNotation, dentition: MatrixDentition): QuadrantMatrix {
  if (dentition === 'deciduous') {
    return {
      columns: 5,
      upper: deciduousCells(notation, 'upper'),
      lower: deciduousCells(notation, 'lower'),
    };
  }
  return {
    columns: 8,
    upper: permanentCells(notation, 'upper'),
    lower: permanentCells(notation, 'lower'),
  };
}
