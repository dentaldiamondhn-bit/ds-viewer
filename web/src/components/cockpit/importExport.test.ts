import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClinicImage } from '../../lib/ds-viewer/types.ts';
import { canExport, downloadRadiograph, exportFileName } from './importExport.ts';

function image(overrides: Partial<ClinicImage> = {}): ClinicImage {
  return {
    imageId: 'image-7',
    studyId: 'study-1',
    clinicId: 'clinic-1',
    legacyImageId: 27,
    iArrayPos: null,
    tLocationRaw: '',
    teethUniversal: [],
    dentition: 'permanent',
    iComments: '',
    acquireMode: null,
    isDeleted: false,
    annotations: {
      calibration: null,
      rulerLines: [],
      drawings: [],
      diagnosisMarkers: [],
      texts: [],
      mmPerPixel: null,
      presets: [],
    },
    storagePath: '',
    publicUrl: 'https://example.test/image.jpg',
    ...overrides,
  };
}

test('exportFileName uses the storage path basename', () => {
  assert.equal(
    exportFileName(image({ storagePath: '10/311/10-311-2561.jpg' })),
    '10-311-2561.jpg',
  );
});

test('exportFileName falls back to the image id when storage has no filename', () => {
  assert.equal(exportFileName(image({ imageId: 'image-7', storagePath: '' })), 'radiograph-image-7.jpg');
});

test('canExport rejects a missing selection or a row without a JPEG', () => {
  assert.equal(canExport(null), false);
  assert.equal(canExport(image({ publicUrl: null })), false);
  assert.equal(canExport(image()), true);
});

test('downloadRadiograph is a no-op outside the browser', () => {
  assert.equal(downloadRadiograph(image()), false);
});
