'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { ToothNotation } from '../../lib/ds-viewer/notation.ts';
import { filterVisibleImages, filterVisibleStudies } from '../../lib/ds-viewer/sync.ts';
import type { Dentition } from '../../lib/ds-viewer/tlocation.ts';
import type { ClinicImage, ClinicStudy, ImageAnnotations } from '../../lib/ds-viewer/types.ts';
import {
  restoreImages,
  restoreStudy,
  permanentDeleteImages,
  permanentDeleteStudy,
  softDeleteImages,
} from '../../lib/ds-viewer/db.ts';
import Drawer from './Drawer.tsx';
import EditorDrawer from './EditorDrawer.tsx';
import ImageInspector from './ImageInspector.tsx';
import NewPatientStudyModal from './NewPatientStudyModal.tsx';
import EditPatientStudyModal from './EditPatientStudyModal.tsx';
import DeleteStudyModal from './DeleteStudyModal.tsx';
import FilterPresetsModal from './FilterPresetsModal.tsx';
import VideoCameraModal from './VideoCameraModal.tsx';
import ScanPanoramaModal from './ScanPanoramaModal.tsx';
import ShortcutsInfoModal from './ShortcutsInfoModal.tsx';
import AboutModal from './AboutModal.tsx';
import { downloadRadiograph } from './importExport.ts';
import MenuBar from './MenuBar.tsx';
import {
  COCKPIT_CONTENT_CLASSES,
  COCKPIT_HEADER_CLASSES,
  COCKPIT_INNER_CLASSES,
  COCKPIT_SHELL_CLASSES,
  DEFAULT_PANEL_SIZES,
  PANEL_LIMITS,
  PANEL_STORAGE_KEY,
  WORKSTATION_CLASSES,
  clampPanelSize,
  dynamicWorkspaceClasses,
  parsePanelSizes,
  workspaceColumnTemplate,
  type PanelSizes,
} from './layoutClasses.ts';
import OdontogramBar from './OdontogramBar.tsx';
import PatientStudyTree from './PatientStudyTree.tsx';
import SensorCapturePanel from './SensorCapturePanel.tsx';
import StudyViewport from './StudyViewport.tsx';
import Toolbar from './Toolbar.tsx';
import DeleteConfirmModal from './DeleteConfirmModal.tsx';
import SyncStorageCard from './SyncStorageCard.tsx';
import RecycleBinView from './RecycleBinView.tsx';
import Splitter from './Splitter.tsx';
import { statusMessageFor, toolbarActions, type CockpitMode } from './Toolbar.actions.ts';

export interface CockpitProps {
  mode: CockpitMode;
  studies: ClinicStudy[];
  images: ClinicImage[];
  fixtureStudyIds?: string[];
  syncMessage?: string;
  onRefresh: () => void;
  /** Capture outbox badge, docked into the top-right status cluster. */
  outbox?: {
    pending: number;
    failed: number;
    syncing: boolean;
    onRetry: () => void;
  };
}

export default function Cockpit({
  mode,
  studies,
  images,
  fixtureStudyIds = [],
  syncMessage,
  onRefresh,
  outbox,
}: CockpitProps) {
  const [selectedStudyId, setSelectedStudyId] = useState<string | null>(null);
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  const [selectedImageIds, setSelectedImageIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [notation, setNotation] = useState<ToothNotation>('fdi');
  const [dentition, setDentition] = useState<Dentition>('permanent');
  const [toothOverrides, setToothOverrides] = useState<Record<string, string>>({});
  const [annotationOverrides, setAnnotationOverrides] = useState<Record<string, ImageAnnotations>>({});
  const [commentOverrides, setCommentOverrides] = useState<Record<string, string>>({});
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [slideshow, setSlideshow] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [leftVisible, setLeftVisible] = useState(true);
  const [rightVisible, setRightVisible] = useState(true);
  const [odontogramVisible, setOdontogramVisible] = useState(true);
  const [reverseOrder, setReverseOrder] = useState(false);
  const [tiled, setTiled] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [newStudyOpen, setNewStudyOpen] = useState(false);
  const [editStudyOpen, setEditStudyOpen] = useState(false);
  const [deleteStudyOpen, setDeleteStudyOpen] = useState(false);
  const [filterPresetsOpen, setFilterPresetsOpen] = useState(false);
  const [videoCameraOpen, setVideoCameraOpen] = useState(false);
  const [scanPanoramaOpen, setScanPanoramaOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [recycleBinOpen, setRecycleBinOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Panel sizes restore after mount to avoid an SSR/client hydration mismatch,
  // then persist under a versioned key.
  const [panelSizes, setPanelSizes] = useState<PanelSizes>(DEFAULT_PANEL_SIZES);
  const skipFirstSave = useRef(true);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(PANEL_STORAGE_KEY);
      if (stored) setPanelSizes(parsePanelSizes(stored));
    } catch {
      /* storage unavailable: keep defaults */
    }
  }, []);

  useEffect(() => {
    if (skipFirstSave.current) {
      skipFirstSave.current = false;
      return;
    }
    try {
      localStorage.setItem(PANEL_STORAGE_KEY, JSON.stringify(panelSizes));
    } catch {
      /* storage unavailable: sizes stay session-only */
    }
  }, [panelSizes]);

  const clampToViewport = (panel: 'left' | 'right' | 'odontogram', size: number) => {
    const limits = PANEL_LIMITS[panel];
    if (typeof window === 'undefined') return clampPanelSize(panel, size);
    if (panel === 'odontogram') {
      // Header chrome ≈108px; keep the protected 340px center + 12px gap.
      const available = window.innerHeight - 108 - 340 - 12;
      const max = Math.max(limits.min, Math.min(limits.max, available));
      return Math.min(Math.max(Math.round(size), limits.min), max);
    }
    const visiblePanes = 1 + (leftVisible ? 1 : 0) + (rightVisible ? 1 : 0);
    const gaps = (visiblePanes - 1) * 12;
    const other = panel === 'left'
      ? (rightVisible ? panelSizes.right : 0)
      : (leftVisible ? panelSizes.left : 0);
    const available = window.innerWidth - 48 - 520 - other - gaps;
    const max = Math.max(limits.min, Math.min(limits.max, available));
    return Math.min(Math.max(Math.round(size), limits.min), max);
  };

  const setLeftSize = (size: number) =>
    setPanelSizes(current => ({ ...current, left: clampToViewport('left', size) }));
  const setRightSize = (size: number) =>
    setPanelSizes(current => ({ ...current, right: clampToViewport('right', size) }));
  const setOdontogramSize = (size: number) =>
    setPanelSizes(current => ({ ...current, odontogram: clampToViewport('odontogram', size) }));

  const pinnedKey = fixtureStudyIds.join('|');
  const pinnedIds = useMemo(() => new Set(fixtureStudyIds), [pinnedKey]);
  const visibleStudies = useMemo(() => filterVisibleStudies(studies), [studies]);
  const visibleImages = useMemo(
    () => filterVisibleImages(images).map(image => {
      const savedAnnotations = annotationOverrides[image.imageId];
      const savedComments = commentOverrides[image.imageId];
      return {
        ...image,
        ...(savedAnnotations ? { annotations: savedAnnotations } : {}),
        ...(savedComments !== undefined ? { iComments: savedComments } : {}),
      };
    }),
    [images, annotationOverrides, commentOverrides],
  );
  const pinnedStudies = useMemo(
    () => visibleStudies.filter(study => pinnedIds.has(study.studyId)),
    [visibleStudies, pinnedIds],
  );
  const activeStudy = visibleStudies.find(study => study.studyId === selectedStudyId) ?? null;
  const studyImages = useMemo(
    () => visibleImages.filter(image => image.studyId === selectedStudyId),
    [visibleImages, selectedStudyId],
  );
  const activeImage = studyImages.find(image => image.imageId === selectedImageId) ?? null;
  const tLocationRaw = activeImage ? toothOverrides[activeImage.imageId] ?? activeImage.tLocationRaw : '';
  const editorImage = activeImage && previewUrl
    ? { ...activeImage, publicUrl: previewUrl }
    : activeImage;

  // No default study: the cockpit opens on the clinical empty state until
  // the clinician picks a study. Only drop a stale selection.
  useEffect(() => {
    setSelectedStudyId(current =>
      current && visibleStudies.some(study => study.studyId === current) ? current : null,
    );
  }, [visibleStudies]);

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

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  function handleAction(id: string) {
    const action = toolbarActions(mode, activeImage !== null).find(item => item.id === id);
    if (id === 'search') return;
    if (id === 'refresh') {
      onRefresh();
      setStatusMessage('Studies refreshed.');
      return;
    }
    if (id === 'capture-sensor') {
      setCaptureOpen(true);
      setStatusMessage(activeStudy
        ? `Sensor capture opened for ${activeStudy.patientName}.`
        : 'Sensor capture opened; select a study before saving.');
      return;
    }
    if (id === 'new-study') {
      setNewStudyOpen(true);
      return;
    }
    if (id === 'edit-patient') {
      if (!activeStudy) {
        setStatusMessage('Select a study first.');
        return;
      }
      setEditStudyOpen(true);
      return;
    }
    if (id === 'delete') {
      if (!activeStudy) {
        setStatusMessage('Select a study first.');
        return;
      }
      setDeleteStudyOpen(true);
      return;
    }
    if (id === 'pretreatment') {
      if (!activeImage) {
        setStatusMessage('Select a radiograph first.');
        return;
      }
      setEditorOpen(true);
      return;
    }
    if (id === 'filter-presets') {
      if (!activeImage) {
        setStatusMessage('Select a radiograph first.');
        return;
      }
      setFilterPresetsOpen(true);
      return;
    }
    if (id === 'capture-camera') {
      setVideoCameraOpen(true);
      return;
    }
    if (id === 'capture-scan' || id === 'capture-panorama') {
      setScanPanoramaOpen(true);
      return;
    }
    if (id === 'help-shortcuts') {
      setShortcutsOpen(true);
      return;
    }
    if (id === 'help-about') {
      setAboutOpen(true);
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
    if (id === 'export') {
      setStatusMessage(
        activeImage && downloadRadiograph(activeImage)
          ? `Downloaded ${activeImage.storagePath.split(/[\\/]/).pop() || activeImage.imageId}.`
          : statusMessageFor('export', mode, activeImage !== null),
      );
      return;
    }
    if (id === 'delete-selected') {
      const idsToDelete = selectedImageIds.size > 0 ? Array.from(selectedImageIds) : (activeImage ? [activeImage.imageId] : []);
      if (idsToDelete.length === 0) {
        setStatusMessage('Select one or more radiographs to delete.');
        return;
      }
      const imagePreviews = idsToDelete.map(id => {
        const img = images.find(i => i.imageId === id);
        return img ? { imageId: img.imageId, publicUrl: img.publicUrl, slotNumber: img.iArrayPos ?? undefined } : null;
      }).filter(Boolean) as { imageId: string; publicUrl: string | null; slotNumber?: number }[];
      setDeleteConfirmOpen(true);
      return;
    }
    if (id === 'import') {
      if (!activeImage) {
        setStatusMessage(statusMessageFor('import', mode, false));
        return;
      }
      fileInputRef.current?.click();
      return;
    }
    if (id === 'flip-order') {
      setReverseOrder(value => !value);
      setStatusMessage('Patient order flipped.');
      return;
    }
    if (id === 'tile-grid') {
      setTiled(value => !value);
      setStatusMessage(tiled ? 'Tile grid restored.' : 'Dense tile grid enabled.');
      return;
    }
    if (id === 'recycle-bin') {
      setRecycleBinOpen(true);
      return;
    }
    if (id === 'toggle-left') {
      setLeftVisible(value => !value);
      return;
    }
    if (id === 'toggle-right') {
      setRightVisible(value => !value);
      return;
    }
    if (id === 'toggle-odontogram') {
      setOdontogramVisible(value => !value);
      return;
    }
    if (id === 'reset-view') {
      setLeftVisible(true);
      setRightVisible(true);
      setOdontogramVisible(true);
      setReverseOrder(false);
      setTiled(false);
      setLeftDrawerOpen(false);
      setRightDrawerOpen(false);
      setSlideshow(false);
      setStatusMessage('View reset.');
      return;
    }
    setStatusMessage(
      statusMessageFor(id, mode, activeImage !== null)
        || `${action?.label ?? id} is not available in ${mode === 'local' ? 'local fixture mode' : 'this workstation preview'}.`,
    );
  }

  function onStudyCreated(study: ClinicStudy) {
    setNewStudyOpen(false);
    setSelectedStudyId(study.studyId);
    setSelectedImageId(null);
    setStatusMessage('New study created.');
    onRefresh();
  }

  function onStudyUpdated(next: ClinicStudy) {
    setEditStudyOpen(false);
    setStatusMessage('Study updated.');
    onRefresh();
  }

  function onStudyDeleted() {
    setDeleteStudyOpen(false);
    setSelectedStudyId(null);
    setSelectedImageId(null);
    setStatusMessage('Study soft-deleted.');
    onRefresh();
  }

  function onFilterPresetApplied(presetName: string) {
    setFilterPresetsOpen(false);
    setStatusMessage(`Applied "${presetName}" filter preset.`);
    onRefresh();
  }

  function onVideoCameraSaved(imageId: string) {
    setVideoCameraOpen(false);
    setStatusMessage(`Camera snapshot saved as ${imageId}.`);
    onRefresh();
  }

  function onScanPanoramaSaved(count: number) {
    setScanPanoramaOpen(false);
    setStatusMessage(`Imported ${count} radiograph(s) into the study.`);
    onRefresh();
  }

  function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !activeImage) return;

    setPreviewUrl(URL.createObjectURL(file));
    setEditorOpen(true);
    setStatusMessage('Imported radiograph preview opened; nothing was saved.');
  }

  // Keyboard handler for Delete key
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // Ignore if focus is in an input, textarea, or select
      const target = event.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) {
        return;
      }
      if (event.key === 'Delete') {
        event.preventDefault();
        const idsToDelete = selectedImageIds.size > 0 ? Array.from(selectedImageIds) : (activeImage ? [activeImage.imageId] : []);
        if (idsToDelete.length > 0) {
          const imagePreviews = idsToDelete.map(id => {
            const img = images.find(i => i.imageId === id);
            return img ? { imageId: img.imageId, publicUrl: img.publicUrl, slotNumber: img.iArrayPos ?? undefined } : null;
          }).filter(Boolean) as { imageId: string; publicUrl: string | null; slotNumber?: number }[];
          setDeleteConfirmOpen(true);
        }
      }
    }
    function onOpenRecycleBin() {
      setRecycleBinOpen(true);
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('open-recycle-bin', onOpenRecycleBin);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('open-recycle-bin', onOpenRecycleBin);
    };
  }, [selectedImageIds, activeImage, images]);

  async function handleDeleteConfirm() {
    const idsToDelete = selectedImageIds.size > 0 ? Array.from(selectedImageIds) : (activeImage ? [activeImage.imageId] : []);
    if (idsToDelete.length === 0) {
      setStatusMessage('Select one or more radiographs to delete.');
      setDeleteConfirmOpen(false);
      return;
    }
    // Soft-delete the selected images in the database
    const db = await import('../../lib/ds-viewer/db.ts').then(m => m.openViewerDb());
    await softDeleteImages(db, idsToDelete);

    // Clear local React state
    setAnnotationOverrides(current => {
      const next = { ...current };
      for (const id of idsToDelete) {
        delete next[id];
      }
      return next;
    });
    setCommentOverrides(current => {
      const next = { ...current };
      for (const id of idsToDelete) {
        delete next[id];
      }
      return next;
    });
    setSelectedImageIds(new Set());
    setSelectedImageId(null);
    setStatusMessage(`Moved ${idsToDelete.length} radiograph(s) to Recycle Bin.`);
    onRefresh();
    setDeleteConfirmOpen(false);
  }

  async function handleRecycleBinRestore(ids: string[], type: 'image' | 'study') {
    const db = await import('../../lib/ds-viewer/db.ts').then(m => m.openViewerDb());
    if (type === 'image') {
      await restoreImages(db, ids);
    } else {
      for (const studyId of ids) {
        await restoreStudy(db, studyId);
      }
    }
    onRefresh();
    setStatusMessage(`Restored ${ids.length} ${type === 'image' ? 'radiograph(s)' : 'study(s)'}.`);
  }

  async function handleRecycleBinPermanentDelete(ids: string[], type: 'image' | 'study') {
    const db = await import('../../lib/ds-viewer/db.ts').then(m => m.openViewerDb());
    if (type === 'image') {
      await permanentDeleteImages(db, ids);
    } else {
      for (const studyId of ids) {
        await permanentDeleteStudy(db, studyId);
      }
    }
    onRefresh();
    setStatusMessage(`Permanently deleted ${ids.length} ${type === 'image' ? 'radiograph(s)' : 'study(s)'}.`);
  }

  function openStudy(studyId: string) {
    setSelectedStudyId(studyId);
    setSelectedImageId(null);
    setLeftDrawerOpen(false);
  }

  const inspectorPanel: ReactNode = (
    <ImageInspector
      study={activeStudy}
      image={activeImage}
      onEdit={() => setEditorOpen(true)}
      onSaved={(comments) => {
        if (activeImage) setCommentOverrides(current => ({ ...current, [activeImage.imageId]: comments }));
      }}
    />
  );

  const historyPanel: ReactNode = (
    <PatientStudyTree
      studies={visibleStudies}
      selectedStudyId={selectedStudyId}
      fixtureStudyIds={fixtureStudyIds}
      reverseOrder={reverseOrder}
      query={searchQuery}
      onQueryChange={setSearchQuery}
      onSelectStudy={openStudy}
    />
  );

  return (
    <main className={COCKPIT_SHELL_CLASSES}>
      <div className={COCKPIT_HEADER_CLASSES}>
        <MenuBar
          mode={mode}
          hasImage={activeImage !== null}
          onAction={handleAction}
        />

        <Toolbar
          mode={mode}
          hasImage={activeImage !== null}
          searchQuery={searchQuery}
          searchRef={searchRef}
          onSearchChange={setSearchQuery}
          onAction={handleAction}
        />
      </div>

      <div className={COCKPIT_CONTENT_CLASSES}>
        <div className={COCKPIT_INNER_CLASSES}>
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

          <div
            className={dynamicWorkspaceClasses(leftVisible, rightVisible)}
            style={
              {
                '--ds-workspace-columns': workspaceColumnTemplate(
                  leftVisible,
                  rightVisible,
                  panelSizes.left,
                  panelSizes.right,
                ),
              } as CSSProperties
            }
          >
            {leftVisible && (
              <Splitter
                direction="vertical"
                size={panelSizes.left}
                minSize={PANEL_LIMITS.left.min}
                maxSize={PANEL_LIMITS.left.max}
                defaultSize={PANEL_LIMITS.left.default}
                onChange={setLeftSize}
                className="hidden min-h-0 lg:block"
                contentClassName="h-full"
              >
                {historyPanel}
              </Splitter>
            )}

            <section className={WORKSTATION_CLASSES} aria-label="Clinical workstation">
              {odontogramVisible && (
                <Splitter
                  direction="horizontal"
                  size={panelSizes.odontogram}
                  minSize={PANEL_LIMITS.odontogram.min}
                  maxSize={PANEL_LIMITS.odontogram.max}
                  defaultSize={PANEL_LIMITS.odontogram.default}
                  onChange={setOdontogramSize}
                  className="shrink-0"
                  contentClassName="h-full overflow-y-auto"
                  style={{ height: panelSizes.odontogram }}
                >
                  <OdontogramBar
                    key={selectedImageId ?? 'no-image'}
                    tLocationRaw={tLocationRaw}
                    dentition={dentition}
                    notation={notation}
                    onNotationChange={setNotation}
                    onCommit={(raw) => {
                      if (activeImage) setToothOverrides(current => ({ ...current, [activeImage.imageId]: raw }));
                    }}
                  />
                </Splitter>
              )}

              <StudyViewport
                study={activeStudy}
                images={studyImages}
                selectedImageId={selectedImageId}
                selectedImageIds={selectedImageIds}
                onSelect={setSelectedImageId}
                onSelectMultiple={setSelectedImageIds}
                pinnedStudies={pinnedStudies}
                onEdit={(imageId) => {
                  setSelectedImageId(imageId);
                  setEditorOpen(true);
                }}
                onOpenStudy={openStudy}
                tileLayout={tiled}
              />
              {slideshow && <p className="ds-floating-label">Slideshow running.</p>}
            </section>

            {rightVisible && (
              <Splitter
                direction="vertical"
                size={panelSizes.right}
                minSize={PANEL_LIMITS.right.min}
                maxSize={PANEL_LIMITS.right.max}
                defaultSize={PANEL_LIMITS.right.default}
                onChange={setRightSize}
                handleSide="start"
                className="hidden min-h-0 lg:flex lg:flex-col"
                contentClassName="flex min-h-0 flex-1 flex-col overflow-hidden"
              >
                <div className="min-h-0 flex-1 overflow-y-auto">{inspectorPanel}</div>
                <SyncStorageCard
                  studies={studies}
                  images={images}
                  outbox={outbox}
                />
              </Splitter>
            )}
          </div>
        </div>
      </div>

      <Drawer side="left" open={leftDrawerOpen} title="Recent History" onClose={() => setLeftDrawerOpen(false)}>
        {historyPanel}
      </Drawer>
      <Drawer side="right" open={rightDrawerOpen} title="ImageInfo" onClose={() => setRightDrawerOpen(false)}>
        {inspectorPanel}
      </Drawer>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        aria-label="Import radiograph preview"
        className="hidden"
        onChange={handleImportFile}
      />

      {editorOpen && editorImage && (
        <EditorDrawer
          image={editorImage}
          studyImages={studyImages}
          mode={mode}
          readOnly={previewUrl !== null}
          onClose={() => {
            setEditorOpen(false);
            setPreviewUrl(null);
          }}
          onSaved={(annotations, imageId) => {
            setAnnotationOverrides(current => ({ ...current, [imageId]: annotations }));
          }}
        />
      )}

      {newStudyOpen && (
        <NewPatientStudyModal
          studies={studies}
          mode={mode}
          onClose={() => setNewStudyOpen(false)}
          onStudyCreated={onStudyCreated}
        />
      )}
      {editStudyOpen && activeStudy && (
        <EditPatientStudyModal
          study={activeStudy}
          mode={mode}
          onClose={() => setEditStudyOpen(false)}
          onStudyUpdated={onStudyUpdated}
        />
      )}
      {deleteStudyOpen && activeStudy && (
        <DeleteStudyModal
          study={activeStudy}
          images={studyImages}
          mode={mode}
          onClose={() => setDeleteStudyOpen(false)}
          onStudyDeleted={onStudyDeleted}
        />
      )}
      {filterPresetsOpen && activeImage && (
        <FilterPresetsModal
          image={activeImage}
          mode={mode}
          onClose={() => setFilterPresetsOpen(false)}
          onPresetApplied={onFilterPresetApplied}
        />
      )}
      {videoCameraOpen && (
        <VideoCameraModal
          study={activeStudy ?? null}
          mode={mode}
          onClose={() => setVideoCameraOpen(false)}
          onSaved={onVideoCameraSaved}
        />
      )}
      {scanPanoramaOpen && (
        <ScanPanoramaModal
          study={activeStudy ?? null}
          mode={mode}
          onClose={() => setScanPanoramaOpen(false)}
          onSaved={onScanPanoramaSaved}
        />
      )}
      {shortcutsOpen && (
        <ShortcutsInfoModal onClose={() => setShortcutsOpen(false)} />
      )}
      {aboutOpen && <AboutModal onClose={() => setAboutOpen(false)} />}

      {captureOpen && (
        <SensorCapturePanel
          study={activeStudy}
          images={images}
          mode={mode}
          onClose={() => setCaptureOpen(false)}
          onSaved={(saved) => {
            onRefresh();
            setStatusMessage(`Saved local radiograph ${saved.storagePath.split(/[\\/]/).pop() || saved.imageId}.`);
          }}
        />
      )}
      {deleteConfirmOpen && (
        <DeleteConfirmModal
          isOpen={deleteConfirmOpen}
          onClose={() => setDeleteConfirmOpen(false)}
          onConfirm={handleDeleteConfirm}
          imageCount={selectedImageIds.size}
          studyCount={0}
          imagePreviews={Array.from(selectedImageIds).map(id => {
            const img = images.find(i => i.imageId === id);
            return img ? { imageId: img.imageId, publicUrl: img.publicUrl, slotNumber: img.iArrayPos ?? undefined } : null;
          }).filter(Boolean) as { imageId: string; publicUrl: string | null; slotNumber?: number }[]}
          studyPreviews={[]}
        />
      )}
      {recycleBinOpen && (
        <RecycleBinView
          isOpen={recycleBinOpen}
          onClose={() => setRecycleBinOpen(false)}
          studies={studies}
          images={images}
          onRestore={(ids, type) => handleRecycleBinRestore(ids, type)}
          onPermanentDelete={(ids, type) => handleRecycleBinPermanentDelete(ids, type)}
        />
      )}
    </main>
  );
}
