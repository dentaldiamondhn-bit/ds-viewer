'use client';

import type { CSSProperties } from 'react';
import { FMX_SLOTS, resolveLayout } from '../../lib/ds-viewer/layouts.ts';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import RetakeBadge from './RetakeBadge.tsx';
import { getSlotImages, mergeTemplateSlots } from './StudyGrid.slots.ts';

export interface StudyGridProps {
  study: ClinicStudy;
  images: readonly ClinicImage[];
  selectedImageId: string | null;
  onSelect: (imageId: string) => void;
  className?: string;
  tileLayout?: boolean;
}

export default function StudyGrid({
  study,
  images,
  selectedImageId,
  onSelect,
  className = 'ds-glass rounded-2xl p-5 sm:p-6',
  tileLayout = false,
}: StudyGridProps) {
  const layout = resolveLayout(study.sAlignment);
  const slots = mergeTemplateSlots(layout, getSlotImages(images, study.sAlignment));
  const responsive = layout.kind === 'responsive';
  const tileAspect = tileLayout ? 'aspect-square' : 'aspect-[4/3]';
  const gridStyle: CSSProperties | undefined = responsive ? undefined : {
    gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
    gridTemplateRows: `repeat(${layout.rows}, auto)`,
  };

  return (
    <section className={className} aria-label="Study images">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-clinical-ink">Radiographs</h2>
        <p className="ds-floating-label">
          {layout.label} · {slots.length} {slots.length === 1 ? 'slot' : 'slots'}
        </p>
      </div>

      {slots.length === 0 ? (
        <p className="ds-rim mt-4 rounded-xl bg-clinical-surface/60 p-4 text-sm text-clinical-muted">
          No images are available for this study yet.
        </p>
      ) : (
        <div
          className={`mt-4 grid ${tileLayout ? 'gap-2' : 'gap-3'} ${
            responsive ? 'grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]' : ''
          }`}
          style={gridStyle}
        >
          {slots.map((slot, index) => {
            const total = slot.images.length;
            const label = layout.kind === 'fmx'
              ? FMX_SLOTS.find(fmxSlot => fmxSlot.pos === slot.slot)?.label ?? `Position ${slot.slot + 1}`
              : `Position ${slot.slot + 1}`;
            const activeIndex = Math.max(
              0,
              slot.images.findIndex(image => image.imageId === selectedImageId),
            );
            const active = slot.images[activeIndex];

            return (
              <div
                key={slot.slot}
                className={layout.kind === 'split' && index === 0 ? 'col-span-full sm:col-span-4' : ''}
              >
                <div className="ds-rim relative overflow-hidden rounded-xl bg-clinical-surface/50 focus-within:ring-2 focus-within:ring-clinical-accent">
                  {!active ? (
                    <div
                      role="img"
                      aria-label={`Empty slot ${slot.slot + 1}`}
                      className={`ds-radiograph flex ${tileAspect} w-full flex-col items-center justify-center gap-1 text-center text-white`}
                    >
                      <span className="text-2xl font-semibold">{slot.slot + 1}</span>
                      <span className="text-xs text-white/70">Empty slot</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelect(active.imageId)}
                      aria-label={`Select radiograph: ${label}`}
                      aria-pressed={active.imageId === selectedImageId}
                      className="block w-full text-left outline-none"
                    >
                      {active.publicUrl === null ? (
                        <div
                          role="img"
                          aria-label={`Image unavailable: ${label}`}
                          className={`ds-radiograph flex ${tileAspect} w-full flex-col items-center justify-center gap-1 text-center text-white`}
                        >
                          <span className="text-sm font-medium">Image unavailable</span>
                          <span className="text-xs text-white/70">No JPEG synced for this row</span>
                        </div>
                      ) : (
                        <img
                          src={active.publicUrl}
                          alt={`Radiograph: ${label}`}
                          loading="lazy"
                          className={`ds-radiograph ${tileAspect} w-full object-contain`}
                        />
                      )}
                    </button>
                  )}
                  {total > 1 && active && (
                    <RetakeBadge
                      index={activeIndex + 1}
                      total={total}
                      onPrevious={() => onSelect(slot.images[(activeIndex - 1 + total) % total]!.imageId)}
                      onNext={() => onSelect(slot.images[(activeIndex + 1) % total]!.imageId)}
                    />
                  )}
                </div>
                <p className="ds-floating-label mt-1.5 truncate" title={label}>
                  {active ? label : 'Empty slot'}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
