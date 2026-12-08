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
  ODONTOGRAM_MATRIX_10_CLASSES,
  ODONTOGRAM_MATRIX_16_CLASSES,
  ODONTOGRAM_MATRIX_CHECKBOX_CLASSES,
  ODONTOGRAM_MATRIX_LABEL_CLASSES,
  ODONTOGRAM_MATRIX_CLASSES,
  ODONTOGRAM_PARTS_CLASSES,
} from './layoutClasses.ts';
import {
  ANATOMICAL_VIEWBOX,
  ODONTOGRAM_PALETTE,
  ROOT_FILL_OPACITY,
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

interface SyncHandlers {
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
}

interface MatrixRowProps {
  cells: readonly MatrixCell[];
  label: string;
  rowClasses: string;
  midlineIndex: number;
  handlers: (key: string) => SyncHandlers;
}

interface CheckboxRowProps extends MatrixRowProps {
  selected: ReadonlySet<string>;
  hovered: string | null;
  readOnly: boolean;
  onToggle: (key: string) => void;
}

function checkboxClasses(isSelected: boolean, isHovered: boolean, readOnly: boolean): string {
  if (readOnly) return `${ODONTOGRAM_MATRIX_CHECKBOX_CLASSES} border-clinical-rim/40 bg-clinical-surface/50 text-transparent`;
  if (isSelected) return `${ODONTOGRAM_MATRIX_CHECKBOX_CLASSES} border-clinical-accent bg-clinical-accent/20 text-clinical-accent`;
  if (isHovered) return `${ODONTOGRAM_MATRIX_CHECKBOX_CLASSES} border-amber-500 bg-amber-300/20 text-amber-600`;
  return `${ODONTOGRAM_MATRIX_CHECKBOX_CLASSES} border-clinical-rim/40 bg-clinical-surface/50 text-transparent hover:border-amber-500`;
}

/** Kept at module scope so hover/focus updates update props instead of remounting cells. */
function NumberRow({ cells, label, rowClasses, midlineIndex, handlers }: MatrixRowProps) {
  return (
    <div aria-label={label} className={rowClasses}>
      {cells.map((cell, index) => (
        <span
          key={cell.key}
          className={`${ODONTOGRAM_MATRIX_LABEL_CLASSES} ${index === midlineIndex ? 'border-r border-clinical-rim/40' : ''}`}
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
  rowClasses,
  midlineIndex,
  selected,
  hovered,
  readOnly,
  handlers,
  onToggle,
}: CheckboxRowProps) {
  return (
    <div aria-label={label} className={rowClasses}>
      {cells.map((cell, index) => {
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
            className={`${checkboxClasses(isSelected, hovered === cell.key, readOnly)} ${index === midlineIndex ? 'border-r border-clinical-rim/40' : ''}`}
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
  const rowClasses = matrix.columns === 8
    ? ODONTOGRAM_MATRIX_16_CLASSES
    : ODONTOGRAM_MATRIX_10_CLASSES;
  const midlineIndex = matrix.columns - 1;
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
    const stroke = isSelected
      ? ODONTOGRAM_PALETTE.selectedOutline
      : isHovered
        ? ODONTOGRAM_PALETTE.hoverOutline
        : ODONTOGRAM_PALETTE.outline;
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
    const strokeWidth = isSelected || isHovered ? 1.8 : 0.9;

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
              fillOpacity={ROOT_FILL_OPACITY}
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
            d="M-7 19 Q0 23 7 19"
            fill="none"
            stroke={ODONTOGRAM_PALETTE.outline}
            strokeOpacity="0.35"
            strokeWidth="0.7"
          />
        </g>
      </g>
    );
  }

  return (
    <section className={ODONTOGRAM_BAR_CLASSES} aria-label="Odontograma">
      <div className={ODONTOGRAM_PARTS_CLASSES}>
        <div className={ODONTOGRAM_ARCH_CLASSES}>
          <svg
            viewBox={`0 0 ${ANATOMICAL_VIEWBOX.width} ${ANATOMICAL_VIEWBOX.height}`}
            className="h-auto max-h-[96px] w-full rounded-xl"
            role="group"
            aria-label="Arcada dental"
          >
            <defs>
              <linearGradient id="ds-enamel" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ODONTOGRAM_PALETTE.enamel} />
                <stop offset="100%" stopColor={ODONTOGRAM_PALETTE.enamelShade} />
              </linearGradient>
              <linearGradient id="ds-root" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ODONTOGRAM_PALETTE.root} />
                <stop offset="100%" stopColor={ODONTOGRAM_PALETTE.rootShade} />
              </linearGradient>
              <linearGradient id="ds-selected-enamel" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ODONTOGRAM_PALETTE.selectedEnamel} />
                <stop offset="100%" stopColor={ODONTOGRAM_PALETTE.selectedRoot} />
              </linearGradient>
              <linearGradient id="ds-selected-root" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ODONTOGRAM_PALETTE.selectedRoot} />
                <stop offset="100%" stopColor={ODONTOGRAM_PALETTE.selectedEnamel} />
              </linearGradient>
              <linearGradient id="ds-hover-enamel" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ODONTOGRAM_PALETTE.hoverEnamel} />
                <stop offset="100%" stopColor={ODONTOGRAM_PALETTE.hoverRoot} />
              </linearGradient>
              <linearGradient id="ds-hover-root" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ODONTOGRAM_PALETTE.hoverRoot} />
                <stop offset="100%" stopColor={ODONTOGRAM_PALETTE.hoverEnamel} />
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

        <div className={ODONTOGRAM_MATRIX_CLASSES} role="group" aria-label="Matriz de numeración dental">
          <div className="mb-1 flex items-center justify-between gap-2">
            <h2 className="whitespace-nowrap text-[0.65rem] font-bold uppercase tracking-[0.12em] text-clinical-ink">
              {NOTATION_LABELS[notation]}
            </h2>
            <div
              className="ds-rim inline-flex shrink-0 rounded-md p-0.5"
              role="group"
              aria-label="Notación dental"
            >
              {NOTATIONS.map(option => (
                <button
                  key={option}
                  type="button"
                  onClick={() => onNotationChange(option)}
                  aria-pressed={notation === option}
                  className={`rounded px-1.5 py-0.5 text-[0.55rem] font-semibold uppercase outline-none transition focus-visible:ring-1 focus-visible:ring-clinical-accent ${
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

          <div className="grid grid-cols-[0.75rem_minmax(0,1fr)_0.75rem] items-center gap-1">
            <span className="flex items-center justify-center text-[0.65rem] font-bold text-clinical-accent">
              R
            </span>
            <div className="relative min-w-0">
              <NumberRow
                cells={matrix.upper}
                label="Números de dientes superiores"
                rowClasses={rowClasses}
                midlineIndex={midlineIndex}
                handlers={syncHandlers}
              />
              <CheckboxRow
                cells={matrix.upper}
                label="Casillas de dientes superiores"
                rowClasses={rowClasses}
                midlineIndex={midlineIndex}
                selected={selected}
                hovered={hovered}
                readOnly={readOnly}
                handlers={syncHandlers}
                onToggle={toggle}
              />
              <div className="my-0.5 border-b border-clinical-rim/50" aria-hidden="true" />
              <CheckboxRow
                cells={matrix.lower}
                label="Casillas de dientes inferiores"
                rowClasses={rowClasses}
                midlineIndex={midlineIndex}
                selected={selected}
                hovered={hovered}
                readOnly={readOnly}
                handlers={syncHandlers}
                onToggle={toggle}
              />
              <NumberRow
                cells={matrix.lower}
                label="Números de dientes inferiores"
                rowClasses={rowClasses}
                midlineIndex={midlineIndex}
                handlers={syncHandlers}
              />
            </div>
            <span className="flex items-center justify-center text-[0.65rem] font-bold text-clinical-accent">
              L
            </span>
          </div>
        </div>

        <fieldset className={ODONTOGRAM_DENTITION_CLASSES}>
          <legend className="mb-1 whitespace-nowrap text-[0.6rem] font-semibold uppercase tracking-wide text-clinical-muted">
            Dentici?n
          </legend>
          <div className="flex flex-row gap-2 xl:flex-col xl:gap-1">
            {DENTITIONS.map(value => (
              <label
                key={value}
                className="flex items-center gap-1 whitespace-nowrap text-[0.65rem] text-clinical-ink"
              >
                <input
                  type="radio"
                  name="odontogram-dentition"
                  value={value}
                  checked={dentitionChoice === value}
                  onChange={() => setDentitionChoice(value)}
                  className="accent-clinical-accent"
                />
                {value === 'permanent' ? 'Permanente' : 'Temporal'}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      {readOnly && (
        <div className="ds-rim mt-1.5 flex flex-wrap items-center gap-2 rounded-lg bg-clinical-surface/60 p-1.5">
          <span className="whitespace-nowrap text-[0.65rem] text-clinical-muted">Valor original (solo lectura):</span>
          <code className="break-all rounded bg-clinical-canvas/70 px-1.5 py-0.5 font-mono text-xs text-clinical-ink">
            {tLocationRaw}
          </code>
        </div>
      )}
    </section>
  );
}
