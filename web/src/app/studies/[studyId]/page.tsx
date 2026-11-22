'use client';

import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { openViewerDb } from '../../../lib/ds-viewer/db.ts';
import { buildPatientHref, decodeRouteParam } from '../../../lib/ds-viewer/deeplinks.ts';
import { filterVisibleImages, filterVisibleStudies } from '../../../lib/ds-viewer/sync.ts';
import type { ClinicImage, ClinicStudy } from '../../../lib/ds-viewer/types.ts';

type LoadState = 'loading' | 'ready' | 'unavailable';

export default function StudyPage({ params }: { params: Promise<{ studyId: string }> }) {
  const { studyId: routeStudyId } = use(params);
  const studyId = decodeRouteParam(routeStudyId);
  const [study, setStudy] = useState<ClinicStudy | null>(null);
  const [images, setImages] = useState<ClinicImage[]>([]);
  const [state, setState] = useState<LoadState>('loading');

  useEffect(() => {
    let active = true;
    const db = openViewerDb();
    Promise.all([
      db.studies.get(studyId),
      db.images.where('studyId').equals(studyId).toArray(),
    ])
      .then(([row, rows]) => {
        if (!active) return;
        const visible = row ? filterVisibleStudies([row]) : [];
        setStudy(visible[0] ?? null);
        setImages(visible.length ? filterVisibleImages(rows) : []);
        setState('ready');
      })
      .catch(() => {
        if (active) setState('unavailable');
      });
    return () => {
      active = false;
    };
  }, [studyId]);

  return (
    <main className="min-h-screen bg-clinical-canvas px-5 py-10 sm:px-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="ds-floating-label">DS Viewer · Study</p>
            <h1 className="mt-1 break-all text-2xl font-semibold tracking-tight text-clinical-ink">
              {study?.sDescription || studyId || 'Unspecified study'}
            </h1>
            <p className="mt-2 text-sm text-clinical-muted">Offline radiograph index for this study.</p>
          </div>
          <Link
            href={study ? buildPatientHref(study.patientNo) : '/'}
            className="ds-rim rounded-xl bg-clinical-surface/50 px-4 py-2 text-sm text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
          >
            {study ? 'Patient studies' : 'All studies'}
          </Link>
        </header>

        {state === 'loading' ? (
          <p role="status" aria-live="polite" className="ds-floating-label">
            Reading offline study metadata…
          </p>
        ) : state === 'unavailable' ? (
          <p role="alert" className="ds-rim rounded-xl bg-clinical-surface/60 p-4 text-sm text-clinical-ink">
            Offline storage is unavailable on this device.
          </p>
        ) : !study ? (
          <p className="ds-glass rounded-2xl p-5 text-sm text-clinical-muted">
            Study not found or metadata not synced yet. Sign in and sync from the home page, then open this link again.
          </p>
        ) : (
          <>
            <section className="ds-glass rounded-2xl p-5 sm:p-6" aria-label="Study details">
              <dl className="grid gap-4 sm:grid-cols-2">
                <div>
                  <dt className="ds-floating-label">Patient</dt>
                  <dd className="mt-1 break-words text-sm text-clinical-ink">
                    {study.patientName || study.patientNo || 'Unnamed patient'}
                  </dd>
                </div>
                <div>
                  <dt className="ds-floating-label">Study date</dt>
                  <dd className="mt-1 text-sm text-clinical-ink">
                    <time dateTime={study.studyDate || undefined}>
                      {study.studyDate || 'Date unavailable'}
                    </time>
                  </dd>
                </div>
              </dl>
              <p className="ds-floating-label mt-4 break-all">Study ID: {study.studyId}</p>
            </section>

            {/* TODO(Task 8): mount <StudyGrid> here */}
            <section className="ds-glass rounded-2xl p-5 sm:p-6" aria-label="Study images">
              <p className="ds-floating-label">Study grid loading in the next build</p>
              <p role="status" aria-live="polite" className="ds-floating-label mt-2">
                {images.length} visible images
              </p>
              {images.length === 0 ? (
                <p className="ds-rim mt-4 rounded-xl bg-clinical-surface/60 p-4 text-sm text-clinical-muted">
                  No images are available for this study yet.
                </p>
              ) : (
                <ul className="mt-4 space-y-2">
                  {images.map(image => (
                    <li key={image.imageId} className="ds-rim rounded-xl bg-clinical-surface/50 px-4 py-3">
                      <span className="break-all font-medium text-clinical-ink">{image.imageId}</span>
                      <span className="ds-floating-label ml-3">
                        {study.studyDate || 'Date unavailable'}
                        {image.iArrayPos !== null ? ` · position ${image.iArrayPos}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
