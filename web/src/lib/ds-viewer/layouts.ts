/**
 * SAlignment layout templates. Exact geometry is defined only for the six
 * observed codes. `7` ("+") and every unknown code use a deterministic
 * responsive grid with no assumed anatomical slot geometry.
 */

export type LayoutKind = 'grid' | 'split' | 'fmx' | 'responsive';

export interface FmxSlot {
  pos: number;
  teeth: readonly number[];
  label: string;
}

export interface LayoutDefinition {
  code: number;
  kind: LayoutKind;
  rows: number;
  cols: number;
  slots: number;
  label: string;
  fmxSlots?: readonly FmxSlot[];
}

/** Verified FMX slot -> Universal tooth groups (spec section 2.2). */
export const FMX_SLOTS: readonly FmxSlot[] = [
  { pos: 0,  teeth: [6, 7],                    label: 'Canino/lateral superior derecho' },
  { pos: 1,  teeth: [8, 9],                    label: 'Incisivos centrales superiores' },
  { pos: 2,  teeth: [10, 11],                  label: 'Lateral/canino superior izquierdo' },
  { pos: 3,  teeth: [27, 26],                  label: 'Canino/lateral inferior derecho' },
  { pos: 4,  teeth: [25, 24],                  label: 'Incisivos centrales inferiores' },
  { pos: 5,  teeth: [23, 22],                  label: 'Lateral/canino inferior izquierdo' },
  { pos: 6,  teeth: [1, 2, 3],                 label: 'Molares superiores derechos' },
  { pos: 7,  teeth: [4, 5],                    label: 'Premolares superiores derechos' },
  { pos: 8,  teeth: [12, 13],                  label: 'Premolares superiores izquierdos' },
  { pos: 9,  teeth: [14, 15, 16],              label: 'Molares superiores izquierdos' },
  { pos: 10, teeth: [32, 31, 30],              label: 'Molares inferiores derechos (inferido)' },
  { pos: 11, teeth: [29, 28],                  label: 'Premolares inferiores derechos' },
  { pos: 12, teeth: [21, 20],                  label: 'Premolares inferiores izquierdos' },
  { pos: 13, teeth: [19, 18, 17],              label: 'Molares inferiores izquierdos' },
  { pos: 14, teeth: [1, 2, 3, 32, 31, 30],     label: 'Aleta de mordida molar derecha' },
  { pos: 15, teeth: [4, 5, 29, 28],            label: 'Aleta de mordida premolar derecha' },
  { pos: 16, teeth: [12, 13, 21, 20],          label: 'Aleta de mordida premolar izquierda' },
  { pos: 17, teeth: [14, 15, 16, 19, 18, 17],  label: 'Aleta de mordida molar izquierda' },
];

const EXACT_LAYOUTS: ReadonlyMap<number, LayoutDefinition> = new Map([
  [2,  { code: 2,  kind: 'grid', rows: 1, cols: 2,  slots: 2,  label: '1 fila, 2 columnas' }],
  [4,  { code: 4,  kind: 'grid', rows: 2, cols: 2,  slots: 4,  label: '2 filas, 2 columnas' }],
  [5,  { code: 5,  kind: 'split', rows: 2, cols: 4, slots: 5,  label: '1 superior, 4 inferiores' }],
  [6,  { code: 6,  kind: 'grid', rows: 1, cols: 4,  slots: 4,  label: '1 fila, 4 columnas' }],
  [18, { code: 18, kind: 'fmx', rows: 3, cols: 6,  slots: 18, label: '18 imágenes', fmxSlots: FMX_SLOTS }],
  [20, { code: 20, kind: 'grid', rows: 4, cols: 5,  slots: 20, label: '4 filas, 5 columnas' }],
]);

export function resolveLayout(code: number | null | undefined): LayoutDefinition {
  const exact = code == null ? undefined : EXACT_LAYOUTS.get(code);
  if (exact) return exact;
  return {
    code: code ?? -1,
    kind: 'responsive',
    rows: 0,
    cols: 0,
    slots: 0,
    label: code === 7 ? '+' : 'Diseño desconocido',
  };
}

export interface SortableImage {
  IArrayPos: number | null;
  ImageDate: string | null;
  ImageID: number;
}

/** Deterministic order for the `+` / unknown fallback grid. */
export function compareImageSlots(a: SortableImage, b: SortableImage): number {
  const ap = a.IArrayPos ?? Number.MAX_SAFE_INTEGER;
  const bp = b.IArrayPos ?? Number.MAX_SAFE_INTEGER;
  if (ap !== bp) return ap - bp;
  const ad = a.ImageDate ?? '';
  const bd = b.ImageDate ?? '';
  if (ad !== bd) return ad < bd ? -1 : 1;
  return a.ImageID - b.ImageID;
}

export interface ImageSlot<T extends SortableImage> {
  slot: number;
  images: T[];
}

/**
 * Group images into render slots. Images sharing IArrayPos stack into one slot
 * (retakes); rows with no slot index are placed in date order after indexed
 * images. Exact templates keep their IArrayPos; fallback grids renumber from 0.
 */
export function groupBySlot<T extends SortableImage>(
  images: readonly T[],
  layout: LayoutDefinition,
): ImageSlot<T>[] {
  const sorted = [...images].sort(compareImageSlots);
  const groups = new Map<number, T[]>();
  let nextFree = 0;

  for (const image of sorted) {
    let slot = image.IArrayPos;
    if (slot == null || (layout.kind !== 'responsive' && slot < 0)) {
      while (groups.has(nextFree)) nextFree++;
      slot = nextFree;
    }
    if (layout.kind === 'responsive') {
      slot = groups.size;
    }
    const bucket = groups.get(slot);
    if (bucket) bucket.push(image);
    else groups.set(slot, [image]);
  }

  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([slot, bucket]) => ({ slot, images: bucket }));
}
