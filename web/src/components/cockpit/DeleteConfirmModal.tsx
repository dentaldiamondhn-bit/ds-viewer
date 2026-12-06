'use client';

import { useEffect, useRef } from 'react';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';

interface DeleteConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  imageCount: number;
  studyCount: number;
  imagePreviews?: { imageId: string; publicUrl: string | null; slotNumber?: number }[];
  studyPreviews?: { studyId: string; patientName: string; studyDate: string }[];
}

export default function DeleteConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  imageCount,
  studyCount,
  imagePreviews = [],
  studyPreviews = [],
}: DeleteConfirmModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      previousFocusRef.current = document.activeElement as HTMLElement;
      modalRef.current?.focus();
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
      previousFocusRef.current?.focus();
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const totalItems = imageCount + studyCount;
  const isMultiple = totalItems > 1;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-confirm-title"
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        className="ds-glass ds-rim w-full max-w-md rounded-2xl p-6 shadow-2xl"
      >
        <h2 id="delete-confirm-title" className="text-lg font-semibold text-clinical-ink mb-4">
          {isMultiple ? 'Move to Recycle Bin' : 'Move to Recycle Bin'}
        </h2>

        <div className="space-y-3 text-sm text-clinical-ink">
          <p className="font-medium">
            {imageCount > 0 && studyCount > 0
              ? `Move ${imageCount} radiograph${imageCount > 1 ? 's' : ''} and ${studyCount} study${studyCount > 1 ? 's' : ''} to the Recycle Bin?`
              : imageCount > 0
                ? `Move ${imageCount} radiograph${imageCount > 1 ? 's' : ''} to the Recycle Bin?`
                : `Move ${studyCount} study${studyCount > 1 ? 's' : ''} to the Recycle Bin?`}
          </p>

          <p className="text-clinical-muted text-xs">
            Items can be restored from the Recycle Bin until permanently deleted.
          </p>

          {(imagePreviews && imagePreviews.length > 0) && (
            <div className="max-h-40 overflow-y-auto space-y-2 border-t border-white/10 pt-3">
              <p className="font-medium text-xs text-clinical-muted">Radiographs:</p>
              <div className="flex flex-wrap gap-2">
                {imagePreviews.slice(0, 6).map((img, idx) => (
                  <div
                    key={img.imageId}
                    className="flex items-center gap-2 rounded bg-white/5 px-2 py-1 text-xs"
                  >
                    {img.publicUrl && (
                      <img
                        src={img.publicUrl}
                        alt=""
                        className="h-8 w-8 object-cover rounded"
                      />
                    )}
                    <span className="text-clinical-ink truncate max-w-[120px]">
                      {img.slotNumber ? `Slot ${img.slotNumber}` : `Image ${idx + 1}`}
                    </span>
                  </div>
                ))}
                {imagePreviews.length > 6 && (
                  <span className="text-xs text-clinical-muted">
                    +{imagePreviews.length - 6} more
                  </span>
                )}
              </div>
            </div>
          )}

          {(studyPreviews && studyPreviews.length > 0) && (
            <div className="max-h-40 overflow-y-auto space-y-2 border-t border-white/10 pt-3">
              <p className="font-medium text-xs text-clinical-muted">Studies:</p>
              <div className="space-y-1">
                {studyPreviews.slice(0, 4).map((study) => (
                  <div
                    key={study.studyId}
                    className="rounded bg-white/5 px-2 py-1 text-xs"
                  >
                    <span className="text-clinical-ink">{study.patientName}</span>
                    <span className="text-clinical-muted ml-2">
                      {new Date(study.studyDate).toLocaleDateString()}
                    </span>
                  </div>
                ))}
                {studyPreviews.length > 4 && (
                  <span className="text-xs text-clinical-muted">
                    +{studyPreviews.length - 4} more
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 mt-6 pt-4 border-t border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="ds-rim rounded-lg px-4 py-2 text-sm text-clinical-ink outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-clinical-accent"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-rose-500/80 text-white px-4 py-2 text-sm font-medium outline-none hover:bg-rose-500 focus-visible:ring-2 focus-visible:ring-rose-400"
          >
            Move to Recycle Bin
          </button>
        </div>
      </div>
    </div>
  );
}