import test from 'node:test';
import assert from 'node:assert/strict';
import { buildImageUpsert } from './import-hdata.ts';
import type { ResolvedImage } from '../web/src/lib/ds-viewer/hdata.ts';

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
