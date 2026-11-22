'use client';

import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { openViewerDb } from '../../../lib/ds-viewer/db.ts';
import { buildStudyHref, decodeRouteParam } from '../../../lib/ds-viewer/deeplinks.ts';
import { filterVisibleStudies } from '../../../lib/ds-viewer/sync.ts';
import type { ClinicStudy } from '../../../lib/ds-viewer/types.ts';

type LoadState = 'loading' | 'ready' | 'unavailable';

export default function PatientPage({ params }: { params: Promise<{ patientNo: string }> }) {
  const { patientNo: routePatientNo } = use(params);
  const patientNo = decodeRouteParam(routePatientNo);
  const [studies, setStudies] = useState<ClinicStudy[]>([]);
  const [state, setState] = useState<LoadState>('loading');

  useEffect(() => {
    let active = true;
    openViewerDb()
      .studies.where('patientNo').equals(patientNo).toArray()
      .then(rows => {
        if (!active) return;
        setStudies(filterVisibleStudies(rows));
        setState('ready');
      })
      .catch(() => {
        if (active) setState('unavailable');
      });
    return () => {
      active = false;
    };
  }, [patientNo]);

  return (
    <main className="min-h-screen bg-clinical-canvas px-5 py-10 sm:px-8">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="ds-floating-label">DS Viewer · Patient</p>
            <h1 className="mt-1 break-words text-2xl font-semibold tracking-tight text-clinical-ink">
              {patientNo || 'Unspecified patient'}
            </h1>
            <p className="mt-2 text-sm text-clinical-muted">Studies available in the offline index.</p>
          </div>
          <Link
            href="/"
            className="ds-rim rounded-xl bg-clinical-surface/50 px-4 py-2 text-sm text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
          >
            All studies
          </Link>
        </header>

        <p role="status" aria-live="polite" className="ds-floating-label">
          {state === 'loading' ? 'Reading offline studies…' : `${studies.length} visible studies`}
        </p>

        {state === 'unavailable' ? (
          <p role="alert" className="ds-rim rounded-xl bg-clinical-surface/60 p-4 text-sm text-clinical-ink">
            Offline storage is unavailable on this device.
          </p>
        ) : state === 'ready' && studies.length === 0 ? (
          <p className="ds-glass rounded-2xl p-5 text-sm text-clinical-muted">
            Patient not found or metadata not synced yet. Sign in and sync from the home page, then open this link again.
          </p>
        ) : state === 'ready' ? (
          <ul className="space-y-3">
            {studies.map(study => (
              <li key={study.studyId}>
                <Link
                  href={buildStudyHref(study.studyId)}
                  className="ds-glass block rounded-2xl px-4 py-4 outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent sm:px-5"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium text-clinical-ink">{study.patientName || 'Unnamed patient'}</p>
                    <time className="ds-floating-label" dateTime={study.studyDate || undefined}>
                      {study.studyDate || 'Date unavailable'}
                    </time>
                  </div>
                  <p className="mt-1 text-sm text-clinical-muted">{study.sDescription || 'No description'}</p>
                  <p className="ds-floating-label mt-2 break-all">{study.studyId}</p>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </main>
  );
}
