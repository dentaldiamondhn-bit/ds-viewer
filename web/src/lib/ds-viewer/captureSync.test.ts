import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildCaptureObjectPath,
  captureQueueCounts,
  drainCaptureOutbox,
  installCaptureSyncTriggers,
  nextAttemptDelayMs,
  requestCaptureOutboxDrain,
} from './captureSync.ts';
import type { CaptureOutboxRecord, ViewerDatabase } from './db.ts';
import type { ClinicImage, ClinicStudy } from './types.ts';

const study: ClinicStudy = {
  studyId: 'legacy-78-56',
  clinicId: 'c-1',
  legacyPatientId: 78,
  legacyStudyId: 56,
  patientNo: 'P78',
  patientName: 'Test, Patient',
  studyDate: '2026-01-01',
  sAlignment: 18,
  sDescription: 'Full mouth',
  sComments: 'comment',
  isDeleted: false,
};

const image: ClinicImage = {
  imageId: 'legacy-78-56-1',
  studyId: study.studyId,
  clinicId: 'c-1',
  legacyImageId: 1,
  iArrayPos: 0,
  tLocationRaw: '4',
  teethUniversal: [4],
  dentition: 'permanent',
  iComments: 'local comment',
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
  localCapture: true,
  pendingSync: true,
  syncStatus: 'pending',
};

const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' });

function job(overrides: Partial<CaptureOutboxRecord> = {}): CaptureOutboxRecord {
  return {
    id: 'capture:legacy-78-56-1',
    kind: 'capture',
    imageId: image.imageId,
    study,
    status: 'queued',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

interface FakeDb {
  db: ViewerDatabase;
  images: Map<string, ClinicImage>;
  studies: Map<string, ClinicStudy>;
  jpegs: Map<string, Blob>;
  captureBlobs: Map<string, { imageId: string; blob: Blob; updatedAt: number }>;
  pendingSync: Map<string, unknown>;
  outbox: Map<string, CaptureOutboxRecord>;
  transactions: string[][];
}

function mapTable<T>(rows: Map<string, T>, key: (row: T) => string) {
  return {
    name: 'table',
    get: async (id: string) => rows.get(id) ? structuredClone(rows.get(id)!) : undefined,
    put: async (row: T) => { rows.set(key(row), structuredClone(row)); },
    delete: async (id: string) => { rows.delete(id); },
    toArray: async () => [...rows.values()].map(row => structuredClone(row)),
    update: async (id: string, changes: Partial<T>) => {
      const current = rows.get(id);
      if (current) rows.set(id, { ...current, ...changes });
      return current ? 1 : 0;
    },
  };
}

function fakeDb(jobs: CaptureOutboxRecord[] = []): FakeDb {
  const images = new Map([[image.imageId, structuredClone(image)]]);
  const studies = new Map([[study.studyId, structuredClone(study)]]);
  const jpegs = new Map<string, Blob>();
  const captureBlobs = new Map([[image.imageId, { imageId: image.imageId, blob, updatedAt: 0 }]]);
  const pendingSync = new Map<string, unknown>();
  const outbox = new Map(jobs.map(row => [row.id, structuredClone(row)]));
  const transactions: string[][] = [];

  const tables = {
    images: { ...mapTable(images, (row: ClinicImage) => row.imageId), name: 'images' },
    studies: { ...mapTable(studies, (row: ClinicStudy) => row.studyId), name: 'studies' },
    jpegs: {
      ...mapTable(jpegs, () => image.imageId),
      name: 'jpegs',
      put: async (row: { imageId: string; blob: Blob }) => { jpegs.set(row.imageId, row.blob); },
    },
    captureBlobs: {
      ...mapTable(captureBlobs, (row: { imageId: string }) => row.imageId),
      name: 'captureBlobs',
    },
    syncOutbox: { ...mapTable(outbox, (row: CaptureOutboxRecord) => row.id), name: 'syncOutbox' },
    pendingSync: { ...mapTable(pendingSync, () => 'id'), name: 'pendingSync' },
  };

  const db = {
    ...tables,
    async transaction(...args: unknown[]) {
      const touched = (args.slice(1, -1) as Array<{ name: string }>).map(table => table.name);
      transactions.push(touched);
      await (args[args.length - 1] as () => Promise<void>)();
    },
  };
  return {
    db: db as unknown as ViewerDatabase,
    images, studies, jpegs, captureBlobs, pendingSync, outbox, transactions,
  };
}

interface FakeClient {
  client: SupabaseClient;
  calls: Array<Record<string, unknown>>;
}

function fakeClient(overrides: {
  studyId?: string;
  imageId?: string;
  uploadError?: Error | null;
  studyGate?: Promise<unknown>;
} = {}): FakeClient {
  const calls: Array<Record<string, unknown>> = [];
  const client = {
    from(table: string) {
      if (table !== 'dental_studies' && table !== 'dental_images') {
        throw new Error(`unexpected table request: ${table}`);
      }
      return {
        upsert: (payload: unknown, options: unknown) => {
          calls.push({ kind: 'upsert', table, payload, options });
          return {
            select: () => ({
              single: async () => {
                if (table === 'dental_studies' && overrides.studyGate) await overrides.studyGate;
                return {
                  data: { id: table === 'dental_studies' ? overrides.studyId ?? 'study-uuid' : overrides.imageId ?? 'image-uuid' },
                  error: null,
                };
              },
            }),
          };
        },
        update: (payload: unknown) => ({
          eq: async (column: string, value: string) => {
            calls.push({ kind: 'update', table, payload, column, value });
            return { error: null };
          },
        }),
      };
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, uploadBlob: Blob, options: unknown) => {
          calls.push({ kind: 'upload', bucket, path, blob: uploadBlob, options });
          if (overrides.uploadError) return { error: overrides.uploadError };
          return { error: null };
        },
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://cdn.test/${bucket}/${path}` },
        }),
      }),
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

test('buildCaptureObjectPath uses the deterministic legacy key layout', () => {
  assert.equal(buildCaptureObjectPath(study, image), '78/56/78-56-1.jpg');
});

test('drainCaptureOutbox uploads and upserts the capture, then commits remote ids atomically', async () => {
  const state = fakeDb([job()]);
  const { client, calls } = fakeClient();

  const result = await drainCaptureOutbox(client, state.db, { now: () => 100 });

  assert.deepEqual(result, { pushed: 1, failed: 0, deferred: 0 });
  assert.deepEqual(calls.map(call => call.kind), ['upsert', 'upload', 'upsert']);
  assert.equal(calls[0]!.table, 'dental_studies');
  assert.deepEqual(calls[0]!.options, { onConflict: 'legacy_patient_id,legacy_study_id' });
  const studyPayload = calls[0]!.payload as Record<string, unknown>;
  assert.equal(studyPayload.legacy_patient_id, '78');
  assert.equal(studyPayload.legacy_study_id, '56');
  assert.equal(studyPayload.study_number, 'legacy-56');
  assert.ok(!Object.values(studyPayload).includes('patients'));
  assert.equal(calls[1]!.bucket, 'diamond_xrays');
  assert.equal(calls[1]!.path, '78/56/78-56-1.jpg');
  assert.equal((calls[1]!.blob as Blob).size, blob.size);
  assert.equal((calls[1]!.blob as Blob).type, blob.type);
  assert.deepEqual(calls[1]!.options, { upsert: true, contentType: 'image/jpeg' });
  assert.equal(calls[2]!.table, 'dental_images');
  assert.deepEqual(calls[2]!.options, { onConflict: 'legacy_image_id' });
  const imagePayload = calls[2]!.payload as Record<string, unknown>;
  assert.equal(imagePayload.legacy_image_id, '1');
  assert.equal(imagePayload.study_id, 'study-uuid');
  assert.equal(imagePayload.image_path, '78/56/78-56-1.jpg');
  assert.equal(imagePayload.public_url, 'https://cdn.test/diamond_xrays/78/56/78-56-1.jpg');
  assert.equal(imagePayload.file_size, blob.size);
  assert.equal(imagePayload.mime_type, 'image/jpeg');
  assert.equal(imagePayload.i_comments, 'local comment');
  assert.equal(imagePayload.t_location_raw, '4');
  assert.deepEqual(imagePayload.teeth_universal, [4]);
  assert.deepEqual(imagePayload.annotations_json, image.annotations);
  assert.ok(!('captured_by' in imagePayload), 'captured_by comes from the Postgres default');

  const stored = state.images.get(image.imageId)!;
  assert.equal(stored.imageId, image.imageId, 'stable Dexie PK is unchanged');
  assert.equal(stored.legacyImageId, 1);
  assert.equal(stored.remoteId, 'image-uuid');
  assert.equal(stored.syncStatus, 'synced');
  assert.equal(stored.pendingSync, false);
  assert.equal(stored.publicUrl, 'https://cdn.test/diamond_xrays/78/56/78-56-1.jpg');
  assert.equal(stored.storagePath, '78/56/78-56-1.jpg');
  assert.equal(state.studies.get(study.studyId)?.remoteId, 'study-uuid');
  assert.equal(state.jpegs.get(image.imageId)?.size, blob.size);
  assert.equal(state.captureBlobs.has(image.imageId), false);
  assert.equal(state.outbox.size, 0);
  assert.deepEqual(state.transactions[state.transactions.length - 1], [
    'images', 'studies', 'jpegs', 'captureBlobs', 'syncOutbox',
  ]);
});

test('network failure defers the capture, keeps the local blob, and schedules backoff', async () => {
  const state = fakeDb([job()]);
  const { client } = fakeClient({ uploadError: new TypeError('Failed to fetch') });

  const result = await drainCaptureOutbox(client, state.db, { now: () => 500 });

  assert.deepEqual(result, { pushed: 0, failed: 0, deferred: 1 });
  const stored = state.images.get(image.imageId)!;
  assert.equal(stored.pendingSync, true);
  assert.equal(stored.syncStatus, 'failed');
  assert.equal(state.captureBlobs.has(image.imageId), true, 'the only local copy stays renderable');
  const queued = state.outbox.get(job().id)!;
  assert.equal(queued.status, 'failed');
  assert.equal(queued.attempts, 1);
  assert.equal(queued.nextAttemptAt, 500 + nextAttemptDelayMs(1));
  assert.equal(queued.lastError, 'Failed to fetch');
});

test('non-network upload errors are counted as failures', async () => {
  const state = fakeDb([job()]);
  const { client } = fakeClient({ uploadError: new Error('permission denied') });

  const result = await drainCaptureOutbox(client, state.db, { now: () => 500 });

  assert.deepEqual(result, { pushed: 0, failed: 1, deferred: 0 });
  assert.equal(state.outbox.get(job().id)?.attempts, 1);
});

test('jobs whose nextAttemptAt is in the future are skipped', async () => {
  const state = fakeDb([job({ nextAttemptAt: 1000 })]);
  const { client, calls } = fakeClient();

  const result = await drainCaptureOutbox(client, state.db, { now: () => 500 });

  assert.deepEqual(result, { pushed: 0, failed: 0, deferred: 0 });
  assert.equal(calls.length, 0);
  assert.equal(state.outbox.get(job().id)?.status, 'queued');
});

test('soft-delete jobs update only dental_images.is_deleted and retire the outbox row', async () => {
  const state = fakeDb([job({
    id: 'soft-delete:legacy-78-56-1',
    kind: 'soft-delete',
    nextAttemptAt: 0,
  })]);
  const { client, calls } = fakeClient();

  const result = await drainCaptureOutbox(client, state.db, { now: () => 100 });

  assert.deepEqual(result, { pushed: 1, failed: 0, deferred: 0 });
  assert.deepEqual(calls.map(call => call.kind), ['update']);
  assert.equal(calls[0]!.table, 'dental_images');
  assert.deepEqual(calls[0]!.payload, { is_deleted: true });
  assert.equal(calls[0]!.column, 'legacy_image_id');
  assert.equal(calls[0]!.value, '1');
  const stored = state.images.get(image.imageId)!;
  assert.equal(stored.isDeleted, true);
  assert.equal(stored.syncStatus, 'synced');
  assert.equal(stored.pendingSync, false);
  assert.equal(state.outbox.size, 0);
});

test('requestCaptureOutboxDrain is single-flight under concurrent triggers', async () => {
  const state = fakeDb([job()]);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const { client, calls } = fakeClient({ studyGate: gate });

  const first = requestCaptureOutboxDrain({ client, db: state.db, now: () => 100 });
  const second = requestCaptureOutboxDrain({ client, db: state.db, now: () => 100 });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(calls.filter(call => call.kind === 'upsert' && call.table === 'dental_studies').length, 1);
  release();
  const firstResult = await first;
  const secondResult = await second;

  assert.equal(firstResult, secondResult);
  assert.deepEqual(firstResult, { pushed: 1, failed: 0, deferred: 0 });
  assert.equal(calls.filter(call => call.kind === 'upsert' && call.table === 'dental_studies').length, 1);
});

test('installCaptureSyncTriggers listens for online and visible tab focus, and cleans up', () => {
  const target = new EventTarget();
  let drains = 0;
  let visible = false;
  const cleanup = installCaptureSyncTriggers({
    target,
    drain: () => { drains += 1; },
    isVisible: () => visible,
  });

  target.dispatchEvent(new Event('online'));
  assert.equal(drains, 1);
  target.dispatchEvent(new Event('visibilitychange'));
  assert.equal(drains, 1, 'a hidden tab does not drain');
  visible = true;
  target.dispatchEvent(new Event('visibilitychange'));
  assert.equal(drains, 2);
  cleanup();
  target.dispatchEvent(new Event('online'));
  target.dispatchEvent(new Event('visibilitychange'));
  assert.equal(drains, 2, 'cleanup removes both listeners');
});

test('captureQueueCounts reports queued, in-flight and failed jobs', async () => {
  const state = fakeDb([
    job({ id: 'capture:1', status: 'queued' }),
    job({ id: 'capture:2', status: 'in-flight' }),
    job({ id: 'capture:3', status: 'failed' }),
  ]);
  assert.deepEqual(await captureQueueCounts(state.db), { pending: 2, failed: 1 });
});
