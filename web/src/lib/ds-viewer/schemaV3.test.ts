import test from 'node:test';
import assert from 'node:assert/strict';
import { canUsePublicUrl, getDisplayBlob, ViewerDatabase } from './db.ts';
import { isProtectedLocalCapture } from './localCaptureGuard.ts';
import type { ClinicImage } from './types.ts';

function image(overrides: Partial<ClinicImage> = {}): ClinicImage {
  return {
    imageId: 'legacy-78-56-1',
    studyId: 'legacy-78-56',
    clinicId: 'c-1',
    legacyImageId: 1,
    iArrayPos: 0,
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
    storagePath: '78/56/78-56-1.jpg',
    publicUrl: null,
    ...overrides,
  };
}

test('ViewerDatabase is v3 and keeps every earlier store plus the outbox stores', () => {
  const db = new ViewerDatabase();
  assert.equal(db.verno, 3);
  assert.deepEqual(
    db.tables.map(table => table.name).sort(),
    [
      'captureBlobs', 'images', 'jpegs', 'patients',
      'pendingSync', 'sensorFrames', 'studies', 'syncOutbox',
    ],
  );
  db.close();
});

test('isProtectedLocalCapture covers every unsynced lifecycle state', () => {
  assert.equal(isProtectedLocalCapture(image({ localCapture: true, pendingSync: true })), true);
  assert.equal(isProtectedLocalCapture(image({ localCapture: true, syncStatus: 'pending' })), true);
  assert.equal(isProtectedLocalCapture(image({ localCapture: true, syncStatus: 'in-flight' })), true);
  assert.equal(isProtectedLocalCapture(image({ localCapture: true, syncStatus: 'failed' })), true);
  assert.equal(isProtectedLocalCapture(image({ localCapture: true })), true);
  assert.equal(
    isProtectedLocalCapture(image({ localCapture: true, syncStatus: 'synced', pendingSync: false })),
    false,
  );
  assert.equal(
    isProtectedLocalCapture(image({ localCapture: true, pendingSync: true, isDeleted: true })),
    false,
  );
});

test('getDisplayBlob reads captureBlobs before the refetchable jpeg cache', async () => {
  const capture = new Blob(['capture'], { type: 'image/jpeg' });
  const cached = new Blob(['jpeg'], { type: 'image/jpeg' });
  const db = {
    captureBlobs: { get: async (id: string) => (id === 'legacy-78-56-1' ? { imageId: id, blob: capture, updatedAt: 1 } : undefined) },
    jpegs: { get: async (id: string) => (id === 'legacy-78-56-1' ? { imageId: id, blob: cached } : undefined) },
  } as unknown as ViewerDatabase;

  assert.equal(await getDisplayBlob(db, image()), capture);
});

test('canUsePublicUrl refuses unsynced captures but allows synced rows', () => {
  assert.equal(canUsePublicUrl(image({ localCapture: true, syncStatus: 'pending' })), false);
  assert.equal(canUsePublicUrl(image({ localCapture: true, pendingSync: true })), false);
  assert.equal(canUsePublicUrl(image({ localCapture: true, syncStatus: 'synced', publicUrl: 'https://x/y.jpg' })), true);
  assert.equal(canUsePublicUrl(image({ publicUrl: 'https://x/y.jpg' })), true);
});
