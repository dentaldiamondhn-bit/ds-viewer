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
  pinnedStudies: readonly ClinicStudy[];
  onSelect: (imageId: string) => void;
  onSelectMultiple: (ids: Set<string>) => void;
  onEdit: (imageId: string) => void;
  onOpenStudy: (studyId: string) => void;
  tileLayout?: boolean;
}

/** Center pane: active study grid, selection, double-click editing and empty state. */
export default function StudyViewport({
  study,
  images,
  selectedImageId,
  selectedImageIds,
  onSelect,
  onSelectMultiple,
  pinnedStudies,
  onEdit,
  onOpenStudy,
  tileLayout = false,
}: StudyViewportProps) {
  if (!study || images.length === 0) {
    return (
      <section
        className={STUDY_VIEWPORT_EMPTY_CLASSES}
        aria-label="Study viewport"
      >
        <div className="ds-radiograph grid h-16 w-16 place-items-center rounded-2xl border border-clinical-accent/40">
          <img src="/icon.svg" alt="DS Viewer" className="h-12 w-12" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-clinical-ink">Clinical radiograph viewport</h2>
        <p className="ds-floating-label mt-1 max-w-md">
          Open a study from Recent History to review its radiographs, odontogram and image notes.
        </p>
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
    <section
      className={STUDY_VIEWPORT_CLASSES}
      aria-label="Study viewport"
    >
      <StudyGrid
        study={study}
        images={images}
        selectedImageId={selectedImageId}
        selectedImageIds={selectedImageIds}
        onSelect={onSelect}
        onSelectMultiple={onSelectMultiple}
        onEdit={onEdit}
        className={RADIOGRAPH_CARD_CLASSES}
        tileLayout={tileLayout}
      />
    </section>
  );
}
