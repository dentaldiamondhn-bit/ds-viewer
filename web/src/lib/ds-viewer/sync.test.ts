import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterStudiesForClinic,
  filterVisibleImages,
  filterVisibleStudies,
  pageRange,
} from './sync.ts';
import type { ClinicImage, ClinicStudy } from './types.ts';

function study(overrides: Partial<ClinicStudy> = {}): ClinicStudy {
  return {
    studyId: 's-1',
    clinicId: 'c-1',
    legacyPatientId: 1,
    legacyStudyId: 1,
    patientNo: 'P1',
    patientName: 'Ada Lovelace',
    studyDate: '2026-01-01',
    sAlignment: 18,
    sDescription: 'Full mouth series',
    sComments: '',
    isDeleted: false,
    ...overrides,
  };
}

function image(overrides: Partial<ClinicImage> = {}): ClinicImage {
  return {
    imageId: 'i-1',
    studyId: 's-1',
    clinicId: 'c-1',
    legacyImageId: 1,
    iArrayPos: null,
    tLocationRaw: '',
    teethUniversal: [],
    dentition: 'permanent',
    iComments: '',
    acquireMode: null,
    isDeleted: false,
    annotations: { calibration: null, rulerLines: [], presets: [] },
    storagePath: '',
    publicUrl: null,
    ...overrides,
  };
}

test('filterVisibleStudies hides soft-deleted studies', () => {
  const rows = [study({ isDeleted: false }), study({ isDeleted: true })];
  assert.equal(filterVisibleStudies(rows).length, 1);
});

test('filterVisibleImages hides soft-deleted images', () => {
  const rows = [image({ isDeleted: false }), image({ isDeleted: true })];
  assert.equal(filterVisibleImages(rows).length, 1);
});

test('pageRange builds inclusive PostgREST ranges for successive pages', () => {
  assert.deepEqual(pageRange(0, 1000), { from: 0, to: 999 });
  assert.deepEqual(pageRange(1, 1000), { from: 1000, to: 1999 });
  assert.deepEqual(pageRange(2, 500), { from: 1000, to: 1499 });
});

test('filterStudiesForClinic keeps only rows for the active clinic', () => {
  const rows = [
    study({ studyId: 'a', clinicId: 'c-1' }),
    study({ studyId: 'b', clinicId: 'c-2' }),
  ];
  assert.deepEqual(filterStudiesForClinic(rows, 'c-1').map(row => row.studyId), ['a']);
  assert.equal(rows.length, 2);
});
