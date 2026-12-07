'use client';

interface RetakeBadgeProps {
  index: number;
  total: number;
  onPrevious: () => void;
  onNext: () => void;
}

/** Counter and wrap-around navigation for images sharing one layout slot. */
export default function RetakeBadge({ index, total, onPrevious, onNext }: RetakeBadgeProps) {
  return (
    <div className="pointer-events-auto absolute bottom-2 right-2 flex items-center gap-1 rounded-lg ds-rim bg-clinical-canvas/90 px-1.5 py-1 shadow-lg backdrop-blur">
      <button
        type="button"
        onClick={onPrevious}
        aria-label="Retoma anterior"
        className="flex h-6 w-6 items-center justify-center rounded text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent"
      >
        <span aria-hidden="true">‹</span>
      </button>
      <span
        className="min-w-[4rem] text-center text-xs font-medium tabular-nums text-clinical-ink"
        aria-live="polite"
      >
        Retoma {index}/{total}
      </span>
      <button
        type="button"
        onClick={onNext}
        aria-label="Retoma siguiente"
        className="flex h-6 w-6 items-center justify-center rounded text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent"
      >
        <span aria-hidden="true">›</span>
      </button>
    </div>
  );
}
