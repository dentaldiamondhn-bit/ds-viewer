import test from 'node:test';
import assert from 'node:assert/strict';
import { getSlotImages } from './StudyGrid.slots.ts';
import type { ClinicImage } from '../../lib/ds-viewer/types.ts';

interface ImageOverrides extends Partial<ClinicImage> {
  /** Legacy column name from the import source, mapped to `legacyImageId`. */
  readonly ImageID?: number;
}

let sequence = 0;

function image(overrides: ImageOverrides = {}): ClinicImage {
  const { ImageID, ...rest } = overrides;
  const legacyImageId = ImageID ?? rest.legacyImageId ?? 27;
  return {
    imageId: `image-${legacyImageId}-${sequence++}`,
    studyId: 'study-1',
    clinicId: 'clinic-1',
    legacyImageId,
    iArrayPos: null,
    tLocationRaw: '',
    teethUniversal: [],
    dentition: 'permanent',
    iComments: '',
    acquireMode: null,
    isDeleted: false,
    annotations: { calibration: null, rulerLines: [], presets: [] },
    storagePath: '',
    publicUrl: 'https://example.test/image.jpg',
    ...rest,
  };
}

test('a DB row whose JPEG is missing still gets a placeholder slot', () => {
  const rows = [image({ ImageID: 27, iArrayPos: 1, publicUrl: null })];
  const slots = getSlotImages(rows, 18);
  assert.equal(slots.length, 1);
  assert.equal(slots[0]!.images[0]!.publicUrl, null);
  assert.equal(slots[0]!.slot, 1);
});

test('exact layouts keep their slot count and stack retakes', () => {
  const rows = [image({ iArrayPos: 8 }), image({ iArrayPos: 8 }), image({ iArrayPos: 9 })];
  const slots = getSlotImages(rows, 18);
  assert.equal(slots.length, 2);
  assert.equal(slots[0]!.images.length, 2);
  assert.deepEqual(slots.map(slot => slot.slot), [8, 9]);
});
