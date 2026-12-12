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
  selectedImageIds: Set<string>;
  onSelect: (imageId: string) => void;
  onSelectMultiple: (ids: Set<string>) => void;
  /** Opens the editor for EXACTLY the double-clicked tile's radiograph — the
   *  section-level handler used the stale `selectedImageId` selection. */  selectedSlotIndex?: number | null;
  onSelectEmptySlot?: (slotIndex: number) => void;
  onOpenEmptySlot?: (slotIndex: number) => void;

  onEdit?: (imageId: string) => void;
  className?: string;
  tileLayout?: boolean;
}

export default function StudyGrid({
  study,
  images,
  selectedImageId,
  selectedImageIds,
  selectedSlotIndex = null,
  onSelect,
  onSelectMultiple,
  onSelectEmptySlot,
  onOpenEmptySlot,
  onEdit,
  className = 'ds-glass rounded-2xl pt-1.5 px-3 pb-3',
  tileLayout = false,
}: StudyGridProps) {
  const layout = resolveLayout(study.sAlignment);
  const slots = mergeTemplateSlots(layout, getSlotImages(images, study.sAlignment));
  const responsive = layout.kind === 'responsive';
  const gridStyle: CSSProperties | undefined = responsive ? undefined : {
    gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
    gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))`,
  };
  const selectableIds = images.map((image) => image.imageId);
  const selectedCount = selectableIds.filter((id) => selectedImageIds.has(id)).length;
  const allSelected = selectableIds.length > 0 && selectedCount === selectableIds.length;
  const countLabel = `${selectedCount} ${selectedCount === 1 ? 'seleccionada' : 'seleccionadas'}`;

  const tileBase = 'ds-radiograph h-full w-full min-h-0 flex items-center justify-center overflow-hidden text-center text-white';

  return (
    <section className={`${className} flex min-h-0 flex-col`} aria-label="Imágenes del estudio">
      {selectableIds.length > 0 && (
        <div className="flex items-center justify-between px-2.5 h-5 min-h-0 py-0 mb-1 text-[11px] leading-none text-clinical-ink">
          <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={() => onSelectMultiple(allSelected ? new Set() : new Set(selectableIds))}
              className="h-3.5 w-3.5 rounded border-white/30 bg-white/10 text-clinical-accent focus:ring-2 focus:ring-clinical-accent"
              aria-label={allSelected ? 'Deseleccionar todo' : 'Seleccionar todo'}
            />
            <span>{allSelected ? 'Deseleccionar todo' : 'Seleccionar todo'}</span>
          </label>
          <span
            className={`ds-rim rounded-md px-1.5 py-0 whitespace-nowrap ${selectedCount > 0 ? 'border-clinical-accent/40 bg-clinical-accent/15 text-clinical-ink' : 'text-clinical-muted'}`}
            aria-live="polite"
          >
            {countLabel}
          </span>
        </div>
      )}
      {slots.length === 0 ? (
        <p className="ds-rim mt-4 rounded-xl bg-clinical-surface/60 p-4 text-sm text-clinical-muted">
          Aún no hay imágenes disponibles para este estudio.
        </p>
      ) : (
        <div
          className={`grid min-h-0 flex-1 ${tileLayout ? 'gap-2' : 'gap-3'} ${responsive ? 'grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]' : ''}`}
          style={gridStyle}
        >
          {slots.map((slot, index) => {
            const total = slot.images.length;
            const label = layout.kind === 'fmx'
              ? FMX_SLOTS.find(fmxSlot => fmxSlot.pos === slot.slot)?.label ?? `Posición ${slot.slot + 1}`
              : `Posición ${slot.slot + 1}`;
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
                <div className="ds-rim relative overflow-hidden rounded-xl bg-neutral-950/90 focus-within:ring-2 focus-within:ring-clinical-accent h-full min-h-0 border border-white/10">
                  {!active ? (
                    <button
                      type="button"
                      onClick={() => onSelectEmptySlot?.(slot.slot)}
                      onDoubleClick={() => onOpenEmptySlot?.(slot.slot)}
                      aria-label={`Espacio vac\u00edo ${slot.slot + 1}`}
                      aria-pressed={selectedSlotIndex === slot.slot}
                      className={`${tileBase} select-none cursor-pointer flex-col gap-1 outline-none transition ${
                        selectedSlotIndex === slot.slot
                          ? 'border-sky-400 ring-2 ring-sky-400/50 bg-sky-500/10'
                          : 'hover:bg-white/5'
                      }`}
                    >
                      <span className="text-2xl font-semibold">{slot.slot + 1}</span>
                      <span className="text-xs text-white/70">Espacio vac\u00edo</span>
                    </button>
                  ) : (
                    <>
                      <div className="relative w-full h-full">
                        <button
                          type="button"
                          onClick={() => onSelect(active.imageId)}
                          onDoubleClick={() => onEdit?.(active.imageId)}
                          aria-label={`Seleccionar radiografía: ${label}`}
                          aria-pressed={active.imageId === selectedImageId}
                          className="flex items-center justify-center w-full h-full outline-none"
                        >
                          {active.publicUrl === null ? (
                            <div
                              role="img"
                              aria-label={`Imagen no disponible: ${label}`}
                              className={`${tileBase} flex-col gap-1`}
                            >
                              <span className="text-sm font-medium">Imagen no disponible</span>
                              <span className="text-xs text-white/70">Sin JPEG sincronizado para esta fila</span>
                            </div>
                          ) : (
                            <img
                              src={active.publicUrl}
                              alt={`Radiografía: ${label}`}
                              loading="lazy"
                              className="max-h-full max-w-full w-auto h-auto object-contain"
                            />
                          )}
                        </button>
                        <input
                          type="checkbox"
                          checked={selectedImageIds.has(active.imageId)}
                          onChange={(e) => {
                            const newSelection = new Set(selectedImageIds);
                            if (e.target.checked) {
                              newSelection.add(active.imageId);
                            } else {
                              newSelection.delete(active.imageId);
                            }
                            onSelectMultiple(newSelection);
                          }}
                          aria-label={`Seleccionar ${label} para acciones por lotes`}
                          className="absolute top-1 right-1 z-10 h-5 w-5 rounded border-white/30 bg-white/10 text-clinical-accent focus:ring-2 focus:ring-clinical-accent"
                        />
                      </div>
                      {total > 1 && active && (
                        <RetakeBadge
                          index={activeIndex + 1}
                          total={total}
                          onPrevious={() => onSelect(slot.images[(activeIndex - 1 + total) % total]!.imageId)}
                          onNext={() => onSelect(slot.images[(activeIndex + 1) % total]!.imageId)}
                        />
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}