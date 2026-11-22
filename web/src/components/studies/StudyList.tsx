'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { filterStudiesForClinic, filterVisibleStudies } from '../../lib/ds-viewer/sync.ts';
import type { ClinicStudy } from '../../lib/ds-viewer/types.ts';

interface StudyListProps {
  refreshKey?: number;
  /** Null when signed out: Dexie then holds only the last synced clinic's rows. */
  clinicId?: string | null;
}

/** Reload from Dexie whenever a successful sync increments the parent's key. */
export default function StudyList({ refreshKey = 0, clinicId = null }: StudyListProps) {
  const [studies, setStudies] = useState<ClinicStudy[]>([]);
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    setLoaded(false);
    openViewerDb()
      .studies.toArray()
      .then((rows) => {
        if (!active) return;
        setStudies(rows);
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setUnavailable(true);
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [refreshKey, clinicId]);

  const { visible, visibleTotal } = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const scoped = clinicId === null ? studies : filterStudiesForClinic(studies, clinicId);
    const rows = filterVisibleStudies(scoped);
    return {
      visible: rows
        .filter(study =>
          needle === '' ||
          [study.patientName, study.patientNo, study.sDescription, study.studyDate]
            .some(value => value.toLowerCase().includes(needle)),
        )
        .sort((a, b) =>
          b.studyDate.localeCompare(a.studyDate) ||
          a.patientName.localeCompare(b.patientName) ||
          a.studyId.localeCompare(b.studyId),
        ),
      visibleTotal: rows.length,
    };
  }, [studies, query, clinicId]);

  return (
    <section className="ds-glass rounded-2xl p-5 sm:p-6" aria-label="Study search">
      <div className="relative">
        <input
          id="study-search"
          type="search"
          placeholder=" "
          value={query}
          onChange={event => setQuery(event.target.value)}
          className="peer ds-rim h-14 w-full rounded-xl bg-clinical-surface/50 px-4 pb-2 pt-6 text-clinical-ink outline-none placeholder:text-transparent focus:border-clinical-accent focus:ring-1 focus:ring-clinical-accent"
        />
        <label htmlFor="study-search" className="ds-floating-label pointer-events-none absolute left-4 top-1.5 origin-left transition-transform duration-150 peer-placeholder-shown:translate-y-2 peer-placeholder-shown:scale-110 peer-focus:translate-y-0 peer-focus:scale-100">
          Search patient, description or date
        </label>
      </div>

      <p className="ds-floating-label mt-3" aria-live="polite">
        {loaded ? `${visible.length} of ${visibleTotal} studies` : 'Loading offline studies…'}
      </p>

      {unavailable ? (
        <p role="alert" className="ds-rim mt-4 rounded-xl bg-clinical-surface/60 p-4 text-sm text-clinical-ink">
          Offline storage is unavailable on this device.
        </p>
      ) : visible.length === 0 ? (
        <p className="ds-rim mt-4 rounded-xl bg-clinical-surface/60 p-4 text-sm text-clinical-muted">
          {loaded ? 'No studies match this search.' : 'Loading offline studies…'}
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {visible.map(study => (
            <li key={study.studyId}>
              <Link
                href={`/studies/${encodeURIComponent(study.studyId)}`}
                className="ds-rim block rounded-xl bg-clinical-surface/50 px-4 py-3 outline-none transition hover:border-clinical-accent hover:bg-clinical-accent/5 focus-visible:ring-2 focus-visible:ring-clinical-accent"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium text-clinical-ink">{study.patientName || study.patientNo || 'Unnamed patient'}</p>
                  <time className="ds-floating-label" dateTime={study.studyDate || undefined}>
                    {study.studyDate || 'Date unavailable'}
                  </time>
                </div>
                <p className="mt-1 text-sm text-clinical-muted">{study.sDescription || 'No description'}</p>
                {study.patientNo && <p className="ds-floating-label mt-1">{study.patientNo}</p>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
