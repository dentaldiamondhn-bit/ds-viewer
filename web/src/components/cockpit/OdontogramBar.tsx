'use client';

import { useEffect, useMemo, useState } from 'react';
import { formatTooth, type ToothNotation } from '../../lib/ds-viewer/notation.ts';
import {
  decodeTLocation,
  encodeTLocation,
  type Dentition,
} from '../../lib/ds-viewer/tlocation.ts';
import { displayTeeth } from '../teeth/Odontogram.teeth.ts';

export interface OdontogramBarProps {
  tLocationRaw: string;
  dentition: Dentition;
  notation: ToothNotation;
  onNotationChange: (notation: ToothNotation) => void;
  onCommit: (raw: string) => void;
}

// Screen order: R side 8-1, L side 1-8. Internal storage remains Universal.
const UPPER_LEFT = [8, 7, 6, 5, 4, 3, 2, 1];
const UPPER_RIGHT = [9, 10, 11, 12, 13, 14, 15, 16];
const LOWER_LEFT = [32, 31, 30, 29, 28, 27, 26, 25];
const LOWER_RIGHT = [17, 18, 19, 20, 21, 22, 23, 24];

/** Wide tooth-selection bar: CH/FDI/Universal display over 33-char storage. */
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
  const labels = useMemo(
    () => new Map(displayTeeth(tLocationRaw, notation).map(tooth => [tooth.tooth, tooth.label])),
    [tLocationRaw, notation],
  );

  function toggle(tooth: number) {
    if (readOnly) return;
    const teeth = selected.has(tooth)
      ? selection.teeth.filter(value => value !== tooth)
      : [...selection.teeth, tooth].sort((a, b) => a - b);
    onCommit(encodeTLocation({ ...selection, teeth }));
  }

  return (
    <section className="ds-glass rounded-2xl p-3 sm:p-4" aria-label="Odontogram">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-clinical-ink">Odontogram</h2>
          <p className="ds-floating-label">CH · R/L · Permanent / Deciduous</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="ds-rim inline-flex rounded-lg p-0.5" role="group" aria-label="Tooth notation">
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
          <select
            aria-label="Dentition"
            value={dentitionChoice}
            onChange={event => setDentitionChoice(event.target.value as Dentition)}
            className="ds-rim rounded-lg bg-clinical-surface/60 px-2 py-1 text-xs text-clinical-ink outline-none focus:border-clinical-accent"
          >
            <option value="permanent">Permanent</option>
            <option value="legacy-deciduous">Deciduous</option>
          </select>
        </div>
      </div>

      {readOnly ? (
        <div className="ds-rim mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-clinical-surface/60 p-3">
          <span className="text-xs text-clinical-muted">Legacy raw value (read-only):</span>
          <code className="break-all rounded bg-clinical-canvas/70 px-2 py-1 font-mono text-sm text-clinical-ink">
            {tLocationRaw}
          </code>
        </div>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <div className="mx-auto max-w-3xl space-y-1">
            <MarkerRow />
            <ToothRow teeth={UPPER_LEFT} />
            <ToothRow teeth={UPPER_RIGHT} />
            <div className="flex items-center gap-2 py-0.5" aria-hidden="true">
              <span className="h-px flex-1 bg-clinical-rim/40" />
              <span className="ds-floating-label text-[0.6rem] uppercase">Occlusal</span>
              <span className="h-px flex-1 bg-clinical-rim/40" />
            </div>
            <ToothRow teeth={LOWER_LEFT} />
            <ToothRow teeth={LOWER_RIGHT} />
            <MarkerRow />
          </div>
        </div>
      )}
    </section>
  );

  function MarkerRow() {
    return (
      <div className="ds-floating-label flex justify-between px-1 text-[0.6rem] font-semibold">
        <span>R</span>
        <span>L</span>
      </div>
    );
  }

  function ToothRow({ teeth }: { teeth: readonly number[] }) {
    return (
      <div className="grid grid-cols-8 gap-1">
        {teeth.map(tooth => {
          const isSelected = selected.has(tooth);
          return (
            <button
              key={tooth}
              type="button"
              onClick={() => toggle(tooth)}
              aria-label={`Tooth ${formatTooth(tooth, notation)} (Universal ${tooth})`}
              aria-pressed={isSelected}
              className={`flex h-8 items-center justify-center rounded-md border text-[0.65rem] font-medium tabular-nums outline-none transition focus-visible:ring-2 focus-visible:ring-clinical-accent ${
                isSelected
                  ? 'border-clinical-accent bg-clinical-accent/20 text-clinical-ink'
                  : 'border-clinical-rim/40 bg-clinical-surface/40 text-clinical-muted hover:border-clinical-accent hover:text-clinical-ink'
              }`}
            >
              {labels.get(tooth) ?? formatTooth(tooth, notation)}
            </button>
          );
        })}
      </div>
    );
  }
}
