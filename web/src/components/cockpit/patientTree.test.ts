import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClinicStudy } from '../../lib/ds-viewer/types.ts';
import { buildPatientTree, filterPatientTree, formatStudyTimestamp } from './patientTree.ts';

function study(
  studyId: string,
  legacyPatientId: number,
  legacyStudyId: number,
  patientName: string,
  patientNo: string,
  studyDate = '2026-01-01 08:00:00',
): ClinicStudy {
  return {
    studyId,
    clinicId: '',
    legacyPatientId,
    legacyStudyId,
    patientNo,
    patientName,
    studyDate,
    sAlignment: 0,
    sDescription: '',
    sComments: '',
    isDeleted: false,
  };
}

const STUDIES: ClinicStudy[] = [
  study('legacy-10-1', 10, 1, 'ALPHA, MARIA', 'P-10', '2026-01-01 08:00:00'),
  study('legacy-10-2', 10, 2, 'ALPHA, MARIA', 'P-10', '2026-01-02 09:00:00'),
  study('legacy-20-3', 20, 3, 'BETA, JOHN', 'P-20', '2026-01-03 10:00:00'),
  study('legacy-20-4', 20, 4, 'BETA, JOHN', 'P-20', '2026-01-04 11:00:00'),
];

test('groups sort by pinned count then patient name, with pinned studies first', () => {
  const groups = buildPatientTree(STUDIES, ['legacy-20-3', 'legacy-20-4', 'legacy-10-2']);

  assert.deepEqual(groups.map(group => group.label), ['BETA, JOHN', 'ALPHA, MARIA']);
  assert.deepEqual(groups[0]?.studies.map(item => item.studyId), ['legacy-20-4', 'legacy-20-3']);
  assert.deepEqual(groups[1]?.studies.map(item => item.studyId), ['legacy-10-2', 'legacy-10-1']);
  assert.equal(groups[0]?.fixtureCount, 2);
});

test('reverseOrder flips patient and study order without changing grouping', () => {
  const groups = buildPatientTree(STUDIES, []);
  assert.deepEqual(groups.map(group => group.key), ['legacy-20', 'legacy-10']);

  const reversed = buildPatientTree(STUDIES, [], true);
  assert.deepEqual(reversed.map(group => group.key), ['legacy-10', 'legacy-20']);
  assert.deepEqual(reversed[0]?.studies.map(study => study.studyId), ['legacy-10-1', 'legacy-10-2']);
});

test('ISO timestamps are rendered in a stable clinical 12-hour format', () => {
  assert.equal(formatStudyTimestamp('2026-01-02T03:04:05'), '2026-01-02 03:04:05 AM');
  assert.equal(formatStudyTimestamp('2026-01-02 15:04:05'), '2026-01-02 03:04:05 PM');
});

test('search matches patient ID, last name and first name case-insensitively', () => {
  const groups = buildPatientTree(STUDIES, []);

  for (const query of ['p-10', '10', 'alpha', 'MARIA']) {
    assert.deepEqual(
      filterPatientTree(groups, query).map(group => group.label),
      ['ALPHA, MARIA'],
      `query ${query} should match only ALPHA, MARIA`,
    );
  }
});

test('legacy timestamps and empty values stay readable', () => {
  assert.equal(formatStudyTimestamp('2021-09-11 09:34:46'), '2021-09-11 09:34:46 AM');
  assert.equal(formatStudyTimestamp(''), '');
});
