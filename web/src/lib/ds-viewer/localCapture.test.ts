import test from 'node:test';
import assert from 'node:assert/strict';
import { HEIGHT, WIDTH, type DecodedFrame, type Window } from '../../../../packages/handy-sensor/src/index.ts';
import { emptyAnnotations } from './annotations.ts';
import { getImageBlob, type ViewerDatabase } from './db.ts';
import type { ClinicalCaptureResult } from './sensorAdapter.ts';
import type { ClinicImage, ClinicStudy } from './types.ts';
import { buildCapturedImage, saveCapturedRadiograph } from './localCapture.ts';

const autoWindow: Window = {
  f34: 136,
  f38: 255,
  threshold: 0,
  cumulativeBelow: 0,
  cumulativeAbove: 0,
};

const study: ClinicStudy = {
  studyId: 'legacy-78-56',
  clinicId: 'c-1',
  legacyPatientId: 78,
  legacyStudyId: 56,
  patientNo: 'P78',
  patientName: 'Test, Patient',
  studyDate: '2026-01-01',
  sAlignment: 0,
  sDescription: '',
  sComments: '',
  isDeleted: false,
};

function image(overrides: Partial<ClinicImage> = {}): ClinicImage {
  return {
    imageId: 'legacy-78-56-1',
    studyId: study.studyId,
    clinicId: study.clinicId,
    legacyImageId: 1,
    iArrayPos: 0,
    tLocationRaw: '',
    teethUniversal: [],
    dentition: 'permanent',
    iComments: '',
    acquireMode: null,
    isDeleted: false,
    annotations: emptyAnnotations(),
    storagePath: '78/56/78-56-1.jpg',
    publicUrl: null,
    ...overrides,
  };
}

function captureResult(): ClinicalCaptureResult {
  const corrected = new Uint16Array(WIDTH * HEIGHT);
  const tonemapped = new Uint8Array(WIDTH * HEIGHT);
  const decoded: DecodedFrame = {
    unpacked: corrected.slice(),
    corrected,
    windowed: tonemapped.slice(),
    tonemapped,
    window: autoWindow,
  };
  return {
    wire: new Uint8Array(8),
    decoded,
    luma8: tonemapped,
    mode: 'auto-trigger',
    sliders: { f34: 136, f38: 255, gamma: 0.8 },
    calibrationApplied: true,
  };
}

interface FakeTable<T> {
  rows: Map<string, T>;
  put(row: T): Promise<string>;
  get(id: string): Promise<T | undefined>;
  toArray(): Promise<T[]>;
  bulkPut(rows: readonly T[]): Promise<void>;
  bulkDelete(ids: readonly string[]): Promise<void>;
  update(id: string, changes: Partial<T>): Promise<number>;
}

function fakeTable<T>(key: (row: T) => string): FakeTable<T> {
  const rows = new Map<string, T>();
  return {
    rows,
    async put(row) {
      const id = key(row);
      rows.set(id, structuredClone(row));
      return id;
    },
    async get(id) { return rows.get(id) ? structuredClone(rows.get(id)!) : undefined; },
    async toArray() { return [...rows.values()].map(row => structuredClone(row)); },
    async bulkPut(next) { for (const row of next) rows.set(key(row), structuredClone(row)); },
    async bulkDelete(ids) { for (const id of ids) rows.delete(id); },
    async update(id, changes) {
      const existing = rows.get(id);
      if (!existing) return 0;
      rows.set(id, { ...existing, ...changes });
      return 1;
    },
  };
}

function fakeDb(images: readonly ClinicImage[] = []) {
  const imageTable = fakeTable<ClinicImage>(row => row.imageId);
  void imageTable.bulkPut(images);
  const jpegs = fakeTable<{ imageId: string; bytes: number; lastUsed: number; blob: Blob }>(
    row => row.imageId,
  );
  const sensorFrames = fakeTable<{
    imageId: string;
    width: number;
    height: number;
    corrected: Uint16Array;
    autoWindow: Window;
    gamma: number;
    updatedAt: number;
  }>(row => row.imageId);
  const db = {
    images: imageTable,
    jpegs,
    sensorFrames,
    async transaction(...args: unknown[]) {
      const callback = args[args.length - 1] as () => Promise<void>;
      await callback();
    },
  };
  return db as unknown as ViewerDatabase & { fake: typeof db };
}

test('buildCapturedImage continues legacy ids and slots across soft-deleted rows', () => {
  const existing = [
    image({ imageId: 'legacy-78-56-2', legacyImageId: 2, iArrayPos: 1 }),
    image({
      imageId: 'legacy-78-56-3',
      legacyImageId: 7,
      iArrayPos: 1,
      isDeleted: true,
    }),
    image({
      imageId: 'legacy-99-99-9',
      studyId: 'legacy-99-99',
      legacyImageId: 99,
      iArrayPos: 17,
    }),
  ];

  const captured = buildCapturedImage({
    study,
    existingImages: existing,
    result: captureResult(),
    sliders: { f34: 136, f38: 255, gamma: 0.8 },
  });

  assert.equal(captured.imageId, 'legacy-78-56-8');
  assert.equal(captured.legacyImageId, 8);
  assert.equal(captured.iArrayPos, 2);
  assert.equal(captured.storagePath, '78/56/78-56-8.jpg');
  assert.equal(captured.publicUrl, null);
  assert.equal(captured.isDeleted, false);
  assert.equal(captured.localCapture, true);
  assert.equal(captured.pendingSync, true);
  assert.deepEqual(captured.annotations, emptyAnnotations());
});

test('buildCapturedImage honors an explicit target IArrayPos while continuing legacy IDs', () => {
  const existing = [
    image({ imageId: 'legacy-78-56-2', legacyImageId: 2, iArrayPos: 1 }),
    image({
      imageId: 'legacy-78-56-3',
      legacyImageId: 7,
      iArrayPos: 1,
      isDeleted: true,
    }),
    image({
      imageId: 'legacy-99-99-9',
      studyId: 'legacy-99-99',
      legacyImageId: 99,
      iArrayPos: 17,
    }),
  ];
  const result = captureResult();
  const sliders = { f34: 136, f38: 255, gamma: 0.8 };

  const captured = buildCapturedImage({
    study,
    existingImages: existing,
    result,
    sliders,
    targetSlot: 12,
  });

  assert.equal(captured.imageId, 'legacy-78-56-8');
  assert.equal(captured.legacyImageId, 8);
  assert.equal(captured.iArrayPos, 12);
  assert.equal(captured.storagePath, '78/56/78-56-8.jpg');

  const firstSlot = buildCapturedImage({
    study,
    existingImages: existing,
    result,
    sliders,
    targetSlot: 0,
  });
  assert.equal(firstSlot.legacyImageId, 8);
  assert.equal(firstSlot.iArrayPos, 0, 'slot zero is an explicit target, not a fallback');
});

test('saveCapturedRadiograph writes metadata, JPEG and raw frame together', async () => {
  const db = fakeDb();
  const result = captureResult();
  let encoded: { length: number; width: number; height: number } | undefined;
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });

  const captured = await saveCapturedRadiograph(
    db,
    {
      study,
      existingImages: [],
      result,
      sliders: { f34: 200, f38: 900, gamma: 0.8 },
    },
    {
      encodeJpeg: async (luma, width, height) => {
        encoded = { length: luma.length, width, height };
        return blob;
      },
    },
  );

  assert.deepEqual(encoded, { length: WIDTH * HEIGHT, width: WIDTH, height: HEIGHT });
  assert.equal((await db.images.get(captured.imageId))?.localCapture, true);
  const cachedJpeg = await db.jpegs.get(captured.imageId);
  assert.equal(cachedJpeg?.blob.size, blob.size);
  assert.equal(cachedJpeg?.blob.type, 'image/jpeg');
  const frame = await db.sensorFrames.get(captured.imageId);
  assert.equal(frame?.width, WIDTH);
  assert.equal(frame?.height, HEIGHT);
  assert.deepEqual(frame?.autoWindow, autoWindow);
  assert.equal(frame?.gamma, 0.8);
  assert.deepEqual(frame?.corrected, result.decoded.corrected);
});

test('saveCapturedRadiograph protects other local-capture JPEGs from pruning', async () => {
  const protectedImage = image({
    imageId: 'legacy-78-56-2',
    legacyImageId: 2,
    localCapture: true,
    pendingSync: true,
  });
  const db = fakeDb([protectedImage]);
  const hugeBlob = new Blob([new Uint8Array([9])], { type: 'image/jpeg' });
  await db.jpegs.bulkPut([
    { imageId: protectedImage.imageId, bytes: 180 * 1024 * 1024, lastUsed: 1, blob: hugeBlob },
    { imageId: 'stale-jpeg', bytes: 180 * 1024 * 1024, lastUsed: 2, blob: hugeBlob },
  ]);

  await saveCapturedRadiograph(
    db,
    {
      study,
      existingImages: [protectedImage],
      result: captureResult(),
      sliders: { f34: 136, f38: 255, gamma: 0.8 },
    },
    { encodeJpeg: async () => new Blob([new Uint8Array([1])], { type: 'image/jpeg' }) },
  );

  assert.ok(await db.jpegs.get(protectedImage.imageId), 'existing local capture survives');
  assert.equal(await db.jpegs.get('stale-jpeg'), undefined, 'unprotected cache entry is evicted');
});

test('getImageBlob never evicts a pending local-capture JPEG during unrelated cache access', async () => {
  const protectedImage = image({
    imageId: 'legacy-78-56-2',
    legacyImageId: 2,
    localCapture: true,
    pendingSync: true,
  });
  const db = fakeDb([protectedImage]);
  const blob = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
  await db.jpegs.bulkPut([
    { imageId: protectedImage.imageId, bytes: 180 * 1024 * 1024, lastUsed: 1, blob },
    { imageId: 'currently-open', bytes: 180 * 1024 * 1024, lastUsed: 2, blob },
  ]);

  assert.equal((await getImageBlob(db, 'currently-open'))?.size, blob.size);
  assert.ok(
    await db.jpegs.get(protectedImage.imageId),
    'pending local capture survives an unrelated read',
  );
});
