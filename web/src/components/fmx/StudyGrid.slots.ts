import {
  groupBySlot,
  resolveLayout,
  type LayoutDefinition,
  type SortableImage,
} from '../../lib/ds-viewer/layouts.ts';
import { filterVisibleImages } from '../../lib/ds-viewer/sync.ts';
import type { ClinicImage } from '../../lib/ds-viewer/types.ts';

export interface ImageSlotGroup {
  slot: number;
  images: ClinicImage[];
}

/** Exact templates expose every numbered slot; the responsive fallback does not. */
export function templateSlots(layout: LayoutDefinition): number[] {
  if (layout.kind === 'responsive' || layout.slots <= 0) return [];
  return Array.from({ length: layout.slots }, (_, index) => index);
}

/** Overlay real image groups onto the template, keeping ascending stable slots. */
export function mergeTemplateSlots(
  layout: LayoutDefinition,
  grouped: readonly ImageSlotGroup[],
): ImageSlotGroup[] {
  const bySlot = new Map(grouped.map(group => [group.slot, group]));
  const indices = new Set([
    ...templateSlots(layout),
    ...grouped.map(group => group.slot),
  ]);

  return [...indices]
    .sort((a, b) => a - b)
    .map(slot => ({ slot, images: bySlot.get(slot)?.images ?? [] }));
}

/**
 * `groupBySlot` reads the legacy `IArrayPos` field, while clinic rows expose
 * `iArrayPos`. Project visible rows into the legacy shape, keep the original
 * row alongside each projection, then map grouped rows back to clinic rows.
 */
interface SortableClinicImage extends SortableImage {
  readonly image: ClinicImage;
}

/**
 * Pure slot grouping for the study grid. Soft-deleted rows are dropped before
 * grouping, but a visible row without a JPEG keeps its slot so the grid can
 * render an "Image unavailable" placeholder instead of silently losing it.
 */
export function getSlotImages(images: readonly ClinicImage[], code: number): ImageSlotGroup[] {
  const rows: SortableClinicImage[] = filterVisibleImages(images).map(image => ({
    IArrayPos: image.iArrayPos,
    // ClinicImage carries no acquisition timestamp; legacyImageId breaks ties.
    ImageDate: null,
    ImageID: image.legacyImageId,
    image,
  }));

  return groupBySlot(rows, resolveLayout(code)).map(slot => ({
    slot: slot.slot,
    images: slot.images.map(row => row.image),
  }));
}
