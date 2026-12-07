'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DentalSeries,
  DENTAL_SERIES,
  findSeries,
  seriesLabel,
} from '../../lib/ds-viewer/dentalSeries.ts';

export { seriesLabel };

/** Render a mount diagram as absolutely placed slot boxes inside a grid. */
function mountDiagram(series: DentalSeries) {
  const { cols, rows, slots } = series;
  const cellW = 100 / cols;
  const cellH = 100 / rows;
  const GAP = 1; // px gap between adjacent film frames

  const boxes = slots.map((slot, index) => {
    // Special layouts first.
    if (series.key === '4 + 1' && index === 0) {
      // One large upper slot spanning all columns.
      return (
        <div
          key={slot}
          className="mount-slot"
          style={{
            left: `${GAP}px`,
            top: `${GAP}px`,
            width: `calc(100% - ${GAP * 2}px)`,
            height: `calc(40% - ${GAP * 2}px)`,
          }}
        />
      );
    }
    if (series.key === '4 + 1' && index > 0) {
      // Four slots below the large upper slot.
      const belowIndex = index - 1;
      const c = belowIndex % 4;
      return (
        <div
          key={slot}
          className="mount-slot"
          style={{
            left: `calc(${c * cellW}% + ${GAP}px)`,
            top: `calc(42% + ${GAP}px)`,
            width: `calc(${cellW}% - ${GAP * 2}px)`,
            height: `calc(54% - ${GAP * 2}px)`,
          }}
        />
      );
    }
    if (series.key === 'Edo-FMX') {
      // 2 left horizontal (row 0), 2 vertical center (col 2-3), 2 right horizontal (row 2).
      const layout = [
        { c: 0, r: 0, w: 2, h: 1 },
        { c: 2, r: 0, w: 2, h: 1 },
        { c: 2, r: 1, w: 2, h: 1 },
        { c: 4, r: 0, w: 2, h: 1 },
        { c: 4, r: 1, w: 2, h: 1 },
        { c: 4, r: 2, w: 2, h: 1 },
      ][index];
      if (layout) {
        return (
          <div
            key={slot}
            className="mount-slot"
            style={{
              left: `calc(${layout.c * cellW}% + ${GAP}px)`,
              top: `calc(${layout.r * cellH}% + ${GAP}px)`,
              width: `calc(${layout.w * cellW}% - ${GAP * 2}px)`,
              height: `calc(${layout.h * cellH}% - ${GAP * 2}px)`,
            }}
          />
        );
      }
      return null;
    }
    if (series.key === '4-BWW') {
      // 2 left bitewings (col 0-1), center gap (col 2), 2 right bitewings (col 3).
      const layout = [
        { c: 0, r: 0 },
        { c: 1, r: 0 },
        { c: 3, r: 0 },
      ][index];
      // slots[3] would be a 4th film; draw it on the far right.
      const pos = index === 3 ? { c: 3, r: 0 } : layout;
      if (pos) {
        return (
          <div
            key={slot}
            className="mount-slot"
            style={{
              left: `calc(${pos.c * cellW}% + ${GAP}px)`,
              top: `calc(${pos.r * cellH}% + ${GAP}px)`,
              width: `calc(${cellW}% - ${GAP * 2}px)`,
              height: `calc(${cellH}% - ${GAP * 2}px)`,
            }}
          />
        );
      }
      return null;
    }
    // Default: plain grid.
    const c = index % cols;
    const r = Math.floor(index / cols);
    if (r >= rows) return null;
    return (
      <div
        key={slot}
        className="mount-slot"
        style={{
          boxSizing: 'border-box',
          left: `calc(${c * cellW}% + ${GAP}px)`,
          top: `calc(${r * cellH}% + ${GAP}px)`,
          width: `calc(${cellW}% - ${GAP * 2}px)`,
          height: `calc(${cellH}% - ${GAP * 2}px)`,
        }}
      />
    );
  });

  return (
    <div className="relative w-full h-full" style={{ aspectRatio: '1 / 1' }}>
      {boxes}
    </div>
  );
}

export interface DentalSeriesSelectorProps {
  /** Current legacy SAlignment code. */
  value: number;
  /** Called when the user picks a different series. */
  onChange: (sAlignment: number, label: string) => void;
  /** Optional description to auto-fill; when empty or matching the previously
   *  auto-filled series label, selection updates it. */
  description?: string;
  /** Called with the series label when the selector auto-fills description. */
  onDescriptionChange?: (label: string) => void;
  className?: string;
}

/**
 * Glassmorphic split-pane "Select Series" picker matching the legacy
 * `C:\DS Viewer` New Patient / Study dialog (NP_TREEROOT = "Dental Series",
 * NP_SELECTSERIE = "Select Series").
 *
 * Left pane: collapsible "Dental Series" tree list with click + Up/Down
 * keyboard navigation. Right pane: live mount diagram for the selected series.
 * Selecting a series updates `SAlignment` and, when the description is empty
 * or was previously auto-filled, pre-fills the description label.
 */
export default function DentalSeriesSelector({
  value,
  onChange,
  description,
  onDescriptionChange,
  className,
}: DentalSeriesSelectorProps) {
  const [focusIndex, setFocusIndex] = useState(
    DENTAL_SERIES.findIndex((s) => s.sAlignment === value)
  );
  const [autoFilledLabel, setAutoFilledLabel] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selected = DENTAL_SERIES[focusIndex >= 0 ? focusIndex : 0];
  const isAutoFillable =
    !description ||
    description === autoFilledLabel ||
    description === seriesLabel(value);

  useEffect(() => {
    const idx = DENTAL_SERIES.findIndex((s) => s.sAlignment === value);
    if (idx !== -1 && idx !== focusIndex) {
      setFocusIndex(idx);
    }
  }, [value, focusIndex]);

  useEffect(() => {
    if (listRef.current && focusIndex >= 0) {
      const item = listRef.current.children[focusIndex] as HTMLElement | undefined;
      item?.scrollIntoView({ block: 'nearest' });
    }
  }, [focusIndex]);

  const handleSelect = useCallback(
    (series: DentalSeries) => {
      const nextIdx = DENTAL_SERIES.indexOf(series);
      setFocusIndex(nextIdx);
      onChange(series.sAlignment, series.label);
      if (isAutoFillable && onDescriptionChange) {
        setAutoFilledLabel(series.label);
        onDescriptionChange(series.label);
      }
    },
    [onChange, onDescriptionChange, description, isAutoFillable]
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setFocusIndex((i) => Math.min(i + 1, DENTAL_SERIES.length - 1));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setFocusIndex((i) => Math.max(i - 1, 0));
      } else if (event.key === 'Enter') {
        event.preventDefault();
        const series = DENTAL_SERIES[focusIndex];
        if (series) handleSelect(series);
      }
    },
    [focusIndex, handleSelect]
  );

  return (
    <section
      className={`ds-glass ds-rim rounded-xl p-2.5 sm:p-3 border border-white/10 bg-clinical-surface/40 ${className ?? ''}`}
      aria-label="Seleccionar Serie"
      style={{ overflowX: 'hidden' }}
    >
      <style>{`
        .mount-slot {
          position: absolute;
          background: rgba(255, 255, 255, 0.06);
          border: 1px solid rgba(255, 255, 255, 0.15);
          border-radius: 2px;
          box-sizing: border-box;
        }
      `}</style>
      <div className="grid grid-cols-1 sm:grid-cols-[1.25fr_1fr] gap-3 w-full min-w-0">
        {/* Left pane: Dental Series tree list */}
        <div className="flex min-w-0 flex-col gap-1.5 border-r border-white/10 pr-2 sm:pr-3">
          <div
            className="flex items-center gap-2 cursor-default select-none px-2 py-1 rounded-lg hover:bg-white/10 transition"
            role="treeitem"
            aria-expanded="true"
          >
            <span className="text-[0.55rem] font-bold uppercase tracking-wider text-clinical-muted">
              Serie Dental
            </span>
          </div>
          <ul
            ref={listRef}
            role="tree"
            className="min-w-0 flex-col gap-0.5 overflow-y-auto overflow-x-hidden"
            aria-label="Serie Dental"
            onKeyDown={handleKeyDown}
            style={{
              scrollbarWidth: 'thin',
              scrollbarColor: 'rgba(255,255,255,0.2) rgba(255,255,255,0.05)',
              height: '10rem',
            }}
          >
            {DENTAL_SERIES.map((series, index) => {
              const active = index === focusIndex;
              return (
                <li
                  key={series.key}
                  role="treeitem"
                  aria-selected={active}
                  tabIndex={-1}
                  onClick={() => handleSelect(series)}
                  onFocus={() => setFocusIndex(index)}
                  className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs transition ${
                    active
                      ? 'bg-sky-500/20 text-sky-100 border border-sky-400/50 shadow-[0_0_0_1px_rgba(56,189,248,0.35)]'
                      : 'text-clinical-ink hover:bg-white/10 hover:border-white/5 border border-transparent'
                  }`}
                >
                  <span className="shrink-0 font-mono text-sm font-semibold text-sky-300">
                    {series.key}
                  </span>
                  <span className="truncate text-[0.55rem] text-clinical-muted leading-none">
                    {series.label}
                  </span>
                  <span
                    className={`ml-auto shrink-0 w-1.5 h-1.5 rounded-full ${
                      active ? 'bg-sky-400' : 'bg-white/20'
                    }`}
                    aria-hidden="true"
                  />
                </li>
              );
            })}
          </ul>
        </div>

        {/* Right pane: live mount diagram preview */}
        <div className="flex-1 flex flex-col min-w-0">
          <div className="flex items-center justify-between px-2 py-1 border-b border-white/10">
            <span className="text-[0.55rem] font-bold uppercase tracking-wider text-clinical-muted">
              Vista previa del montaje
            </span>
            {selected && (
              <span className="text-[0.55rem] font-mono text-clinical-muted">
                SAlignment {selected.sAlignment}
              </span>
            )}
          </div>
          <div className="h-40 w-full min-w-0 flex items-center justify-center border border-white/10 rounded-lg bg-white/5 overflow-hidden">
            {selected && (
              <div className="relative w-full h-full max-w-[180px] max-h-[120px] mx-auto">
                {mountDiagram(selected)}
              </div>
            )}
          </div>
          {selected && (
            <div className="px-2 py-1 border-t border-white/10">
              <p className="text-[0.55rem] text-clinical-muted leading-relaxed">
                {selected.label} · {selected.slots.length} {selected.slots.length === 1 ? 'ranura' : 'ranuras'}
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
