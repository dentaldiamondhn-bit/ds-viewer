import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PendingSyncRecord, ViewerDatabase } from './db.ts';
import { flushPendingSync } from './flushSync.ts';
import { filterVisibleImages, filterVisibleStudies, pageRange, pullMetadata } from './sync.ts';
import type { ClinicImage, ClinicStudy, ImageAnnotations } from './types.ts';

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

test('sync source has no clinic scoping', () => {
  const source = readFileSync(new URL('./sync.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\.eq\(\s*['"]clinic_id['"]/);
  assert.equal(source.includes('filterStudiesForClinic'), false);
  assert.doesNotMatch(source, /export async function pullMetadata\([^)]*clinicId: string/s);
});

/** Server-shaped rows: the mapping under test reads these exact column names. */
const serverStudyRow = {
  id: 's-1',
  clinic_id: null,
  legacy_patient_id: '78',
  legacy_study_id: '56',
  patient_no: 'P1',
  paciente_id: null,
  patient_name: 'Ada Lovelace',
  study_date: null,
  actual_study_date: '2026-01-01',
  s_alignment: null,
  s_description: '',
  s_comments: '',
  is_deleted: false,
};

const serverAnnotations: ImageAnnotations = {
  calibration: { pixelDistance: 10, mmDistance: 2, ratio: 0.2 },
  rulerLines: [],
  drawings: [],
  diagnosisMarkers: [],
  texts: [],
  mmPerPixel: null,
  presets: [],
};
const editedAnnotations: ImageAnnotations = {
  calibration: { pixelDistance: 20, mmDistance: 5, ratio: 0.25 },
  rulerLines: [],
  drawings: [],
  diagnosisMarkers: [],
  texts: [],
  mmPerPixel: null,
  presets: [],
};

const serverImageRow = {
  id: 'i-1',
  study_id: 's-1',
  clinic_id: null,
  image_path: '78/56/one.jpg',
  public_url: null,
  legacy_image_id: '1234',
  i_array_pos: 1,
  t_location_raw: '',
  teeth_universal: [],
  dentition: 'permanent',
  i_comments: '',
  acquire_mode: null,
  is_deleted: false,
  annotations_json: serverAnnotations,
};

interface FakeDb {
  db: ViewerDatabase;
  studyRows: Map<string, ClinicStudy>;
  imageRows: Map<string, ClinicImage>;
  pendingRecords: PendingSyncRecord[];
  patients: Map<string, unknown>;
  jpegs: Map<string, Blob>;
  captureBlobs: Map<string, Blob>;
  sensorFrames: Map<string, unknown>;
  writes: string[];
  transactionTables: string[][];
}

/** In-memory Dexie stand-in: no IndexedDB, browser globals or network. */
function fakeDb(seed: {
  studies?: ClinicStudy[];
  images?: ClinicImage[];
  pending?: PendingSyncRecord[];
  patients?: unknown[];
  jpegs?: Array<[string, Blob]>;
  captureBlobs?: Array<[string, Blob]>;
  sensorFrames?: unknown[];
} = {}): FakeDb {
  const studyRows = new Map((seed.studies ?? []).map(row => [row.studyId, row]));
  const imageRows = new Map((seed.images ?? []).map(row => [row.imageId, row]));
  const pendingRecords = [...(seed.pending ?? [])];
  const patients = new Map((seed.patients ?? []).map(row => [String((row as { id?: unknown }).id ?? ''), row]));
  const jpegs = new Map(seed.jpegs ?? []);
  const captureBlobs = new Map(seed.captureBlobs ?? []);
  const sensorFrames = new Map((seed.sensorFrames ?? []).map(row => [String((row as { imageId?: unknown }).imageId ?? ''), row]));
  const writes: string[] = [];
  const transactionTables: string[][] = [];

  const blobTable = (name: string, rows: Map<string, Blob>) => ({
    name,
    get: async (id: string) => rows.get(id),
    delete: async (id: string) => { writes.push(`${name}.delete`); rows.delete(id); },
    toArray: async () => [...rows.values()],
    count: async () => rows.size,
  });

  const db = {
    studies: {
      name: 'studies',
      count: async () => studyRows.size,
      toArray: async () => [...studyRows.values()],
      clear: async () => { writes.push('studies.clear'); studyRows.clear(); },
      bulkPut: async (rows: ClinicStudy[]) => {
        writes.push(`studies.bulkPut:${rows.length}`);
        for (const row of rows) studyRows.set(row.studyId, row);
      },
    },
    images: {
      name: 'images',
      count: async () => imageRows.size,
      toArray: async () => [...imageRows.values()],
      clear: async () => { writes.push('images.clear'); imageRows.clear(); },
      bulkPut: async (rows: ClinicImage[]) => {
        writes.push(`images.bulkPut:${rows.length}`);
        for (const row of rows) imageRows.set(row.imageId, row);
      },
    },
    pendingSync: {
      toArray: async () => [...pendingRecords],
      count: async () => pendingRecords.length,
      orderBy: (_key: string) => ({
        toArray: async () => [...pendingRecords].sort((a, b) => a.updatedAt - b.updatedAt),
      }),
      delete: async (id: string) => {
        const index = pendingRecords.findIndex(row => row.id === id);
        if (index >= 0) { writes.push('pendingSync.delete'); pendingRecords.splice(index, 1); }
      },
    },
    patients: {
      count: async () => patients.size,
      toArray: async () => [...patients.values()],
      clear: async () => { writes.push('patients.clear'); patients.clear(); },
    },
    jpegs: blobTable('jpegs', jpegs),
    captureBlobs: blobTable('captureBlobs', captureBlobs),
    sensorFrames: {
      get: async (id: string) => sensorFrames.get(id),
      count: async () => sensorFrames.size,
    },
    transaction: async (...args: unknown[]) => {
      const touched = (args.slice(1, -1) as Array<{ name: string }>).map(table => table.name);
      transactionTables.push(touched);
      const fn = args[args.length - 1] as () => Promise<void>;
      writes.push('transaction');
      await fn();
    },
  } as unknown as ViewerDatabase;

  return {
    db, studyRows, imageRows, pendingRecords, patients, jpegs, captureBlobs, sensorFrames,
    writes, transactionTables,
  };
}

interface FakeClient {
  client: SupabaseClient;
  writes: Array<{ id: string; payload: unknown }>;
}

/** Read rows from the fake server; record annotation writes for flush assertions. */
function fakeClient(studyRows: unknown[], imageRows: unknown[]): FakeClient {
  const writes: Array<{ id: string; payload: unknown }> = [];
  const client = {
    from: (table: string) => ({
      select: (_columns: string) => ({
        range: async (_from: number, _to: number) => ({
          data: table === 'dental_studies' ? studyRows : imageRows,
          error: null,
        }),
      }),
      update: (payload: unknown) => ({
        eq: async (_column: string, id: string) => {
          writes.push({ id, payload });
          return { error: null };
        },
      }),
    }),
  } as unknown as SupabaseClient;
  return { client, writes };
}

test('pullMetadata refuses an empty server result instead of clearing a non-empty mirror', async () => {
  const { db, writes } = fakeDb({ studies: [study()], images: [image()] });
  const { client } = fakeClient([], []);

  await assert.rejects(() => pullMetadata(client, db), /no dental metadata/i);
  assert.deepEqual(writes, [], 'no Dexie write may happen on an empty server result');
});

test('pullMetadata still swaps rows when the server returns metadata', async () => {
  const { db, studyRows, imageRows, writes } = fakeDb({
    studies: [study({ studyId: 'old-study' })],
    images: [image({ imageId: 'old-image' })],
  });
  const { client } = fakeClient([serverStudyRow], [serverImageRow]);

  // old-study has no images and no server counterpart by legacy key, so it is
  // preserved as a local-only study (new behavior per rule 5b). The count
  // reflects server rows only, matching Supabase exactly.
  assert.deepEqual(await pullMetadata(client, db), { studies: 1, images: 1 });
  assert.deepEqual([...studyRows.keys()], ['s-1', 'old-study']);
  assert.deepEqual([...imageRows.keys()], ['i-1']);
  assert.deepEqual(writes, [
    'transaction', 'studies.clear', 'images.clear', 'studies.bulkPut:2', 'images.bulkPut:1',
  ]);
});

test('pullMetadata preserves a pending local capture across the server swap', async () => {
  const localCapture = image({
    imageId: 'local-1',
    studyId: 's-1',
    localCapture: true,
    pendingSync: true,
  });
  const { db, imageRows, writes } = fakeDb({
    studies: [study({ studyId: 'old-study' })],
    images: [localCapture],
  });
  const { client } = fakeClient([serverStudyRow], [serverImageRow]);

  // old-study has no images and no server counterpart by legacy key, so it is
  // preserved as a local-only study (new behavior per rule 5b). The count
  // reflects server rows only, matching Supabase exactly.
  assert.deepEqual(await pullMetadata(client, db), { studies: 1, images: 1 });
  assert.deepEqual([...imageRows.keys()], ['i-1', 'local-1']);
  assert.deepEqual(imageRows.get('local-1'), localCapture);
  assert.deepEqual(writes, [
    'transaction', 'studies.clear', 'images.clear', 'studies.bulkPut:2', 'images.bulkPut:2',
  ]);
});

test('pullMetadata keeps the study that owns a pending local capture', async () => {
  const localStudy = study({
    studyId: 'local-study',
    legacyPatientId: 9,
    legacyStudyId: 9,
    patientNo: 'P9',
    patientName: 'Local, Capture',
  });
  const localCapture = image({
    imageId: 'local-1',
    studyId: localStudy.studyId,
    localCapture: true,
    pendingSync: true,
  });
  const { db, studyRows, imageRows } = fakeDb({
    studies: [localStudy],
    images: [localCapture],
  });
  const { client } = fakeClient([serverStudyRow], [serverImageRow]);

  // Count reflects server rows only, matching Supabase exactly.
  assert.deepEqual(await pullMetadata(client, db), { studies: 1, images: 1 });
  assert.deepEqual([...studyRows.keys()], ['s-1', 'local-study']);
  assert.deepEqual([...imageRows.keys()], ['i-1', 'local-1']);
});

test('pullMetadata keeps a queued annotation visible and still flushable', async () => {
  const pending: PendingSyncRecord = {
    id: 'p-1',
    imageId: 'i-1',
    annotations: editedAnnotations,
    updatedAt: 1,
  };
  const { db, imageRows, pendingRecords } = fakeDb({ pending: [pending] });
  const { client } = fakeClient([serverStudyRow], [serverImageRow]);

  assert.deepEqual(await pullMetadata(client, db), { studies: 1, images: 1 });
  assert.deepEqual(imageRows.get('i-1')?.annotations, editedAnnotations);
  assert.deepEqual(pendingRecords, [pending], 'the queue survives the metadata swap');

  const flush = fakeClient([], []);
  assert.deepEqual(await flushPendingSync(flush.client, db), { pushed: 1, failed: 0 });
  assert.deepEqual(flush.writes, [{ id: 'i-1', payload: { annotations_json: editedAnnotations } }]);
  assert.deepEqual(pendingRecords, []);
});

// ---- Gate 6 reconciliation rules -------------------------------------------------------

const uuidStudyRow = { ...serverStudyRow, id: 'uuid-study-1' };
const uuidImageRow = {
  ...serverImageRow,
  id: 'uuid-image-1',
  study_id: 'uuid-study-1',
  legacy_image_id: '1',
  public_url: 'https://server.test/one.jpg',
};

test('rule 2: a pending capture with a UUID remote row keeps every local value and no public URL', async () => {
  const localStudy = study({ studyId: 'legacy-78-56', legacyPatientId: 78, legacyStudyId: 56 });
  const localCapture = image({
    imageId: 'legacy-78-56-1',
    studyId: localStudy.studyId,
    legacyImageId: 1,
    localCapture: true,
    pendingSync: true,
    syncStatus: 'in-flight',
    iComments: 'local comment',
    tLocationRaw: '4',
    annotations: editedAnnotations,
    publicUrl: null,
  });
  const { db, imageRows, studyRows } = fakeDb({ studies: [localStudy], images: [localCapture] });
  const { client } = fakeClient(
    [uuidStudyRow],
    [{ ...uuidImageRow, i_comments: 'server comment', t_location_raw: '99', annotations_json: serverAnnotations }],
  );

  assert.deepEqual(await pullMetadata(client, db), { studies: 1, images: 1 });
  assert.equal(imageRows.has('uuid-image-1'), false, 'the remote UUID never becomes a second Dexie row');
  assert.deepEqual(imageRows.get('legacy-78-56-1'), localCapture);
  assert.equal(studyRows.has('legacy-78-56'), true, 'the stable local study key survives');
  assert.deepEqual(studyRows.get('legacy-78-56')?.remoteId, 'uuid-study-1');
});

test('rule 3: remote soft-deletes drop only non-protected blobs', async () => {
  const localStudy = study({ studyId: 'legacy-78-56', legacyPatientId: 78, legacyStudyId: 56 });
  const pendingCapture = image({
    imageId: 'legacy-78-56-1',
    studyId: localStudy.studyId,
    legacyImageId: 1,
    localCapture: true,
    pendingSync: true,
    syncStatus: 'pending',
  });
  const syncedImage = image({
    imageId: 'legacy-78-56-2',
    studyId: localStudy.studyId,
    legacyImageId: 2,
    syncStatus: 'synced',
    pendingSync: false,
    remoteId: 'uuid-image-2',
  });
  const localBlob = new Blob(['pending'], { type: 'image/jpeg' });
  const syncedBlob = new Blob(['synced'], { type: 'image/jpeg' });
  const { db, imageRows, jpegs, captureBlobs } = fakeDb({
    studies: [localStudy],
    images: [pendingCapture, syncedImage],
    jpegs: [['legacy-78-56-1', localBlob], ['legacy-78-56-2', syncedBlob]],
    captureBlobs: [['legacy-78-56-1', localBlob], ['legacy-78-56-2', syncedBlob]],
  });
  const { client } = fakeClient([uuidStudyRow], [
    { ...uuidImageRow, is_deleted: true },
    { ...uuidImageRow, id: 'uuid-image-2', legacy_image_id: '2', is_deleted: true },
  ]);

  await pullMetadata(client, db);

  assert.equal(imageRows.get('legacy-78-56-2')?.isDeleted, true);
  assert.equal(imageRows.get('legacy-78-56-1')?.isDeleted, false, 'pending remote deletes do not win');
  assert.equal(jpegs.has('legacy-78-56-2'), false);
  assert.equal(captureBlobs.has('legacy-78-56-2'), false);
  assert.equal(jpegs.has('legacy-78-56-1'), true);
  assert.equal(captureBlobs.has('legacy-78-56-1'), true);
});

test('rule 4: the newest pending metadata patch overlays older remote metadata on a synced image', async () => {
  const { db, imageRows, pendingRecords } = fakeDb({
    studies: [study({ studyId: 'legacy-78-56', legacyPatientId: 78, legacyStudyId: 56 })],
    images: [image({
      imageId: 'legacy-78-56-2',
      studyId: 'legacy-78-56',
      legacyImageId: 2,
      syncStatus: 'synced',
      pendingSync: false,
      remoteId: 'uuid-image-2',
    })],
    pending: [{
      id: 'p-1',
      imageId: 'legacy-78-56-2',
      annotations: editedAnnotations,
      metadataPatch: {
        iComments: 'new comment',
        tLocationRaw: '7',
        teethUniversal: [7],
        dentition: 'legacy-deciduous',
      },
      updatedAt: 5,
    }],
  });
  const { client } = fakeClient([uuidStudyRow], [
    {
      ...uuidImageRow,
      id: 'uuid-image-2',
      legacy_image_id: '2',
      i_comments: 'server comment',
      t_location_raw: 'old',
      annotations_json: serverAnnotations,
    },
  ]);

  await pullMetadata(client, db);

  const merged = imageRows.get('legacy-78-56-2')!;
  assert.equal(merged.iComments, 'new comment');
  assert.equal(merged.tLocationRaw, '7');
  assert.deepEqual(merged.teethUniversal, [7]);
  assert.equal(merged.dentition, 'legacy-deciduous');
  assert.deepEqual(merged.annotations, editedAnnotations);
  assert.equal(merged.publicUrl, 'https://server.test/one.jpg');
  assert.deepEqual(pendingRecords.length, 1, 'the queue stays flushable');
});

test('rule 5: a pending capture keeps its study and patient when the pull omits both', async () => {
  const localStudy = study({ studyId: 'legacy-9-9', legacyPatientId: 9, legacyStudyId: 9 });
  const patient = { id: 9, name: 'Local, Capture' };
  const localCapture = image({
    imageId: 'legacy-9-9-1',
    studyId: localStudy.studyId,
    legacyImageId: 1,
    localCapture: true,
    pendingSync: true,
  });
  const { db, studyRows, imageRows, patients } = fakeDb({
    studies: [localStudy],
    images: [localCapture],
    patients: [patient],
  });
  const { client } = fakeClient([serverStudyRow], [serverImageRow]);

  await pullMetadata(client, db);

  assert.equal(studyRows.has('legacy-9-9'), true);
  assert.equal(imageRows.has('legacy-9-9-1'), true);
  assert.deepEqual([...patients.values()], [patient]);
});

test('rule 5b: pullMetadata preserves a local-only study with no images', async () => {
  const localStudy = study({
    studyId: 'local-study-99',
    legacyPatientId: 99,
    legacyStudyId: 99,
    patientNo: 'P99',
    patientName: 'Local, Only',
    studyDate: '2026-03-01',
  });
  const { db, studyRows } = fakeDb({ studies: [localStudy] });
  // Server returns an EXISTING study with different legacy keys — not our local one.
  const { client } = fakeClient([serverStudyRow], [serverImageRow]);

  await pullMetadata(client, db);

  assert.equal(studyRows.has('local-study-99'), true, 'local-only study survives pullMetadata');
  assert.deepEqual(studyRows.get('local-study-99')?.patientNo, 'P99');
});

test('rule 6: the swap uses one transaction and never writes patients, blobs or the sync queue', async () => {
  const localCapture = image({
    imageId: 'local-1',
    studyId: 's-1',
    localCapture: true,
    pendingSync: true,
  });
  const pending: PendingSyncRecord = {
    id: 'p-1', imageId: 'i-1', annotations: editedAnnotations, updatedAt: 1,
  };
  const { db, writes, transactionTables } = fakeDb({
    studies: [study()],
    images: [localCapture],
    pending: [pending],
    patients: [{ id: 1 }],
    jpegs: [['local-1', new Blob(['x'])]],
    captureBlobs: [['local-1', new Blob(['x'])]],
  });
  const { client } = fakeClient([serverStudyRow], [serverImageRow]);

  await pullMetadata(client, db);

  assert.equal(transactionTables.length, 1);
  assert.deepEqual(transactionTables[0], ['studies', 'images']);
  assert.deepEqual(writes, [
    'transaction', 'studies.clear', 'images.clear', 'studies.bulkPut:1', 'images.bulkPut:2',
  ]);
});

test('rule 7: remote UUID adoption preserves stable keys, frames, queue and a held selection', async () => {
  const localStudy = study({ studyId: 'legacy-78-56', legacyPatientId: 78, legacyStudyId: 56 });
  const syncedImage = image({
    imageId: 'legacy-78-56-2',
    studyId: localStudy.studyId,
    legacyImageId: 2,
    syncStatus: 'synced',
  });
  const selectedImageId = syncedImage.imageId;
  const frame = { imageId: selectedImageId, width: 1, height: 1 };
  const pending: PendingSyncRecord = {
    id: 'p-2', imageId: selectedImageId, annotations: editedAnnotations, updatedAt: 1,
  };
  const { db, imageRows, studyRows, sensorFrames, pendingRecords } = fakeDb({
    studies: [localStudy],
    images: [syncedImage],
    sensorFrames: [frame],
    pending: [pending],
  });
  const { client } = fakeClient([uuidStudyRow], [
    { ...uuidImageRow, id: 'uuid-image-2', legacy_image_id: '2' },
  ]);

  assert.deepEqual(await pullMetadata(client, db), { studies: 1, images: 1 });

  assert.equal(imageRows.has(selectedImageId), true, 'the externally held selection still resolves');
  assert.equal(imageRows.has('uuid-image-2'), false);
  assert.equal(imageRows.get(selectedImageId)?.remoteId, 'uuid-image-2');
  assert.equal(imageRows.get(selectedImageId)?.studyId, localStudy.studyId);
  assert.equal(studyRows.has('legacy-78-56'), true);
  assert.equal(studyRows.get('legacy-78-56')?.remoteId, 'uuid-study-1');
  assert.deepEqual(sensorFrames.get(selectedImageId), frame);
  assert.deepEqual(pendingRecords, [pending]);
});
