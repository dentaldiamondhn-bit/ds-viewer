/** Pure Recent History grouping, ordering and search for the cockpit tree. */

import type { ClinicStudy } from '../../lib/ds-viewer/types.ts';

export interface PatientGroup {
  key: string;
  legacyPatientId: number;
  label: string;
  patientNo: string;
  studies: ClinicStudy[];
  fixtureCount: number;
}

/** Render legacy and ISO study timestamps identically in the clinical tree. */
export function formatStudyTimestamp(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return '';
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/.exec(trimmed);
  if (match) return `${match[1]} ${match[2]}`;
  return trimmed.replace('T', ' ');
}

function compareStudies(pinned: ReadonlySet<string>, reverseOrder: boolean) {
  const direction = reverseOrder ? -1 : 1;
  return (a: ClinicStudy, b: ClinicStudy): number => direction * (
    Number(pinned.has(b.studyId)) - Number(pinned.has(a.studyId)) ||
    b.studyDate.localeCompare(a.studyDate) ||
    b.legacyStudyId - a.legacyStudyId ||
    b.studyId.localeCompare(a.studyId)
  );
}

/** Latest study date within a patient group, used to order groups newest first. */
function latestGroupDate(studies: ClinicStudy[]): string {
  return studies.reduce((max, study) => (study.studyDate > max ? study.studyDate : max), '');
}

function compareGroups(a: PatientGroup, b: PatientGroup): number {
  return (
    latestGroupDate(b.studies).localeCompare(latestGroupDate(a.studies)) ||
    b.fixtureCount - a.fixtureCount ||
    a.label.localeCompare(b.label)
  );
}

/** Group by legacy patient id; pinned groups and studies float to the top. */
export function buildPatientTree(
  studies: readonly ClinicStudy[],
  fixtureStudyIds: readonly string[],
  reverseOrder = false,
): PatientGroup[] {
  const pinned = new Set(fixtureStudyIds);
  const groups = new Map<number, PatientGroup>();

  for (const study of studies) {
    let group = groups.get(study.legacyPatientId);
    if (!group) {
      group = {
        key: `legacy-${study.legacyPatientId}`,
        legacyPatientId: study.legacyPatientId,
        label: study.patientName || study.patientNo || `Patient ${study.legacyPatientId}`,
        patientNo: study.patientNo,
        studies: [],
        fixtureCount: 0,
      };
      groups.set(study.legacyPatientId, group);
    }
    group.studies.push(study);
    if (pinned.has(study.studyId)) group.fixtureCount += 1;
  }

  return [...groups.values()]
    .map(group => ({
      ...group,
      studies: [...group.studies].sort(compareStudies(pinned, reverseOrder)),
    }))
    .sort((a, b) => reverseOrder ? -compareGroups(a, b) : compareGroups(a, b));
}

/** Case-insensitive search over patient ID, last name and first name. */
export function filterPatientTree(
  groups: readonly PatientGroup[],
  query: string,
): PatientGroup[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [...groups];

  return groups.filter((group) => {
    const comma = group.label.indexOf(',');
    const lastName = (comma === -1 ? group.label : group.label.slice(0, comma)).toLowerCase();
    const firstName = (comma === -1 ? '' : group.label.slice(comma + 1)).toLowerCase();
    return [
      group.patientNo,
      String(group.legacyPatientId),
      group.key,
      lastName,
      firstName,
      group.label,
    ].some(value => value.toLowerCase().includes(needle));
  });
}
