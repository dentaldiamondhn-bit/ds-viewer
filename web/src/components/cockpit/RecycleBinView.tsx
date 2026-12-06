'use client';

import { useEffect, useState } from 'react';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { filterVisibleStudies, filterVisibleImages } from '../../lib/ds-viewer/sync.ts';
import type { ClinicStudy, ClinicImage } from '../../lib/ds-viewer/types.ts';
import { downloadRadiograph } from './importExport.ts';

interface RecycleBinViewProps {
  isOpen: boolean;
  onClose: () => void;
  studies: ClinicStudy[];
  images: ClinicImage[];
  onRestore: (ids: string[], type: 'image' | 'study') => void;
  onPermanentDelete: (ids: string[], type: 'image' | 'study') => void;
}

export default function RecycleBinView({
  isOpen,
  onClose,
  studies,
  images,
  onRestore,
  onPermanentDelete,
}: RecycleBinViewProps) {
  const [activeTab, setActiveTab] = useState<'images' | 'studies'>('images');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState<{
    ids: string[];
    type: 'image' | 'study';
  } | null>(null);
  const [emptyConfirm, setEmptyConfirm] = useState(false);

  const deletedImages = images.filter(i => i.isDeleted);
  const deletedStudies = studies.filter(s => s.isDeleted);

  const handleSelectAll = () => {
    if (activeTab === 'images') {
      const allIds = images.filter(i => i.isDeleted).map(i => i.imageId);
      if (selectedIds.size === images.filter(i => i.isDeleted).length) {
        setSelectedIds(new Set());
      } else {
        setSelectedIds(new Set(allIds));
      }
    } else {
      const allIds = studies.filter(s => s.isDeleted).map(s => s.studyId);
      if (selectedIds.size === studies.filter(s => s.isDeleted).length) {
        setSelectedIds(new Set());
      } else {
        setSelectedIds(new Set(allIds));
      }
    }
  };

  const handleRestore = () => {
    if (selectedIds.size === 0) return;
    onRestore(Array.from(selectedIds), activeTab === 'images' ? 'image' : 'study');
    setSelectedIds(new Set());
  };

  const handlePermanentDelete = () => {
    if (selectedIds.size === 0) return;
    setConfirmPermanentDelete({ ids: Array.from(selectedIds), type: activeTab === 'images' ? 'image' : 'study' });
  };

  const handleConfirmPermanentDelete = () => {
    if (!confirmPermanentDelete) return;
    onPermanentDelete(confirmPermanentDelete.ids, confirmPermanentDelete.type);
    setConfirmPermanentDelete(null);
    setSelectedIds(new Set());
  };

  const handleEmptyConfirm = () => {
    setEmptyConfirm(true);
  };

  const handleConfirmEmpty = async () => {
    const db = await import('../../lib/ds-viewer/db.ts').then(m => m.openViewerDb());
    if (activeTab === 'images') {
      const ids = images.filter(i => i.isDeleted).map(i => i.imageId);
      await db.images.where('imageId').anyOf(ids).delete();
      await db.captureBlobs.where('imageId').anyOf(ids).delete();
      await db.sensorFrames.where('imageId').anyOf(ids).delete();
    } else {
      const ids = studies.filter(s => s.isDeleted).map(s => s.studyId);
      await db.studies.where('studyId').anyOf(ids).delete();
      const imagesToDelete = images.filter(i => ids.includes(i.studyId));
      await db.images.where('imageId').anyOf(imagesToDelete.map(i => i.imageId)).delete();
      await db.captureBlobs.where('imageId').anyOf(imagesToDelete.map(i => i.imageId)).delete();
      await db.sensorFrames.where('imageId').anyOf(imagesToDelete.map(i => i.imageId)).delete();
    }
    setEmptyConfirm(false);
  };

  if (!isOpen) return null;

  const renderImagesTab = () => {
    if (deletedImages.length === 0) {
      return (
        <div className="ds-rim flex h-64 items-center justify-center rounded-xl bg-white/5 text-clinical-muted">
          No deleted radiographs.
        </div>
      );
    }

    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs text-clinical-muted">
            {selectedIds.size > 0 ? `${selectedIds.size} selected` : ''}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const allIds = images.filter(i => i.isDeleted).map(i => i.imageId);
                if (selectedIds.size === images.filter(i => i.isDeleted).length) {
                  setSelectedIds(new Set());
                } else {
                  setSelectedIds(new Set(allIds));
                }
              }}
              className="ds-rim rounded-lg px-2 py-1 text-[0.65rem] text-clinical-muted outline-none transition hover:bg-white/10"
            >
              {selectedIds.size === images.filter(i => i.isDeleted).length ? 'Deselect All' : 'Select All'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (selectedIds.size === 0) return;
                const ids = Array.from(selectedIds);
                onRestore(ids, 'image');
                setSelectedIds(new Set());
              }}
              disabled={selectedIds.size === 0}
              className="ds-rim rounded-lg px-2 py-1 text-[0.65rem] font-medium text-clinical-ink outline-none transition hover:bg-white/10 disabled:opacity-40"
            >
              Restore ({selectedIds.size})
            </button>
            <button
              type="button"
              onClick={() => {
                if (selectedIds.size === 0) return;
                setConfirmPermanentDelete({ ids: Array.from(selectedIds), type: 'image' });
              }}
              disabled={selectedIds.size === 0}
              className="rounded-lg bg-rose-500/80 text-white px-2 py-1 text-[0.65rem] font-medium outline-none transition hover:bg-rose-500 disabled:opacity-40"
            >
              Delete Permanently ({selectedIds.size})
            </button>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {images.filter(i => i.isDeleted).map((img, idx) => (
            <div
              key={img.imageId}
              className={`ds-rim relative overflow-hidden rounded-xl bg-neutral-950/90 border border-white/10 ${
                selectedIds.has(img.imageId) ? 'ring-2 ring-sky-400 bg-sky-500/10' : 'border-white/10'
              }`}
            >
              <input
                type="checkbox"
                checked={selectedIds.has(img.imageId)}
                onChange={(e) => {
                  const newSelection = new Set(selectedIds);
                  if (e.target.checked) {
                    newSelection.add(img.imageId);
                  } else {
                    newSelection.delete(img.imageId);
                  }
                  setSelectedIds(newSelection);
                }}
                className="absolute top-1 right-1 z-10 h-5 w-5 rounded border-white/30 bg-white/10 text-clinical-accent focus:ring-2 focus:ring-clinical-accent"
              />
              {img.publicUrl ? (
                <img
                  src={img.publicUrl}
                  alt={`Deleted radiograph: ${img.imageId}`}
                  className="w-full h-40 object-cover"
                />
              ) : (
                <div className="w-full h-40 flex items-center justify-center bg-neutral-900">
                  <span className="text-xs text-white/50">No preview</span>
                </div>
              )}
              <div className="p-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-clinical-ink truncate">
                    {img.iArrayPos !== null ? `Slot ${img.iArrayPos + 1}` : `Image ${idx + 1}`}
                  </span>
                </div>
                <p className="text-clinical-muted truncate">
                  {new Date(img.tLocationRaw || Date.now()).toLocaleDateString()}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderStudiesTab = () => {
    if (deletedStudies.length === 0) {
      return (
        <div className="ds-rim flex h-64 items-center justify-center rounded-xl bg-white/5 text-clinical-muted">
          No deleted studies.
        </div>
      );
    }

    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs text-clinical-muted">
            {selectedIds.size > 0 ? `${selectedIds.size} selected` : ''}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const allIds = studies.filter(s => s.isDeleted).map(s => s.studyId);
                if (selectedIds.size === studies.filter(s => s.isDeleted).length) {
                  setSelectedIds(new Set());
                } else {
                  setSelectedIds(new Set(allIds));
                }
              }}
              className="ds-rim rounded-lg px-2 py-1 text-[0.65rem] text-clinical-muted outline-none transition hover:bg-white/10"
            >
              {selectedIds.size === studies.filter(s => s.isDeleted).length ? 'Deselect All' : 'Select All'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (selectedIds.size === 0) return;
                const ids = Array.from(selectedIds);
                onRestore(ids, 'study');
                setSelectedIds(new Set());
              }}
              disabled={selectedIds.size === 0}
              className="ds-rim rounded-lg px-2 py-1 text-[0.65rem] font-medium text-clinical-ink outline-none transition hover:bg-white/10 disabled:opacity-40"
            >
              Restore ({selectedIds.size})
            </button>
            <button
              type="button"
              onClick={() => {
                if (selectedIds.size === 0) return;
                setConfirmPermanentDelete({ ids: Array.from(selectedIds), type: 'study' });
              }}
              disabled={selectedIds.size === 0}
              className="rounded-lg bg-rose-500/80 text-white px-2 py-1 text-[0.65rem] font-medium outline-none transition hover:bg-rose-500 disabled:opacity-40"
            >
              Delete Permanently ({selectedIds.size})
            </button>
          </div>
        </div>
        <div className="space-y-2">
          {studies.filter(s => s.isDeleted).map(study => (
            <div
              key={study.studyId}
              className={`ds-rim rounded-xl border border-white/10 bg-white/5 p-3 ${
                selectedIds.has(study.studyId) ? 'ring-2 ring-sky-400 bg-sky-500/10' : ''
              }`}
            >
              <input
                type="checkbox"
                checked={selectedIds.has(study.studyId)}
                onChange={(e) => {
                  const newSelection = new Set(selectedIds);
                  if (e.target.checked) {
                    newSelection.add(study.studyId);
                  } else {
                    newSelection.delete(study.studyId);
                  }
                  setSelectedIds(newSelection);
                }}
                className="h-5 w-5 rounded border-white/30 bg-white/10 text-clinical-accent focus:ring-2 focus:ring-clinical-accent"
              />
              <div className="flex-1 min-w-0">
                <p className="font-medium text-clinical-ink truncate">
                  {study.patientName} · {study.sDescription || 'No description'}
                </p>
                <p className="text-xs text-clinical-muted">
                  {new Date(study.studyDate).toLocaleDateString()} · {study.sAlignment || 'Unknown'} layout
                </p>
              </div>
              {study.remoteId && (
                <span className="text-[0.55rem] text-amber-400">Legacy</span>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="ds-glass ds-rim w-full max-w-5xl h-[90vh] max-h-[90vh] flex flex-col overflow-hidden rounded-2xl">
        <header className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
          <div>
            <h2 className="text-base font-semibold text-clinical-ink">Recycle Bin</h2>
            <p className="text-xs text-clinical-muted">
              Deleted items can be restored or permanently deleted.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEmptyConfirm(true)}
              disabled={images.filter(i => i.isDeleted).length === 0 && studies.filter(s => s.isDeleted).length === 0}
              className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-muted outline-none hover:bg-rose-500/20 hover:text-rose-400 focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-40"
            >
              Empty Recycle Bin
            </button>
            <button
              type="button"
              onClick={onClose}
              className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-clinical-accent"
            >
              Close
            </button>
          </div>
        </header>

        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Tabs */}
          <div className="flex items-center gap-1 px-4 py-2 border-b border-white/10">
            <button
              type="button"
              onClick={() => { setActiveTab('images'); setSelectedIds(new Set()); }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${activeTab === 'images' ? 'bg-white/20 text-white' : 'text-clinical-muted hover:text-white'}`}
            >
              Deleted Radiographs ({images.filter(i => i.isDeleted).length})
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('studies'); setSelectedIds(new Set()); }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${activeTab === 'studies' ? 'bg-white/20 text-white' : 'text-clinical-muted hover:text-white'}`}
            >
              Deleted Studies ({studies.filter(s => s.isDeleted).length})
            </button>
          </div>

          {/* Content */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4">
            {activeTab === 'images' ? renderImagesTab() : renderStudiesTab()}
          </div>
        </div>

        {/* Permanent Delete Confirmation Modal */}
        {confirmPermanentDelete && (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
            <div className="ds-glass ds-rim w-full max-w-md rounded-2xl p-6 shadow-2xl">
              <h3 className="text-lg font-semibold text-clinical-ink mb-4">
                Permanently Delete {confirmPermanentDelete.type === 'image' ? 'Radiographs' : 'Studies'}?
              </h3>
              <p className="text-sm text-clinical-muted mb-4">
                This action cannot be undone. {confirmPermanentDelete.ids.length} item(s) will be permanently removed from the database and storage.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmPermanentDelete(null)}
                  className="ds-rim rounded-lg px-4 py-2 text-sm text-clinical-ink outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-clinical-accent"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmPermanentDelete}
                  className="rounded-lg bg-rose-500/80 text-white px-4 py-2 text-sm font-medium outline-none hover:bg-rose-500 focus-visible:ring-2 focus-visible:ring-rose-400"
                >
                  Delete Permanently
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Empty Recycle Bin Confirmation Modal */}
        {emptyConfirm && (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
            <div className="ds-glass ds-rim w-full max-w-md rounded-2xl p-6 shadow-2xl">
              <h3 className="text-lg font-semibold text-clinical-ink mb-4">Empty Recycle Bin?</h3>
              <p className="text-sm text-clinical-muted mb-4">
                This will permanently delete all {images.filter(i => i.isDeleted).length + studies.filter(s => s.isDeleted).length} item(s) in the Recycle Bin. This action cannot be undone.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEmptyConfirm(false)}
                  className="ds-rim rounded-lg px-4 py-2 text-sm text-clinical-ink outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-clinical-accent"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmEmpty}
                  className="rounded-lg bg-rose-500/80 text-white px-4 py-2 text-sm font-medium outline-none hover:bg-rose-500 focus-visible:ring-2 focus-visible:ring-rose-400"
                >
                  Empty Recycle Bin
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}