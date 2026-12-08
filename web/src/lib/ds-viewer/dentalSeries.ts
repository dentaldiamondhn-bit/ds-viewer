/** Legacy `C:\DS Viewer` dental series definitions. */

/** A legacy series mount template and its `SAlignment` code. */
export type DentalSeries = {
  readonly key: string;
  readonly label: string;
  /** Legacy `SAlignment` integer saved to `dental_studies.s_alignment`. */
  readonly sAlignment: number;
  readonly slots: readonly number[]; // one entry per mount slot (index = slot)
  readonly cols: number;
  readonly rows: number;
};

/** Normalized mount geometry (0..1000) for each legacy series. */
export const DENTAL_SERIES: readonly DentalSeries[] = [
  {
    key: '18',
    label: '18 imágenes (FMX)',
    sAlignment: 18,
    cols: 6,
    rows: 3,
    slots: Array.from({ length: 18 }, (_, i) => i),
  },
  {
    key: '15',
    label: '15 imágenes (FMX)',
    sAlignment: 15,
    cols: 5,
    rows: 3,
    slots: Array.from({ length: 15 }, (_, i) => i),
  },
  {
    key: '2 * 2',
    label: '2 filas, 2 columnas',
    sAlignment: 4,
    cols: 2,
    rows: 2,
    slots: [0, 1, 2, 3],
  },
  {
    key: '1 * 2',
    label: '1 fila, 2 columnas',
    sAlignment: 2,
    cols: 2,
    rows: 1,
    slots: [0, 1],
  },
  {
    key: '4 * 5',
    label: '4 filas, 5 columnas',
    sAlignment: 20,
    cols: 5,
    rows: 4,
    slots: Array.from({ length: 20 }, (_, i) => i),
  },
  {
    key: '4 + 1',
    label: '1 superior, 4 inferiores',
    sAlignment: 5,
    cols: 4,
    rows: 2,
    // One large upper slot spanning all columns, then 4 slots below.
    slots: [0, 1, 2, 3, 4],
  },
  {
    key: 'Edo-FMX',
    label: 'Edo-FMX (+ cruz)',
    sAlignment: 7,
    cols: 6,
    rows: 3,
    // 2 left horizontal + 2 vertical center + 2 right horizontal = 6 slots.
    slots: [0, 1, 2, 3, 4, 5],
  },
  {
    key: '4-BWW',
    label: '4-BWW (aletas posteriores)',
    sAlignment: 6,
    cols: 4,
    rows: 1,
    // 2 left bitewings + center gap + 2 right bitewings = 4 films.
    slots: [0, 1, 2, 3],
  },
];

export function findSeries(sAlignment: number): DentalSeries | undefined {
  return DENTAL_SERIES.find((s) => s.sAlignment === sAlignment);
}

export function seriesLabel(sAlignment: number): string {
  const s = findSeries(sAlignment);
  return s ? s.label : `SAlignment ${sAlignment}`;
}
