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
 * Normalize patient name for cross-linking: uppercase, trim, collapse spaces,
 * remove diacritics (basic ASCII folding).
 */
function normalizePatientName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics
    .toUpperCase()
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Build a canonical patient key from study fields.
 * Priority: legacyPatientId > normalized patientNo > normalized patientName.
 * Returns null if no identifying info exists (study will be grouped separately).
 */
function canonicalPatientKey(study: ClinicStudy): string | null {
  if (study.legacyPatientId > 0) return `legacy-${study.legacyPatientId}`;
  const pno = study.patientNo?.trim().toLowerCase();
  if (pno) return `no-${pno}`;
  const name = normalizePatientName(study.patientName || '');
  if (name) return `name-${name}`;
  return null; // No identifying info - will be handled separately
}

/** Group by canonical patient key with cross-linking; pinned groups/studies float to top. */
export function buildPatientTree(
  studies: readonly ClinicStudy[],
  fixtureStudyIds: readonly string[],
  reverseOrder = false,
): PatientGroup[] {
  const pinned = new Set(fixtureStudyIds);
  const groups = new Map<string, PatientGroup>();
  const keyToGroup = new Map<string, PatientGroup>(); // Tracks all keys mapping to same group

  // First pass: build groups by primary key, track all aliases
  for (const study of studies) {
    const primaryKey = canonicalPatientKey(study);
    const aliases = new Set<string>();
    if (primaryKey) aliases.add(primaryKey);
    if (study.legacyPatientId > 0) aliases.add(`legacy-${study.legacyPatientId}`);
    const pno = study.patientNo?.trim().toLowerCase();
    if (pno) aliases.add(`no-${pno}`);
    const name = normalizePatientName(study.patientName || '');
    if (name) aliases.add(`name-${name}`);

    // Find existing group via any alias
    let group: PatientGroup | undefined;
    for (const alias of aliases) {
      group = keyToGroup.get(alias);
      if (group) break;
    }

    if (!group) {
      // Create new group
      const repLegacyId = study.legacyPatientId > 0 ? study.legacyPatientId : 0;
      const label = study.patientName || study.patientNo || `Patient ${study.legacyPatientId || study.studyId}`;
      group = {
        key: primaryKey ?? `singleton-${study.studyId}`, // fallback only for truly anonymous
        legacyPatientId: repLegacyId,
        label,
        patientNo: study.patientNo || '',
        studies: [],
        fixtureCount: 0,
      };
      // Register all aliases to this group
      for (const alias of aliases) {
        keyToGroup.set(alias, group);
      }
    } else {
      // Merge into existing group - update label if this study has better info
      if (study.patientName && !group.label.includes(study.patientName)) {
        group.label = study.patientName;
      }
      if (study.patientNo && !group.patientNo) {
        group.patientNo = study.patientNo;
      }
      if (study.legacyPatientId > 0 && group.legacyPatientId === 0) {
        group.legacyPatientId = study.legacyPatientId;
      }
      // Register any new aliases
      for (const alias of aliases) {
        keyToGroup.set(alias, group);
      }
    }
    group.studies.push(study);
    if (pinned.has(study.studyId)) group.fixtureCount += 1;
  }

  // Deduplicate groups (same group may be referenced by multiple keys)
  const uniqueGroups = [...new Set(keyToGroup.values())];

  return uniqueGroups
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
