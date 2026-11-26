'use client';

import { useMemo, useState } from 'react';
import { resolveLayout } from '../../lib/ds-viewer/layouts.ts';
import type { ClinicStudy } from '../../lib/ds-viewer/types.ts';
import { buildPatientTree, filterPatientTree, formatStudyTimestamp } from './patientTree.ts';

export interface PatientStudyTreeProps {
  studies: readonly ClinicStudy[];
  selectedStudyId: string | null;
  fixtureStudyIds: readonly string[];
  query: string;
  onQueryChange: (value: string) => void;
  onSelectStudy: (studyId: string) => void;
}

/** Left pane: patient/study tree with pinning, expansion and patient search. */
export default function PatientStudyTree({
  studies,
  selectedStudyId,
  fixtureStudyIds,
  query,
  onQueryChange,
  onSelectStudy,
}: PatientStudyTreeProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const pinned = useMemo(() => new Set(fixtureStudyIds), [fixtureStudyIds.join('|')]);
  const groups = useMemo(
    () => filterPatientTree(buildPatientTree(studies, fixtureStudyIds), query),
    [studies, fixtureStudyIds.join('|'), query],
  );

  function toggleGroup(key: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <section className="ds-glass flex max-h-full flex-col rounded-2xl p-4" aria-label="Recent History">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-clinical-ink">Recent History</h2>
        <span className="ds-floating-label">Patient Data</span>
      </div>
      <input
        type="search"
        value={query}
        onChange={event => onQueryChange(event.target.value)}
        placeholder="Search Patient ID, Last Name, First Name..."
        aria-label="Search Patient ID, Last Name, First Name..."
        className="ds-rim mt-3 h-8 w-full rounded-lg bg-clinical-surface/60 px-3 text-xs text-clinical-ink outline-none placeholder:text-clinical-muted focus:border-clinical-accent"
      />

      <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {groups.map((group) => {
          const isCollapsed = collapsed.has(group.key);
          return (
            <div key={group.key}>
              <button
                type="button"
                onClick={() => toggleGroup(group.key)}
                aria-expanded={!isCollapsed}
                className="ds-rim flex w-full items-center justify-between gap-2 rounded-lg bg-clinical-surface/40 px-3 py-2 text-left text-xs text-clinical-ink outline-none focus-visible:ring-2 focus-visible:ring-clinical-accent"
              >
                <span className="truncate font-medium">{group.label}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {group.fixtureCount > 0 && (
                    <span className="rounded-full bg-clinical-accent/15 px-1.5 py-0.5 text-[0.6rem] text-clinical-accent">
                      {group.fixtureCount}
                    </span>
                  )}
                  <span aria-hidden="true" className="ds-floating-label">{isCollapsed ? '▸' : '▾'}</span>
                </span>
              </button>

              {!isCollapsed && (
                <div className="mt-1 space-y-1 pl-2">
                  {group.studies.map(study => (
                    <StudyRow
                      key={study.studyId}
                      study={study}
                      selected={study.studyId === selectedStudyId}
                      pinned={pinned.has(study.studyId)}
                      onSelect={() => onSelectStudy(study.studyId)}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {groups.length === 0 && <p className="ds-floating-label py-3">No matching patients.</p>}
      </div>
    </section>
  );
}

function StudyRow({
  study,
  selected,
  pinned,
  onSelect,
}: {
  study: ClinicStudy;
  selected: boolean;
  pinned: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`ds-rim block w-full rounded-lg px-3 py-2 text-left text-xs outline-none transition focus-visible:ring-2 focus-visible:ring-clinical-accent ${
        selected
          ? 'bg-clinical-accent/15 text-clinical-ink'
          : 'bg-clinical-surface/40 text-clinical-muted hover:text-clinical-ink'
      }`}
    >
      <span className="block truncate font-medium">{formatStudyTimestamp(study.studyDate) || 'Date unavailable'}</span>
      <span className="ds-floating-label block truncate">
        {resolveLayout(study.sAlignment).label}
        {pinned ? ' · Fixture ready' : ''}
      </span>
    </button>
  );
}
