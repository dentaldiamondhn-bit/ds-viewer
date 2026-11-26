'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import StudyGrid from '../fmx/StudyGrid.tsx';
import Odontogram from '../teeth/Odontogram.tsx';
import { resolveLayout } from '../../lib/ds-viewer/layouts.ts';
import type { ToothNotation } from '../../lib/ds-viewer/notation.ts';
import type { Dentition } from '../../lib/ds-viewer/tlocation.ts';
import { filterVisibleImages, filterVisibleStudies } from '../../lib/ds-viewer/sync.ts';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import Drawer from './Drawer.tsx';
import Toolbar from './Toolbar.tsx';
import { toolbarActions, type CockpitMode } from './Toolbar.actions.ts';

export interface CockpitProps {
  mode: CockpitMode;
  studies: ClinicStudy[];
  images: ClinicImage[];
  fixtureStudyIds?: string[];
  syncMessage?: string;
  onRefresh: () => void;
}

export default function Cockpit({
  mode,
  studies,
  images,
  fixtureStudyIds = [],
  syncMessage,
  onRefresh,
}: CockpitProps) {
  const [selectedStudyId, setSelectedStudyId] = useState<string | null>(null);
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [notation, setNotation] = useState<ToothNotation>('universal');
  const [dentition, setDentition] = useState<Dentition>('permanent');
  const [toothOverrides, setToothOverrides] = useState<Record<string, string>>({});
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [slideshow, setSlideshow] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const pinnedKey = fixtureStudyIds.join('|');
  const pinnedIds = useMemo(() => new Set(fixtureStudyIds), [pinnedKey]);
  const visibleStudies = useMemo(() => filterVisibleStudies(studies), [studies]);
  const visibleImages = useMemo(() => filterVisibleImages(images), [images]);
  const activeStudy = visibleStudies.find(study => study.studyId === selectedStudyId) ?? null;
  const studyImages = useMemo(
    () => visibleImages.filter(image => image.studyId === selectedStudyId),
    [visibleImages, selectedStudyId],
  );
  const activeImage = studyImages.find(image => image.imageId === selectedImageId) ?? null;
  const tLocationRaw = activeImage ? toothOverrides[activeImage.imageId] ?? activeImage.tLocationRaw : '';

  const matchingStudies = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (needle === '') return visibleStudies;
    return visibleStudies.filter(study =>
      [study.patientName, study.patientNo, String(study.legacyPatientId), study.sDescription]
        .some(value => value.toLowerCase().includes(needle)),
    );
  }, [visibleStudies, searchQuery]);

  useEffect(() => {
    if (visibleStudies.length === 0) {
      setSelectedStudyId(null);
      return;
    }
    setSelectedStudyId((current) => {
      if (current && visibleStudies.some(study => study.studyId === current)) return current;
      const pinned = visibleStudies.find(study => pinnedIds.has(study.studyId));
      return (pinned ?? visibleStudies[0]!).studyId;
    });
  }, [visibleStudies, pinnedIds]);

  useEffect(() => {
    if (studyImages.length === 0) {
      setSelectedImageId(null);
      return;
    }
    setSelectedImageId((current) => {
      if (current && studyImages.some(image => image.imageId === current)) return current;
      return (studyImages.find(image => image.publicUrl !== null) ?? studyImages[0]!).imageId;
    });
  }, [studyImages]);

  useEffect(() => {
    setDentition(activeImage?.dentition ?? 'permanent');
  }, [activeImage?.imageId, activeImage?.dentition]);

  useEffect(() => {
    if (!slideshow || studyImages.length < 2) return;
    const timer = window.setInterval(() => {
      setSelectedImageId((current) => {
        const index = studyImages.findIndex(image => image.imageId === current);
        return studyImages[(index + 1) % studyImages.length]!.imageId;
      });
    }, 2500);
    return () => window.clearInterval(timer);
  }, [slideshow, studyImages]);

  function handleAction(id: string) {
    const action = toolbarActions(mode, activeImage !== null).find(item => item.id === id);
    if (id === 'refresh') {
      onRefresh();
      setStatusMessage('Studies refreshed.');
      return;
    }
    if (id === 'slideshow') {
      setSlideshow(value => !value);
      return;
    }
    if (id === 'edit-image' && activeImage) {
      setEditorOpen(true);
      return;
    }
    if (id === 'print') {
      window.print();
      return;
    }
    setStatusMessage(
      `${action?.label ?? id} is not available in ${mode === 'local' ? 'local fixture mode' : 'this workstation preview'}.`,
    );
  }

  function openStudy(studyId: string) {
    setSelectedStudyId(studyId);
    setSelectedImageId(null);
    setLeftDrawerOpen(false);
  }

  const historyPanel: ReactNode = (
    <section className="ds-glass rounded-2xl p-4" aria-label="Recent History">
      <h2 className="text-sm font-semibold text-clinical-ink">Recent History</h2>
      <p className="ds-floating-label mt-0.5">Patient Data</p>
      <div className="mt-3 space-y-1">
        {matchingStudies.slice(0, 200).map(study => (
          <button
            key={study.studyId}
            type="button"
            onClick={() => openStudy(study.studyId)}
            aria-pressed={study.studyId === selectedStudyId}
            className={`ds-rim block w-full rounded-lg px-3 py-2 text-left text-xs outline-none transition focus-visible:ring-2 focus-visible:ring-clinical-accent ${
              study.studyId === selectedStudyId
                ? 'bg-clinical-accent/15 text-clinical-ink'
                : 'bg-clinical-surface/40 text-clinical-muted hover:text-clinical-ink'
            }`}
          >
            <span className="block truncate font-medium">{study.patientName || study.patientNo}</span>
            <span className="ds-floating-label block truncate">
              {study.studyDate || 'Date unavailable'}
              {pinnedIds.has(study.studyId) ? ' · Fixture ready' : ''}
            </span>
          </button>
        ))}
        {matchingStudies.length === 0 && (
          <p className="ds-floating-label py-3">No matching studies.</p>
        )}
      </div>
    </section>
  );

  const inspectorPanel: ReactNode = (
    <section className="ds-glass rounded-2xl p-4" aria-label="ImageInfo">
      <h2 className="text-sm font-semibold text-clinical-ink">ImageInfo</h2>
      <dl className="mt-3 space-y-2 text-xs">
        <div><dt className="ds-floating-label">Patient ID</dt><dd>{activeStudy?.patientNo ?? '—'}</dd></div>
        <div><dt className="ds-floating-label">Description</dt><dd>{activeStudy?.sDescription || '—'}</dd></div>
        <div><dt className="ds-floating-label">Comments</dt><dd>{activeImage?.iComments || '—'}</dd></div>
        <div><dt className="ds-floating-label">Image Type</dt><dd>{activeImage?.acquireMode ?? '—'}</dd></div>
        <div><dt className="ds-floating-label">Image Date</dt><dd>{activeImage?.storagePath ? 'Available' : '—'}</dd></div>
      </dl>
      <button
        type="button"
        onClick={() => activeImage && setEditorOpen(true)}
        disabled={!activeImage}
        className="ds-rim mt-4 rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent disabled:opacity-40"
      >
        Edit
      </button>
    </section>
  );

  return (
    <main className="min-h-screen bg-clinical-canvas p-3 sm:p-4">
      <div className="mx-auto flex max-w-[1800px] flex-col gap-3">
        <Toolbar
          mode={mode}
          hasImage={activeImage !== null}
          searchQuery={searchQuery}
          syncMessage={syncMessage ?? statusMessage}
          onSearchChange={setSearchQuery}
          onAction={handleAction}
        />

        <div className="flex gap-2 lg:hidden">
          <button
            type="button"
            onClick={() => setLeftDrawerOpen(true)}
            className="ds-glass ds-rim flex-1 rounded-lg px-3 py-2 text-xs text-clinical-ink"
          >
            Recent History
          </button>
          <button
            type="button"
            onClick={() => setRightDrawerOpen(true)}
            className="ds-glass ds-rim flex-1 rounded-lg px-3 py-2 text-xs text-clinical-ink"
          >
            ImageInfo
          </button>
        </div>

        <div className="grid min-h-0 gap-3 lg:grid-cols-[15rem_minmax(0,1fr)_18rem]">
          <div className="hidden min-h-0 lg:block">{historyPanel}</div>

          <section className="min-w-0 space-y-3" aria-label="Clinical workstation">
            <div className="ds-glass rounded-2xl p-3" aria-label="Odontogram">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-clinical-ink">Odontogram</h2>
                  <p className="ds-floating-label">CH · R/L · Permanent / Deciduous</p>
                </div>
                <div className="ds-rim flex items-center gap-1 rounded-lg p-0.5" role="group" aria-label="Tooth notation">
                  {(['universal', 'fdi'] as const).map(value => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setNotation(value)}
                      aria-pressed={notation === value}
                      className={`rounded-md px-2 py-1 text-[0.65rem] uppercase outline-none ${
                        notation === value ? 'bg-clinical-accent/20 text-clinical-ink' : 'text-clinical-muted'
                      }`}
                    >
                      {value}
                    </button>
                  ))}
                </div>
                <select
                  aria-label="Dentition"
                  value={dentition}
                  onChange={event => setDentition(event.target.value as Dentition)}
                  className="ds-rim rounded-lg bg-clinical-surface/60 px-2 py-1 text-xs text-clinical-ink"
                >
                  <option value="permanent">Permanent</option>
                  <option value="legacy-deciduous">Deciduous</option>
                </select>
              </div>
              <div className="mt-2 overflow-x-auto">
                <Odontogram
                  tLocationRaw={tLocationRaw}
                  notation={notation}
                  onCommit={(raw) => {
                    if (activeImage) setToothOverrides(current => ({ ...current, [activeImage.imageId]: raw }));
                  }}
                />
              </div>
            </div>

            {activeStudy && studyImages.length > 0 ? (
              <div onDoubleClick={() => activeImage && setEditorOpen(true)}>
                <StudyGrid
                  study={activeStudy}
                  images={studyImages}
                  selectedImageId={selectedImageId}
                  onSelect={setSelectedImageId}
                />
                <p className="ds-floating-label mt-2">
                  Double-click a radiograph to edit · {resolveLayout(activeStudy.sAlignment).label}
                  {slideshow ? ' · Slideshow running' : ''}
                </p>
              </div>
            ) : (
              <div className="ds-glass rounded-2xl p-8 text-center text-sm text-clinical-muted">
                {visibleStudies.length === 0
                  ? 'No studies are available offline yet.'
                  : 'Select a study from Recent History to load its radiographs.'}
              </div>
            )}
          </section>

          <div className="hidden min-h-0 lg:block">{inspectorPanel}</div>
        </div>
      </div>

      <Drawer side="left" open={leftDrawerOpen} title="Recent History" onClose={() => setLeftDrawerOpen(false)}>
        {historyPanel}
      </Drawer>
      <Drawer side="right" open={rightDrawerOpen} title="ImageInfo" onClose={() => setRightDrawerOpen(false)}>
        {inspectorPanel}
      </Drawer>

      {editorOpen && activeImage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="X-ray editor">
          <div className="ds-glass max-h-full w-full max-w-5xl overflow-y-auto rounded-2xl p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-clinical-ink">X-ray editor — {activeImage.imageId}</h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink"
              >
                Close
              </button>
            </div>
            <p className="mt-4 rounded-xl bg-black/80 p-8 text-center text-sm text-white/80">
              Canvas editor placeholder — the full enhancement pipeline is mounted in the next integration step.
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
