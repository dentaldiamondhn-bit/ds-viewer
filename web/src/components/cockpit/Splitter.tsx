'use client';

import {
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';

export interface SplitterProps {
  /** `vertical` splits left/right panes; `horizontal` splits top/bottom panes. */
  direction: 'vertical' | 'horizontal';
  size: number;
  minSize: number;
  maxSize: number;
  defaultSize: number;
  onChange: (size: number) => void;
  /** Edge that carries the drag handle. `start` inverts the drag direction. */
  handleSide?: 'start' | 'end';
  className?: string;
  contentClassName?: string;
  style?: CSSProperties;
  children: ReactNode;
}

const KEYBOARD_STEP = 10;

export default function Splitter({
  direction,
  size,
  minSize,
  maxSize,
  defaultSize,
  onChange,
  handleSide = 'end',
  className = '',
  contentClassName = '',
  style,
  children,
}: SplitterProps) {
  const startRef = useRef<{ pointerId: number; x: number; y: number; size: number } | null>(null);

  const clamp = (next: number) => Math.min(Math.max(Math.round(next), minSize), maxSize);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    startRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, size };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const raw =
      direction === 'vertical'
        ? e.clientX - start.x
        : e.clientY - start.y;
    const signed = handleSide === 'start' ? -raw : raw;
    onChange(clamp(start.size + signed));
  };

  const finishDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (startRef.current?.pointerId !== e.pointerId) return;
    startRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const reset = () => {
    onChange(clamp(defaultSize));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      reset();
      return;
    }
    if (e.key === 'Home') {
      e.preventDefault();
      onChange(minSize);
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      onChange(maxSize);
      return;
    }
    const increase =
      direction === 'vertical'
        ? e.key === 'ArrowRight'
        : e.key === 'ArrowDown';
    const decrease =
      direction === 'vertical'
        ? e.key === 'ArrowLeft'
        : e.key === 'ArrowUp';
    if (!increase && !decrease) return;
    e.preventDefault();
    const step = increase === (handleSide === 'end') ? KEYBOARD_STEP : -KEYBOARD_STEP;
    onChange(clamp(size + step));
  };

  const vertical = direction === 'vertical';
  const edgeClasses = vertical
    ? handleSide === 'start'
      ? '-left-1.5 top-0 bottom-0 w-3 cursor-col-resize'
      : '-right-1.5 top-0 bottom-0 w-3 cursor-col-resize'
    : handleSide === 'start'
      ? '-top-1.5 left-0 right-0 h-3 cursor-row-resize'
      : '-bottom-1.5 left-0 right-0 h-3 cursor-row-resize';
  const lineClasses = vertical
    ? 'inset-y-2 left-1/2 w-0.5 -translate-x-1/2'
    : 'inset-x-2 top-1/2 h-0.5 -translate-y-1/2';

  return (
    <div className={`relative ${className}`} style={style}>
      <div className={contentClassName}>{children}</div>
      <div
        role="separator"
        aria-orientation={direction}
        aria-label="Redimensionar panel"
        aria-valuemin={minSize}
        aria-valuemax={maxSize}
        aria-valuenow={size}
        aria-valuetext={`${size} píxeles`}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={reset}
        onKeyDown={handleKeyDown}
        className={`group absolute z-20 ${edgeClasses} touch-none outline-none focus-visible:ring-2 focus-visible:ring-clinical-accent/70`}
        title="Arrastre para redimensionar. Doble clic para restablecer."
      >
        <span
          className={`pointer-events-none absolute rounded-full bg-white/25 transition group-hover:bg-clinical-accent/80 group-active:bg-clinical-accent ${lineClasses}`}
        />
      </div>
    </div>
  );
}
