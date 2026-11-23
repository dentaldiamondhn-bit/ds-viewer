import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildImageObjectPath, buildImageUpsert, buildStudyUpsert } from './import-hdata.ts';
import type { ResolvedImage, StudyRow } from '../web/src/lib/ds-viewer/hdata.ts';

const fakeResolvedImage: ResolvedImage = {
  ImageID: 1234,
  StudyID: 56,
  PatientID: 78,
  AcquireMode: 1,
  IArrayPos: 3,
  TLocation: '000000001100000000000000000000000',
  IComments: 'legacy comment',
  ImageDate: '2020-01-02 03:04:05',
  IDeleted: 0,
  ImageType: 2,
  bRecording: 0,
  fileName: '78-56-1234.jpg',
  relativePath: 'images/78/56/78-56-1234.jpg',
  absolutePath: '/fixtures/images/78/56/78-56-1234.jpg',
  fileExists: true,
  deleted: false,
};

test('buildImageUpsert preserves existing annotations_json', () => {
  const image = { ...fakeResolvedImage, TLocation: '000000001100000000000000000000000' };
  const row = buildImageUpsert(image, { calibration: { ratio: 0.12 } });
  assert.equal(row.legacy_image_id, image.ImageID);
  assert.deepEqual(row.teeth_universal, [8, 9]);
  assert.deepEqual(row.annotations_json, { calibration: { ratio: 0.12 } });
});

test('buildImageUpsert decodes deciduous raw without inventing teeth', () => {
  const image = { ...fakeResolvedImage, TLocation: '100000000100000000000' };
  const row = buildImageUpsert(image, {});
  assert.equal(row.t_location_raw, '100000000100000000000');
  assert.deepEqual(row.teeth_universal, []);
  assert.equal(row.dentition, 'legacy-deciduous');
});

test('soft-deleted legacy images are upserted with is_deleted=true', () => {
  const image = { ...fakeResolvedImage, IDeleted: 1, deleted: true };
  assert.equal(buildImageUpsert(image, {}).is_deleted, true);
});

test('mapped image row carries study_id, unprefixed storage path and public URL for the viewer', () => {
  assert.equal(buildImageObjectPath(fakeResolvedImage), '78/56/78-56-1234.jpg');
  const row = buildImageUpsert(fakeResolvedImage, { calibration: { ratio: 0.12 } }, {
    studyId: '11111111-2222-3333-4444-555555555555',
    supabaseUrl: 'https://example.supabase.co/',
  });

  // Every key sync.ts selects must be writable by the importer, with values
  // derived here by hand from the fixture, not from the importer's helpers.
  assert.equal(row.study_id, '11111111-2222-3333-4444-555555555555');
  assert.equal(row.image_path, '78/56/78-56-1234.jpg');
  assert.equal(
    row.public_url,
    'https://example.supabase.co/storage/v1/object/public/diamond_xrays/78/56/78-56-1234.jpg',
  );
  assert.equal(Object.hasOwn(row, 'clinic_id'), false);
  assert.equal(row.legacy_image_id, 1234);
  assert.equal(row.i_array_pos, 3);
  assert.equal(row.t_location_raw, '000000001100000000000000000000000');
  assert.deepEqual(row.teeth_universal, [8, 9]);
  assert.equal(row.dentition, 'permanent');
  assert.equal(row.i_comments, 'legacy comment');
  assert.equal(row.acquire_mode, 1);
  assert.equal(row.is_deleted, false);
  assert.deepEqual(row.annotations_json, { calibration: { ratio: 0.12 } });
});

test('mapped study row writes both date columns without clinic scope', () => {
  const study: StudyRow = {
    StudyID: 56,
    PatientID: 78,
    StudyDate: '2020-01-02 03:04:05',
    SAlignment: 2,
    SDescription: 'Full mouth series',
    SDeleted: 0,
  };
  const row = buildStudyUpsert(study, new Map());
  assert.equal(row.study_date, '2020-01-02 03:04:05');
  assert.equal(row.actual_study_date, '2020-01-02 03:04:05');
  assert.equal(Object.hasOwn(row, 'clinic_id'), false);

  // Node's built-in runner strips types instead of type-checking them, so the
  // no-clinic contract on ImportOptions is checked against the source text.
  const source = readFileSync(new URL('./import-hdata.ts', import.meta.url), 'utf8');
  const optionsBlock = source.match(/export interface ImportOptions\s*\{([\s\S]*?)\}/)?.[1];
  assert.ok(optionsBlock, 'ImportOptions interface block not found');
  assert.doesNotMatch(optionsBlock, /\bclinicId\b/);
});

test('importer, viewer and reset all use the one shared diamond_xrays constant', () => {
  const shared = readFileSync(
    new URL('../web/src/lib/ds-viewer/storageBucket.ts', import.meta.url),
    'utf8',
  );
  assert.match(shared, /export const STORAGE_BUCKET = 'diamond_xrays'/);

  for (const relative of [
    './import-hdata.ts',
    '../web/src/lib/ds-viewer/supabase.ts',
    './supabase/reset-dental.ts',
  ]) {
    const code = readFileSync(new URL(relative, import.meta.url), 'utf8');
    assert.match(code, /STORAGE_BUCKET/, `${relative} must import the shared constant`);
    assert.doesNotMatch(code, /['"]diamond_xrays['"]/, `${relative} must not hardcode the bucket`);
  }
});
