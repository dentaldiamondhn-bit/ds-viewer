'use client';

import { useMemo, useState } from 'react';
import { formatClinicalDateTime, studyCardDescription } from '../../lib/ds-viewer/format.ts';
import { resolveLayout } from '../../lib/ds-viewer/layouts.ts';
import type { ClinicStudy } from '../../lib/ds-viewer/types.ts';
import {
  HISTORY_CARD_CLASSES,
  HISTORY_HEADER_CLASSES,
  HISTORY_LIST_CLASSES,
} from './layoutClasses.ts';
import { buildPatientTree, filterPatientTree } from './patientTree.ts';

export interface PatientStudyTreeProps {
  studies: readonly ClinicStudy[];
  imageCounts: Readonly<Record<string, number>>;
  selectedStudyId: string | null;
  fixtureStudyIds: readonly string[];
  reverseOrder?: boolean;
  query: string;
  onQueryChange: (value: string) => void;
  onSelectStudy: (studyId: string) => void;
}

/** Left pane: patient/study tree with pinning, expansion and patient search. */
export default function PatientStudyTree({
  studies,
  imageCounts,
  selectedStudyId,
  fixtureStudyIds,
  reverseOrder = false,
  query,
  onQueryChange,
  onSelectStudy,
}: PatientStudyTreeProps) {
  const groups = useMemo(
    () => filterPatientTree(buildPatientTree(studies, fixtureStudyIds, reverseOrder), query),
    [studies, fixtureStudyIds.join('|'), reverseOrder, query],
  );
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  const pinned = useMemo(() => new Set(fixtureStudyIds), [fixtureStudyIds.join('|')]);

  function toggleGroup(key: string) {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <section className={HISTORY_CARD_CLASSES} aria-label="Historial reciente">
      <div className={HISTORY_HEADER_CLASSES}>
        <h2 className="text-sm font-semibold text-clinical-ink">
          Historial Reciente ({groups.length})
        </h2>
        <span className="ds-floating-label">Datos del Paciente</span>
      </div>

      <div className={HISTORY_LIST_CLASSES}>
        {groups.map((group) => {
          const isExpanded = expandedIds.has(group.key);
          return (
            <div key={group.key}>
              <button
                type="button"
                onClick={() => toggleGroup(group.key)}
                aria-expanded={isExpanded}
                className="ds-rim flex w-full items-center justify-between gap-2 rounded-lg bg-clinical-surface/40 px-3 py-2 text-left text-xs text-clinical-ink outline-none focus-visible:ring-2 focus-visible:ring-clinical-accent"
              >
                <span className="truncate font-medium">{group.label}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {group.fixtureCount > 0 && (
                    <span className="rounded-full bg-clinical-accent/15 px-1.5 py-0.5 text-[0.6rem] text-clinical-accent">
                      {group.fixtureCount}
                    </span>
                  )}
                  <span aria-hidden="true" className="ds-floating-label">{isExpanded ? '▾' : '▸'}</span>
                </span>
              </button>

              {isExpanded && (
                <div className="mt-1 space-y-1 pl-2">
                  {group.studies.map(study => (
                    <StudyRow
                      key={study.studyId}
                      study={study}
                      selected={study.studyId === selectedStudyId}
                      pinned={pinned.has(study.studyId)}
                      imageCount={imageCounts[study.studyId] ?? 0}
                      onSelect={() => onSelectStudy(study.studyId)}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {groups.length === 0 && <p className="ds-floating-label py-3">No hay pacientes coincidentes.</p>}
      </div>
    </section>
  );
}

function StudyRow({
  study,
  selected,
  pinned,
  imageCount,
  onSelect,
}: {
  study: ClinicStudy;
  selected: boolean;
  pinned: boolean;
  imageCount: number;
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
      <span className="block truncate font-medium">{formatClinicalDateTime(study.studyDate) || 'Fecha no disponible'}</span>
      <span className="ds-floating-label block truncate">
        {resolveLayout(study.sAlignment).label}
        {pinned ? ' · Datos locales listos' : ''}
      </span>
      <span className="ds-floating-label block truncate">
        {studyCardDescription(study.sDescription, imageCount)}
      </span>
    </button>
  );
}
