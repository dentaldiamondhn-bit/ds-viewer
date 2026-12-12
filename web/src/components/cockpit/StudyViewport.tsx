'use client';

import StudyGrid from '../fmx/StudyGrid.tsx';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import {
  RADIOGRAPH_CARD_CLASSES,
  STUDY_VIEWPORT_CLASSES,
  STUDY_VIEWPORT_EMPTY_CLASSES,
} from './layoutClasses.ts';

export interface StudyViewportProps {
  study: ClinicStudy | null;
  images: readonly ClinicImage[];
  selectedImageId: string | null;
  selectedImageIds: Set<string>;
  selectedSlotIndex?: number | null;
  pinnedStudies: readonly ClinicStudy[];
  onSelect: (imageId: string) => void;
  onSelectMultiple: (ids: Set<string>) => void;
  onSelectEmptySlot?: (slotIndex: number) => void;
  onOpenEmptySlot?: (slotIndex: number) => void;
  onEdit: (imageId: string) => void;
  onOpenStudy: (studyId: string) => void;
  onCreateStudy: () => void;
  tileLayout?: boolean;
}

/** Center pane: active study grid, selection, double-click editing and empty state. */
export default function StudyViewport({
  study,
  images,
  selectedImageId,
  selectedImageIds,
  selectedSlotIndex = null,
  onSelect,
  onSelectMultiple,
  onSelectEmptySlot,
  onOpenEmptySlot,
  pinnedStudies,
  onEdit,
  onOpenStudy,
  onCreateStudy,
  tileLayout = false,
}: StudyViewportProps) {
  if (!study || images.length === 0) {
    return (
      <section
        className={STUDY_VIEWPORT_EMPTY_CLASSES}
        aria-label="Visor de estudios"
      >
        <div className="ds-radiograph grid h-16 w-16 place-items-center rounded-2xl border border-clinical-accent/40">
          <img src="/icon.svg" alt="DS Viewer" className="h-12 w-12" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-clinical-ink">Visor clínico de radiografías</h2>
        <p className="ds-floating-label mt-1 max-w-md">
          Abra un estudio del Historial reciente para revisar sus radiografías, el odontograma y las notas de imagen.
        </p>
        <button
          type="button"
          onClick={onCreateStudy}
          className="ds-rim mt-4 rounded-xl bg-clinical-accent/15 px-4 py-2 text-sm font-medium text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
        >
          + Crear Paciente / Estudio
        </button>
        {pinnedStudies.length > 0 && (
          <div className="mt-5 flex w-full max-w-lg flex-wrap justify-center gap-2">
            {pinnedStudies.slice(0, 6).map(pinned => (
              <button
                key={pinned.studyId}
                type="button"
                onClick={() => onOpenStudy(pinned.studyId)}
                className="ds-rim rounded-lg bg-clinical-surface/50 px-3 py-2 text-xs text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
              >
                {pinned.patientName || pinned.patientNo}
              </button>
            ))}
          </div>
        )}
      </section>
    );
  }

  return (
    <section className={STUDY_VIEWPORT_CLASSES} aria-label="Visor de estudios">
      <StudyGrid
        study={study}
        images={images}
        selectedImageId={selectedImageId}
        selectedImageIds={selectedImageIds}
        selectedSlotIndex={selectedSlotIndex}
        onSelect={onSelect}
        onSelectMultiple={onSelectMultiple}
        onSelectEmptySlot={onSelectEmptySlot}
        onOpenEmptySlot={onOpenEmptySlot}
        onEdit={onEdit}
        className={RADIOGRAPH_CARD_CLASSES}
        tileLayout={tileLayout}
      />
    </section>
  );
}
