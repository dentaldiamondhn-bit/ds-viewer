'use client';

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import type { ToothNotation } from '../../lib/ds-viewer/notation.ts';
import {
  decodeTLocation,
  encodeTLocation,
  type Dentition,
} from '../../lib/ds-viewer/tlocation.ts';
import {
  ODONTOGRAM_ARCH_CLASSES,
  ODONTOGRAM_BAR_CLASSES,
  ODONTOGRAM_DENTITION_CLASSES,
  ODONTOGRAM_MATRIX_CLASSES,
  ODONTOGRAM_PARTS_CLASSES,
} from './layoutClasses.ts';
import {
  ANATOMICAL_VIEWBOX,
  anatomicalArch,
  type AnatomicalPlacement,
} from './odontogramAnatomy.ts';
import {
  quadrantMatrix,
  type MatrixCell,
} from './quadrantMatrix.ts';

export interface OdontogramBarProps {
  tLocationRaw: string;
  dentition: Dentition;
  notation: ToothNotation;
  onNotationChange: (notation: ToothNotation) => void;
  onCommit: (raw: string) => void;
}

const NOTATIONS = ['ch', 'fdi', 'universal'] as const;
const NOTATION_LABELS: Record<ToothNotation, string> = {
  ch: 'CH',
  fdi: 'FDI',
  universal: 'UNIVERSAL',
};
const DENTITIONS = ['permanent', 'legacy-deciduous'] as const;
const GRID_COLUMNS = { 5: 'grid-cols-5', 8: 'grid-cols-8' } as const;

interface SyncHandlers {
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
}

interface NumberRowProps {
  cells: readonly MatrixCell[];
  label: string;
  columns: 5 | 8;
  handlers: (key: string) => SyncHandlers;
}

interface CheckboxRowProps extends NumberRowProps {
  selected: ReadonlySet<string>;
  hovered: string | null;
  readOnly: boolean;
  onToggle: (key: string) => void;
}

function checkboxClasses(isSelected: boolean, isHovered: boolean, readOnly: boolean): string {
  const base = 'grid h-6 w-full place-items-center rounded-md border text-[0.6rem] font-bold outline-none transition focus-visible:ring-2 focus-visible:ring-clinical-accent';
  if (readOnly) return `${base} border-clinical-rim/40 bg-clinical-surface/50 text-transparent`;
  if (isSelected) return `${base} border-clinical-accent bg-clinical-accent/20 text-clinical-accent`;
  if (isHovered) return `${base} border-amber-500 bg-amber-300/20 text-amber-600`;
  return `${base} border-clinical-rim/40 bg-clinical-surface/50 text-transparent hover:border-amber-500`;
}

/** Kept at module scope so hover/focus updates update props instead of remounting cells. */
function NumberRow({ cells, label, columns, handlers }: NumberRowProps) {
  return (
    <div aria-label={label} className={`grid ${GRID_COLUMNS[columns]} gap-1`}>
      {cells.map(cell => (
        <span
          key={cell.key}
          className="text-center text-[0.6rem] font-semibold tabular-nums text-clinical-muted"
          {...handlers(cell.key)}
        >
          {cell.label}
        </span>
      ))}
    </div>
  );
}

function CheckboxRow({
  cells,
  label,
  columns,
  selected,
  hovered,
  readOnly,
  handlers,
  onToggle,
}: CheckboxRowProps) {
  return (
    <div aria-label={label} className={`grid ${GRID_COLUMNS[columns]} gap-1`}>
      {cells.map(cell => {
        const isSelected = selected.has(cell.key);
        return (
          <button
            key={cell.key}
            type="button"
            data-tooth={cell.key}
            aria-label={`Toggle tooth ${cell.label} (${cell.key})`}
            aria-pressed={isSelected}
            aria-disabled={readOnly || undefined}
            tabIndex={readOnly ? -1 : 0}
            onClick={() => onToggle(cell.key)}
            {...handlers(cell.key)}
            className={checkboxClasses(isSelected, hovered === cell.key, readOnly)}
          >
            <span aria-hidden="true">✓</span>
          </button>
        );
      })}
    </div>
  );
}

/** Full-width odontogram: anatomical arch, synced cross-hair matrix and dentition radios. */
export default function OdontogramBar({
  tLocationRaw,
  dentition,
  notation,
  onNotationChange,
  onCommit,
}: OdontogramBarProps) {
  const [dentitionChoice, setDentitionChoice] = useState<Dentition>(dentition);
  const [hovered, setHovered] = useState<string | null>(null);

  useEffect(() => {
    setDentitionChoice(dentition);
  }, [dentition]);

  const matrixDentition = dentitionChoice === 'legacy-deciduous' ? 'deciduous' : 'permanent';
  const matrix = useMemo(
    () => quadrantMatrix(notation, matrixDentition),
    [notation, matrixDentition],
  );
  const upperArch = useMemo(() => anatomicalArch(matrix.upper, 'upper'), [matrix]);
  const lowerArch = useMemo(() => anatomicalArch(matrix.lower, 'lower'), [matrix]);
  const selection = useMemo(() => decodeTLocation(tLocationRaw), [tLocationRaw]);
  const readOnly = selection.dentition === 'legacy-deciduous' || matrixDentition === 'deciduous';
  const selected = useMemo(
    () => new Set(matrixDentition === 'permanent' ? selection.teeth.map(String) : []),
    [matrixDentition, selection],
  );
  const labelByKey = useMemo(
    () => new Map([...matrix.upper, ...matrix.lower].map(cell => [cell.key, cell.label])),
    [matrix],
  );

  function syncHandlers(key: string): SyncHandlers {
    return {
      onMouseEnter: () => setHovered(key),
      onMouseLeave: () => setHovered(current => (current === key ? null : current)),
      onFocus: () => setHovered(key),
      onBlur: () => setHovered(current => (current === key ? null : current)),
    };
  }

  function toggle(key: string) {
    if (readOnly) return;
    const tooth = Number(key);
    if (!Number.isInteger(tooth)) return;
    const teeth = selected.has(key)
      ? selection.teeth.filter(value => value !== tooth)
      : [...selection.teeth, tooth].sort((a, b) => a - b);
    onCommit(encodeTLocation({ ...selection, teeth }));
  }

  function handleToothKey(event: KeyboardEvent<SVGGElement>, key: string) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle(key);
    }
  }

  function renderTooth(placement: AnatomicalPlacement) {
    const isSelected = selected.has(placement.key);
    const isHovered = !readOnly && hovered === placement.key;
    const stroke = isSelected ? '#0284c7' : isHovered ? '#f59e0b' : '#94a3b8';
    const crownFill = isSelected
      ? 'url(#ds-selected-enamel)'
      : isHovered
        ? 'url(#ds-hover-enamel)'
        : 'url(#ds-enamel)';
    const rootFill = isSelected
      ? 'url(#ds-selected-root)'
      : isHovered
        ? 'url(#ds-hover-root)'
        : 'url(#ds-root)';
    const strokeWidth = isSelected || isHovered ? 2 : 1.1;

    return (
      <g
        key={placement.key}
        role="button"
        tabIndex={readOnly ? -1 : 0}
        data-tooth={placement.key}
        aria-label={`Tooth ${labelByKey.get(placement.key)} (${placement.key})`}
        aria-pressed={isSelected}
        aria-disabled={readOnly || undefined}
        onClick={() => toggle(placement.key)}
        onKeyDown={event => handleToothKey(event, placement.key)}
        {...syncHandlers(placement.key)}
        className={readOnly ? 'cursor-default outline-none' : 'cursor-pointer outline-none focus-visible:opacity-80'}
      >
        <title>{`Tooth ${labelByKey.get(placement.key)} (${placement.key})`}</title>
        <g transform={placement.transform}>
          {placement.tooth.rootPaths.map((path, index) => (
            <path
              key={index}
              d={path}
              fill={rootFill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeLinejoin="round"
            />
          ))}
          <path
            d={placement.tooth.crownPath}
            fill={crownFill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M-7 20 Q0 24 7 20"
            fill="none"
            stroke={stroke}
            strokeOpacity="0.45"
            strokeWidth="0.8"
          />
        </g>
      </g>
    );
  }

  return (
    <section className={ODONTOGRAM_BAR_CLASSES} aria-label="Odontogram">
      <div className={ODONTOGRAM_PARTS_CLASSES}>
        <div className={ODONTOGRAM_ARCH_CLASSES}>
          <svg
            viewBox={`0 0 ${ANATOMICAL_VIEWBOX.width} ${ANATOMICAL_VIEWBOX.height}`}
            className="h-auto w-full rounded-xl bg-clinical-surface/40"
            role="group"
            aria-label="Tooth arch"
          >
            <defs>
              <linearGradient id="ds-enamel" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#dbeafe" />
              </linearGradient>
              <linearGradient id="ds-root" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#cbd5e1" />
                <stop offset="100%" stopColor="#94a3b8" />
              </linearGradient>
              <linearGradient id="ds-selected-enamel" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#bae6fd" />
                <stop offset="100%" stopColor="#0284c7" />
              </linearGradient>
              <linearGradient id="ds-selected-root" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7dd3fc" />
                <stop offset="100%" stopColor="#0369a1" />
              </linearGradient>
              <linearGradient id="ds-hover-enamel" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fef3c7" />
                <stop offset="100%" stopColor="#f59e0b" />
              </linearGradient>
              <linearGradient id="ds-hover-root" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fde68a" />
                <stop offset="100%" stopColor="#d97706" />
              </linearGradient>
            </defs>
            <line
              x1="320"
              y1="6"
              x2="320"
              y2="144"
              className="stroke-clinical-rim/20"
              strokeDasharray="2 5"
            />
            {upperArch.map(renderTooth)}
            {lowerArch.map(renderTooth)}
          </svg>
        </div>

        <div className={ODONTOGRAM_MATRIX_CLASSES} role="group" aria-label="Tooth number matrix">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-[0.12em] text-clinical-ink">
              {NOTATION_LABELS[notation]}
            </h2>
            <div
              className="ds-rim inline-flex shrink-0 rounded-lg p-0.5"
              role="group"
              aria-label="Tooth notation"
            >
              {NOTATIONS.map(option => (
                <button
                  key={option}
                  type="button"
                  onClick={() => onNotationChange(option)}
                  aria-pressed={notation === option}
                  className={`rounded-md px-2 py-0.5 text-[0.62rem] font-semibold uppercase outline-none transition focus-visible:ring-2 focus-visible:ring-clinical-accent ${
                    notation === option
                      ? 'bg-clinical-accent/20 text-clinical-ink'
                      : 'text-clinical-muted hover:text-clinical-ink'
                  }`}
                >
                  {NOTATION_LABELS[option]}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-[1rem_minmax(0,1fr)_1rem] items-stretch gap-2">
            <span className="flex items-center justify-center text-xs font-bold text-clinical-accent">
              R
            </span>
            <div className="relative min-w-0">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-clinical-rim/30"
              />
              <NumberRow
                cells={matrix.upper}
                label="Upper tooth numbers"
                columns={matrix.columns}
                handlers={syncHandlers}
              />
              <div className="mt-1">
                <CheckboxRow
                  cells={matrix.upper}
                  label="Upper tooth checkboxes"
                  columns={matrix.columns}
                  selected={selected}
                  hovered={hovered}
                  readOnly={readOnly}
                  handlers={syncHandlers}
                  onToggle={toggle}
                />
              </div>
              <div className="my-1.5 border-t border-clinical-rim/50" aria-hidden="true" />
              <CheckboxRow
                cells={matrix.lower}
                label="Lower tooth checkboxes"
                columns={matrix.columns}
                selected={selected}
                hovered={hovered}
                readOnly={readOnly}
                handlers={syncHandlers}
                onToggle={toggle}
              />
              <div className="mt-1">
                <NumberRow
                  cells={matrix.lower}
                  label="Lower tooth numbers"
                  columns={matrix.columns}
                  handlers={syncHandlers}
                />
              </div>
            </div>
            <span className="flex items-center justify-center text-xs font-bold text-clinical-accent">
              L
            </span>
          </div>
        </div>

        <fieldset className={ODONTOGRAM_DENTITION_CLASSES}>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-clinical-muted">
            Dentition
          </legend>
          <div className="flex flex-row gap-4 xl:flex-col xl:gap-2">
            {DENTITIONS.map(value => (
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
          </div>
        </fieldset>
      </div>

      {readOnly && (
        <div className="ds-rim mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-clinical-surface/60 p-2">
          <span className="text-xs text-clinical-muted">Legacy raw value (read-only):</span>
          <code className="break-all rounded bg-clinical-canvas/70 px-2 py-1 font-mono text-sm text-clinical-ink">
            {tLocationRaw}
          </code>
        </div>
      )}
    </section>
  );
}
