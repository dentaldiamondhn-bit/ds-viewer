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
  presets: [],
};
const editedAnnotations: ImageAnnotations = {
  calibration: { pixelDistance: 20, mmDistance: 5, ratio: 0.25 },
  rulerLines: [],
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
  writes: string[];
}

/** In-memory Dexie stand-in: no IndexedDB, browser globals or network. */
function fakeDb(seed: {
  studies?: ClinicStudy[];
  images?: ClinicImage[];
  pending?: PendingSyncRecord[];
} = {}): FakeDb {
  const studyRows = new Map((seed.studies ?? []).map(row => [row.studyId, row]));
  const imageRows = new Map((seed.images ?? []).map(row => [row.imageId, row]));
  const pendingRecords = [...(seed.pending ?? [])];
  const writes: string[] = [];

  const db = {
    studies: {
      count: async () => studyRows.size,
      toArray: async () => [...studyRows.values()],
      clear: async () => { writes.push('studies.clear'); studyRows.clear(); },
      bulkPut: async (rows: ClinicStudy[]) => {
        writes.push(`studies.bulkPut:${rows.length}`);
        for (const row of rows) studyRows.set(row.studyId, row);
      },
    },
    images: {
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
        if (index >= 0) pendingRecords.splice(index, 1);
      },
    },
    transaction: async (...args: unknown[]) => {
      const fn = args[args.length - 1] as () => Promise<void>;
      writes.push('transaction');
      await fn();
    },
  } as unknown as ViewerDatabase;

  return { db, studyRows, imageRows, pendingRecords, writes };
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

  assert.deepEqual(await pullMetadata(client, db), { studies: 1, images: 1 });
  assert.deepEqual([...studyRows.keys()], ['s-1']);
  assert.deepEqual([...imageRows.keys()], ['i-1']);
  assert.deepEqual(writes, [
    'transaction', 'studies.clear', 'images.clear', 'studies.bulkPut:1', 'images.bulkPut:1',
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

  assert.deepEqual(await pullMetadata(client, db), { studies: 1, images: 2 });
  assert.deepEqual([...imageRows.keys()], ['i-1', 'local-1']);
  assert.deepEqual(imageRows.get('local-1'), localCapture);
  assert.deepEqual(writes, [
    'transaction', 'studies.clear', 'images.clear', 'studies.bulkPut:1', 'images.bulkPut:2',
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

  assert.deepEqual(await pullMetadata(client, db), { studies: 2, images: 2 });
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
