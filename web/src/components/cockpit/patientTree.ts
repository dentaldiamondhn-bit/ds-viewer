/** Pure Recent History grouping, ordering and search for the cockpit tree. */

import { formatClinicalDateTime } from '../../lib/ds-viewer/format.ts';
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
  return formatClinicalDateTime(value);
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

/**
 * Build a canonical patient key from study fields.
 * Normalizes across legacyPatientId, patientNo, and patientName so studies
 * belonging to the same person merge into one Historial Reciente entry.
 */
function canonicalPatientKey(study: ClinicStudy): string {
  // Prefer legacyPatientId if valid (>0), else fall back to patientNo, else normalized name
  if (study.legacyPatientId > 0) return `legacy-${study.legacyPatientId}`;
  if (study.patientNo && study.patientNo.trim()) return `no-${study.patientNo.trim().toLowerCase()}`;
  const name = (study.patientName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (name) return `name-${name}`;
  return `unknown-${study.studyId}`;
}

/** Group by canonical patient key; pinned groups and studies float to the top. */
export function buildPatientTree(
  studies: readonly ClinicStudy[],
  fixtureStudyIds: readonly string[],
  reverseOrder = false,
): PatientGroup[] {
  const pinned = new Set(fixtureStudyIds);
  const groups = new Map<string, PatientGroup>();

  for (const study of studies) {
    const key = canonicalPatientKey(study);
    let group = groups.get(key);
    if (!group) {
      // Use the first study's legacyPatientId as the group's representative ID
      const repLegacyId = study.legacyPatientId > 0 ? study.legacyPatientId : 0;
      group = {
        key,
        legacyPatientId: repLegacyId,
        label: study.patientName || study.patientNo || `Patient ${study.legacyPatientId || study.studyId}`,
        patientNo: study.patientNo,
        studies: [],
        fixtureCount: 0,
      };
      groups.set(key, group);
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
