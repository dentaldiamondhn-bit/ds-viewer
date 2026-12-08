import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyAnnotations } from './annotations.ts';
import type { LocalFixturePayload } from './fixtureRows.ts';
import type { PendingSyncRecord, ViewerDatabase } from './db.ts';
import type { ClinicImage, ClinicPatient, ClinicStudy } from './types.ts';
import { saveImageAnnotations, saveImageComments, seedLocalFixtures } from './localFixtures.ts';

interface FakeTable<T> {
  rows: Map<string | number, T>;
  count(): Promise<number>;
  get(key: string | number): Promise<T | undefined>;
  toArray(): Promise<T[]>;
  bulkPut(rows: readonly T[]): Promise<void>;
  bulkDelete(keys: readonly (string | number)[]): Promise<void>;
  update(key: string | number, changes: Partial<T>): Promise<number>;
}

function fakeTable<T>(key: (row: T) => string | number): FakeTable<T> {
  const rows = new Map<string | number, T>();
  return {
    rows,
    async count() { return rows.size; },
    async get(id) { return rows.get(id) ? structuredClone(rows.get(id)!) : undefined; },
    async toArray() { return [...rows.values()].map(row => structuredClone(row)); },
    async bulkPut(next) {
      for (const row of next) rows.set(key(row), structuredClone(row));
    },
    async bulkDelete(ids) {
      for (const id of ids) rows.delete(id);
    },
    async update(id, changes) {
      const existing = rows.get(id);
      if (!existing) return 0;
      rows.set(id, { ...existing, ...changes });
      return 1;
    },
  };
}

function makeDb(images: readonly ClinicImage[] = []) {
  const patients = fakeTable<ClinicPatient>(row => row.legacyPatientId);
  const studies = fakeTable<ClinicStudy>(row => row.studyId);
  const imageTable = fakeTable<ClinicImage>(row => row.imageId);
  void imageTable.bulkPut(images);
  const pendingRecords: PendingSyncRecord[] = [];
  const db = {
    patients,
    studies,
    images: imageTable,
    pendingSync: {
      async count() { return pendingRecords.length; },
      async add(record: PendingSyncRecord) {
        pendingRecords.push(record);
        return record.id;
      },
      async clear() { throw new Error('seeder must not clear pendingSync'); },
    },
    jpegs: {
      async count() { return 0; },
      async clear() { throw new Error('seeder must not clear jpegs'); },
    },
    async transaction(...args: unknown[]) {
      const callback = args[args.length - 1] as () => Promise<void>;
      await callback();
    },
  };
  return Object.assign(db, { fake: db, pendingRecords }) as unknown as ViewerDatabase & {
    fake: typeof db;
    pendingRecords: PendingSyncRecord[];
  };
}

function makePayload(): LocalFixturePayload {
  const patient: ClinicPatient = {
    legacyPatientId: 1, patientNo: 'P-1', firstName: 'Ada', lastName: 'Lovelace', isDeleted: false,
  };
  const study: ClinicStudy = {
    studyId: 'legacy-1-1', clinicId: '', legacyPatientId: 1, legacyStudyId: 1,
    patientNo: 'P-1', patientName: 'Lovelace, Ada', studyDate: '2026-01-01 08:00:00',
    sAlignment: 2, sDescription: 'Fixture study', sComments: '', isDeleted: false,
  };
  const image: ClinicImage = {
    imageId: 'legacy-1-1-1', studyId: study.studyId, clinicId: '', legacyImageId: 1,
    iArrayPos: 0, tLocationRaw: '', teethUniversal: [], dentition: 'permanent',
    iComments: '', acquireMode: 1, isDeleted: false, annotations: emptyAnnotations(),
    storagePath: '1/1/1-1-1.jpg', publicUrl: '/api/local-fixtures/image?path=1%2F1%2F1-1-1.jpg',
  };
  return {
    patients: [patient],
    studies: [study],
    images: [image],
    fixtureStudyIds: [study.studyId],
  };
}

test('first seed inserts every fixture row', async () => {
  const db = makeDb();
  const result = await seedLocalFixtures(db, makePayload());

  assert.deepEqual(result, {
    studies: 1, images: 1, fixtureStudyIds: ['legacy-1-1'], skipped: false, removed: 0,
  });
  assert.equal(await db.patients.count(), 1);
  assert.equal(await db.studies.count(), 1);
  assert.equal(await db.images.count(), 1);
});

test('a second seed replaces a stale Supabase URL with the local fixture URL', async () => {
  const db = makeDb();
  await seedLocalFixtures(db, makePayload());
  const stale = { ...makePayload().images[0]!, publicUrl: 'https://old.example/xray.jpg' };
  await db.images.bulkPut([stale]);

  const result = await seedLocalFixtures(db, makePayload());

  assert.equal(result.skipped, false);
  assert.equal(result.removed, 0);
  assert.equal(
    (await db.images.get('legacy-1-1-1'))?.publicUrl,
    '/api/local-fixtures/image?path=1%2F1%2F1-1-1.jpg',
  );
});

test('reconcile deletes payload-absent rows but keeps jpegs and pendingSync', async () => {
  const payload = makePayload();
  const db = makeDb();
  await seedLocalFixtures(db, payload);
  await db.images.bulkPut([{
    ...payload.images[0]!, imageId: 'legacy-9-9-9', studyId: 'legacy-9-9',
  }]);
  await db.studies.bulkPut([{
    ...payload.studies[0]!, studyId: 'legacy-9-9', legacyStudyId: 9, legacyPatientId: 9,
  }]);
  await db.patients.bulkPut([{ ...payload.patients[0]!, legacyPatientId: 9 }]);
  await db.pendingSync.add({
    id: 'pending-1', imageId: 'legacy-1-1-1', annotations: emptyAnnotations(), updatedAt: 1,
  });

  const result = await seedLocalFixtures(db, payload);

  assert.equal(result.removed, 3);
  assert.equal(await db.images.count(), 1);
  assert.equal(await db.studies.count(), 1);
  assert.equal(await db.patients.count(), 1);
  assert.equal(await db.pendingSync.count(), 1);
  assert.equal(await db.jpegs.count(), 0);
});

test('reconcile preserves and does not overwrite a pending local capture', async () => {
  const payload = makePayload();
  const localCapture = {
    ...payload.images[0]!,
    imageId: 'legacy-9-9-9',
    studyId: 'legacy-9-9',
    legacyImageId: 9,
    iArrayPos: 9,
    iComments: 'Captured locally',
    localCapture: true,
    pendingSync: true,
  };
  const db = makeDb([localCapture]);
  await db.studies.bulkPut([{
    ...payload.studies[0]!, studyId: 'legacy-9-9', legacyPatientId: 9, legacyStudyId: 9,
  }]);
  await db.patients.bulkPut([{ ...payload.patients[0]!, legacyPatientId: 9 }]);

  const result = await seedLocalFixtures(db, payload);
  const stored = await db.images.get(localCapture.imageId);

  assert.equal(result.removed, 0, 'the local image and its parents are excluded from stale-row removal');
  assert.equal(await db.images.count(), 2);
  assert.deepEqual(stored, localCapture);
  assert.equal(stored?.iComments, 'Captured locally');
});

test('reconcile keeps the study and patient that own a pending local capture', async () => {
  const payload = makePayload();
  const localCapture = {
    ...payload.images[0]!,
    imageId: 'legacy-9-9-9',
    studyId: 'legacy-9-9',
    legacyImageId: 9,
    iArrayPos: 9,
    localCapture: true,
    pendingSync: true,
  };
  const localStudy = {
    ...payload.studies[0]!,
    studyId: 'legacy-9-9',
    legacyPatientId: 9,
    legacyStudyId: 9,
  };
  const localPatient = { ...payload.patients[0]!, legacyPatientId: 9 };
  const db = makeDb([localCapture]);
  await db.studies.bulkPut([localStudy]);
  await db.patients.bulkPut([localPatient]);

  const result = await seedLocalFixtures(db, payload);

  assert.equal(result.removed, 0, 'the local capture parents are not stale');
  assert.deepEqual(await db.studies.get(localStudy.studyId), localStudy);
  assert.deepEqual(await db.patients.get(localPatient.legacyPatientId), localPatient);
});

test('reconcile carries locally saved comments, teeth and annotations forward', async () => {
  const payload = makePayload();
  const db = makeDb();
  await seedLocalFixtures(db, payload);
  const annotations = {
    ...emptyAnnotations(),
    calibration: { pixelDistance: 10, mmDistance: 2, ratio: 0.2 },
  };
  await db.images.bulkPut([{
    ...payload.images[0]!,
    publicUrl: 'https://old.example/xray.jpg',
    iComments: 'Caries',
    tLocationRaw: '100000000000000000000000000000000',
    teethUniversal: [1],
    dentition: 'permanent',
    annotations,
  }]);

  await seedLocalFixtures(db, payload);
  const stored = await db.images.get('legacy-1-1-1');

  assert.equal(stored?.publicUrl, '/api/local-fixtures/image?path=1%2F1%2F1-1-1.jpg');
  assert.equal(stored?.iComments, 'Caries');
  assert.equal(stored?.tLocationRaw, '100000000000000000000000000000000');
  assert.deepEqual(stored?.teethUniversal, [1]);
  assert.equal(stored?.dentition, 'permanent');
  assert.deepEqual(stored?.annotations, annotations);
});

test('a missing JPEG keeps a null publicUrl through reconcile', async () => {
  const payload = makePayload();
  const missing = {
    ...payload.images[0]!,
    imageId: 'legacy-1-1-2',
    legacyImageId: 2,
    storagePath: '1/1/1-1-2.jpg',
    publicUrl: null,
  };
  const db = makeDb();
  await seedLocalFixtures(db, { ...payload, images: [...payload.images, missing] });
  await db.images.bulkPut([{
    ...missing, publicUrl: 'https://old.example/missing.jpg',
  }]);

  await seedLocalFixtures(db, { ...payload, images: [...payload.images, missing] });

  assert.equal((await db.images.get(missing.imageId))?.publicUrl, null);
});

test('saveImageComments changes only the target image and queues the patch', async () => {
  const first = makePayload().images[0]!;
  const other = { ...first, imageId: 'legacy-1-1-2' };
  const db = makeDb([first, other]);

  await saveImageComments(db, first.imageId, 'Caries');

  assert.equal((await db.images.get(first.imageId))?.iComments, 'Caries');
  assert.equal((await db.images.get(other.imageId))?.iComments, '');
  assert.deepEqual(db.pendingRecords.map(record => record.metadataPatch), [{ iComments: 'Caries' }]);
});

test('saveImageAnnotations does not touch pending sync or the JPEG cache', async () => {
  const image = makePayload().images[0]!;
  const db = makeDb([image]);
  await db.pendingSync.add({
    id: 'pending-1',
    imageId: image.imageId,
    annotations: emptyAnnotations(),
    updatedAt: 1,
  });
  const next = {
    ...emptyAnnotations(),
    calibration: { pixelDistance: 10, mmDistance: 2, ratio: 0.2 },
  };

  await saveImageAnnotations(db, image.imageId, next);

  assert.deepEqual((await db.images.get(image.imageId))?.annotations, next);
  assert.equal(await db.pendingSync.count(), 1);
  assert.equal(await db.jpegs.count(), 0);
});
