'use client';

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { formatTooth, type ToothNotation } from '../../lib/ds-viewer/notation.ts';
import {
  decodeTLocation,
  encodeTLocation,
  type Dentition,
} from '../../lib/ds-viewer/tlocation.ts';
import {
  ODONTOGRAM_BAR_CLASSES,
  ODONTOGRAM_PARTS_CLASSES,
} from './layoutClasses.ts';
import {
  quadrantLabels,
  quadrantTeeth,
  toothShape,
  type QuadrantId,
  type ToothShape,
} from './odontogramGrid.ts';
import { ODONTOGRAM_QUADRANTS } from './odontogramQuadrants.ts';

export interface OdontogramBarProps {
  tLocationRaw: string;
  dentition: Dentition;
  notation: ToothNotation;
  onNotationChange: (notation: ToothNotation) => void;
  onCommit: (raw: string) => void;
}

const QUADRANT_TEETH = quadrantTeeth();
const QUADRANT_ORDER = ODONTOGRAM_QUADRANTS.map(quadrant => quadrant.id as QuadrantId);

const UPPER_ARCH = [...QUADRANT_TEETH.ur, ...QUADRANT_TEETH.ul];
const LOWER_ARCH = [...QUADRANT_TEETH.lr, ...QUADRANT_TEETH.ll];

const CROWN_PATHS: Record<ToothShape, string> = {
  incisor: 'M2 3 H12 L11 15 Q7 19 3 15 Z',
  canine: 'M7 2 L12 7 L10 15 Q7 19 4 15 L2 7 Z',
  premolar: 'M2 4 Q7 1 12 4 L11 15 Q7 19 3 15 Z',
  molar: 'M2 3 Q7 0 12 3 L12 14 Q7 19 2 14 Z',
};

/** Compact three-part odontogram: arch SVG, labelled crosshair grid and dentition radios. */
export default function OdontogramBar({
  tLocationRaw,
  dentition,
  notation,
  onNotationChange,
  onCommit,
}: OdontogramBarProps) {
  const [dentitionChoice, setDentitionChoice] = useState<Dentition>(dentition);

  useEffect(() => {
    setDentitionChoice(dentition);
  }, [dentition, tLocationRaw]);

  const selection = decodeTLocation(tLocationRaw);
  const readOnly = selection.dentition === 'legacy-deciduous'
    || dentitionChoice === 'legacy-deciduous';
  const selected = useMemo(() => new Set(selection.teeth), [tLocationRaw]);
  const labels = useMemo(() => quadrantLabels(notation), [notation]);

  function toggle(tooth: number) {
    if (readOnly) return;
    const teeth = selected.has(tooth)
      ? selection.teeth.filter(value => value !== tooth)
      : [...selection.teeth, tooth].sort((a, b) => a - b);
    onCommit(encodeTLocation({ ...selection, teeth }));
  }

  function handleToothKey(event: KeyboardEvent<SVGGElement>, tooth: number) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle(tooth);
    }
  }

  return (
    <section className={ODONTOGRAM_BAR_CLASSES} aria-label="Odontogram">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h2 className="text-sm font-semibold text-clinical-ink">Odontogram</h2>
          <p className="ds-floating-label">CH · R/L · Permanent / Deciduous</p>
        </div>
        <div
          className="ds-rim inline-flex rounded-lg p-0.5"
          role="group"
          aria-label="Tooth notation"
        >
          {(['ch', 'fdi', 'universal'] as const).map(option => (
            <button
              key={option}
              type="button"
              onClick={() => onNotationChange(option)}
              aria-pressed={notation === option}
              className={`rounded-md px-2 py-1 text-[0.65rem] font-medium uppercase outline-none transition focus-visible:ring-2 focus-visible:ring-clinical-accent ${
                notation === option
                  ? 'bg-clinical-accent/20 text-clinical-ink'
                  : 'text-clinical-muted hover:text-clinical-ink'
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <div className={`mt-2 ${ODONTOGRAM_PARTS_CLASSES}`}>
        <svg
          viewBox="0 0 256 112"
          className="h-[112px] min-w-0 rounded-xl bg-clinical-surface/40"
          role="group"
          aria-label="Tooth arch"
        >
          <line
            x1="128"
            y1="8"
            x2="128"
            y2="104"
            className="stroke-clinical-rim/40"
            strokeDasharray="2 3"
          />
          {UPPER_ARCH.map((tooth, index) => {
            const isSelected = selected.has(tooth);
            const x = 8 + index * 15;
            const y = 22 + (8 - Math.abs(index - 7.5)) * 1.2;
            const shape = toothShape(tooth);
            return (
              <g
                key={tooth}
                role="button"
                tabIndex={readOnly ? -1 : 0}
                aria-label={`Tooth ${formatTooth(tooth, notation)} (Universal ${tooth})`}
                aria-pressed={isSelected}
                onClick={() => toggle(tooth)}
                onKeyDown={event => handleToothKey(event, tooth)}
                className="cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-clinical-accent"
              >
                <path
                  d={CROWN_PATHS[shape]}
                  transform={`translate(${x} ${y})`}
                  fill={isSelected ? 'var(--clinical-accent, #38bdf8)' : 'transparent'}
                  fillOpacity={isSelected ? 0.45 : 1}
                  stroke={isSelected ? 'var(--clinical-accent, #38bdf8)' : 'currentColor'}
                  strokeWidth="1.2"
                  className="text-clinical-muted"
                />
              </g>
            );
          })}
          {LOWER_ARCH.map((tooth, index) => {
            const isSelected = selected.has(tooth);
            const x = 8 + index * 15;
            const y = 70 - (8 - Math.abs(index - 7.5)) * 1.2;
            const shape = toothShape(tooth);
            return (
              <g
                key={tooth}
                role="button"
                tabIndex={readOnly ? -1 : 0}
                aria-label={`Tooth ${formatTooth(tooth, notation)} (Universal ${tooth})`}
                aria-pressed={isSelected}
                onClick={() => toggle(tooth)}
                onKeyDown={event => handleToothKey(event, tooth)}
                className="cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-clinical-accent"
              >
                <path
                  d={CROWN_PATHS[shape]}
                  transform={`translate(${x} ${y})`}
                  fill={isSelected ? 'var(--clinical-accent, #38bdf8)' : 'transparent'}
                  fillOpacity={isSelected ? 0.45 : 1}
                  stroke={isSelected ? 'var(--clinical-accent, #38bdf8)' : 'currentColor'}
                  strokeWidth="1.2"
                  className="text-clinical-muted"
                />
              </g>
            );
          })}
        </svg>

        <div className="min-w-0" role="group" aria-label="Tooth number grid">
          <div className="grid gap-1">
            {QUADRANT_ORDER.map((quadrant, rowIndex) => {
              const side = quadrant.endsWith('r') ? 'R' : 'L';
              return (
                <div
                  key={quadrant}
                  className={`grid grid-cols-[1rem_minmax(10rem,1fr)_1rem] items-center gap-1 ${
                    rowIndex === 2 ? 'border-t border-clinical-rim/40 pt-1' : ''
                  }`}
                >
                  <span
                    className={`text-center text-[0.6rem] font-bold ${
                      side === 'R' ? 'text-clinical-accent' : 'text-clinical-muted'
                    }`}
                  >
                    {side === 'R' ? 'R' : ''}
                  </span>
                  <div className="relative grid grid-cols-8 gap-0.5">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-clinical-rim/30"
                    />
                    {labels[quadrant].map((label, column) => {
                      const tooth = QUADRANT_TEETH[quadrant][column]!;
                      const isSelected = selected.has(tooth);
                      return (
                        <button
                          key={tooth}
                          type="button"
                          onClick={() => toggle(tooth)}
                          aria-label={`Tooth ${label} (Universal ${tooth})`}
                          aria-pressed={isSelected}
                          className={`relative h-6 rounded border text-[0.58rem] font-medium tabular-nums outline-none transition focus-visible:ring-2 focus-visible:ring-clinical-accent ${
                            isSelected
                              ? 'border-clinical-accent bg-clinical-accent/20 text-clinical-ink'
                              : 'border-clinical-rim/40 bg-clinical-surface/50 text-clinical-muted hover:border-clinical-accent hover:text-clinical-ink'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  <span
                    className={`text-center text-[0.6rem] font-bold ${
                      side === 'L' ? 'text-clinical-accent' : 'text-clinical-muted'
                    }`}
                  >
                    {side === 'L' ? 'L' : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <fieldset className="flex flex-col gap-1 px-1">
          <legend className="ds-floating-label">Dentition</legend>
          {(['permanent', 'legacy-deciduous'] as const).map(value => (
            <label
              key={value}
              className="flex items-center gap-1.5 whitespace-nowrap text-xs text-clinical-ink"
            >
              <input
                type="radio"
                name="odontogram-dentition"
                value={value}
                checked={dentitionChoice === value}
                onChange={() => setDentitionChoice(value)}
                className="accent-clinical-accent"
              />
              {value === 'permanent' ? 'Permanent' : 'Deciduous'}
            </label>
          ))}
        </fieldset>
      </div>

      {readOnly && (
        <div className="ds-rim mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-clinical-surface/60 p-2">
          <span className="text-xs text-clinical-muted">Legacy raw value (read-only):</span>
          <code className="break-all rounded bg-clinical-canvas/70 px-2 py-1 font-mono text-sm text-clinical-ink">
            {tLocationRaw}
          </code>
        </div>
      )}
    </section>
  );
}
