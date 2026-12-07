'use client';

import { useState } from 'react';
import { formatTooth, type ToothNotation } from '../../lib/ds-viewer/notation.ts';
import {
  decodeTLocation,
  encodeTLocation,
  PERMANENT_SLOTS,
} from '../../lib/ds-viewer/tlocation.ts';
import { displayTeeth } from './Odontogram.teeth.ts';

export interface OdontogramProps {
  tLocationRaw: string;
  notation: ToothNotation;
  onCommit: (raw: string, teeth: number[]) => void;
}

/**
 * The four screen quadrants, in the same order as the permanent bitstring:
 * UR 1-8, UL 9-16, LR 32-25, LL 24-17 (see tlocation.ts). Slices of
 * PERMANENT_SLOTS keep the cell order tied to the verified codec table.
 */
const QUADRANTS = [
  { id: 'ur', label: 'Upper right', teeth: PERMANENT_SLOTS.slice(1, 9) },
  { id: 'ul', label: 'Upper left', teeth: PERMANENT_SLOTS.slice(9, 17) },
  { id: 'lr', label: 'Lower right', teeth: PERMANENT_SLOTS.slice(17, 25) },
  { id: 'll', label: 'Lower left', teeth: PERMANENT_SLOTS.slice(25, 33) },
] as const;

/**
 * Tooth-selection editor for one image's TLocation bitstring. The notation
 * prop seeds the display toggle; toggling notation never touches the raw
 * bitstring, and only permanent selections can be edited.
 */
export default function Odontogram({ tLocationRaw, notation, onCommit }: OdontogramProps) {
  const [activeNotation, setActiveNotation] = useState<ToothNotation>(notation);

  const selection = decodeTLocation(tLocationRaw);
  const deciduous = selection.dentition === 'legacy-deciduous';
  const displayed = displayTeeth(tLocationRaw, activeNotation);
  const labels = new Map(displayed.map(tooth => [tooth.tooth, tooth.label] as const));

  function toggle(tooth: number) {
    if (deciduous) return;
    const teeth = labels.has(tooth)
      ? selection.teeth.filter(value => value !== tooth)
      : [...selection.teeth, tooth].sort((a, b) => a - b);
    onCommit(encodeTLocation({ ...selection, teeth }), teeth);
  }

  return (
    <section className="ds-glass rounded-2xl p-5 sm:p-6" aria-label="Odontograma">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-clinical-ink">Dientes</h2>
          <p className="ds-floating-label mt-0.5">
            {deciduous ? 'Selección deciduous heredada' : `${displayed.length} seleccionados`}
          </p>
        </div>
        <div className="ds-rim inline-flex rounded-lg p-0.5" role="group" aria-label="Notación dental">
          {(['ch', 'fdi', 'universal'] as const).map(option => (
            <button
              key={option}
              type="button"
              onClick={() => setActiveNotation(option)}
              aria-pressed={activeNotation === option}
              className={`rounded-md px-2.5 py-1 text-xs font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-clinical-accent ${
                activeNotation === option
                  ? 'bg-clinical-accent/20 text-clinical-ink'
                  : 'text-clinical-muted hover:text-clinical-ink'
              }`}
            >
              {option === 'universal' ? 'Universal' : option === 'fdi' ? 'FDI' : 'CH'}
            </button>
          ))}
        </div>
      </div>

      {deciduous ? (
        <div className="ds-rim mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-clinical-surface/60 p-4">
          <span className="text-sm text-clinical-muted">Legacy raw value (read-only):</span>
          <code className="break-all rounded bg-clinical-canvas/70 px-2 py-1 font-mono text-sm text-clinical-ink">
            {tLocationRaw}
          </code>
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
          {QUADRANTS.map(quadrant => (
            <div key={quadrant.id}>
              <p className="ds-floating-label mb-2">{quadrant.label}</p>
              <div className="grid grid-cols-4 gap-1">
                {quadrant.teeth.map(tooth => {
                  const selected = labels.has(tooth);
                  return (
                    <button
                      key={tooth}
                      type="button"
                      onClick={() => toggle(tooth)}
                      aria-label={`Tooth ${formatTooth(tooth, activeNotation)}`}
                      aria-pressed={selected}
                      className={`flex aspect-square items-center justify-center rounded-lg border text-xs font-medium tabular-nums outline-none transition focus-visible:ring-2 focus-visible:ring-clinical-accent ${
                        selected
                          ? 'border-clinical-accent bg-clinical-accent/20 text-clinical-ink'
                          : 'border-clinical-rim/40 bg-clinical-surface/40 text-clinical-muted hover:border-clinical-accent hover:text-clinical-ink'
                      }`}
                    >
                      {labels.get(tooth) ?? formatTooth(tooth, activeNotation)}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
