import test from 'node:test';
import assert from 'node:assert/strict';
import { WIDTH, HEIGHT, type DecodedFrame, type Window } from '../../../../packages/handy-sensor/src/index.ts';
import { saveCapturedRadiograph } from './localCapture.ts';
import { captureQueueCounts } from './captureSync.ts';
import { openViewerDb, type ViewerDatabase } from './db.ts';
import type { ClinicalCaptureResult, PreviewSliders } from './sensorAdapter.ts';
import type { ClinicImage, ClinicStudy } from './types.ts';

const autoWindow: Window = { f34: 73, f38: 1488, threshold: 3840, cumulativeBelow: 0, cumulativeAbove: 0 };

const study: ClinicStudy = {
  studyId: 'legacy-78-56',
  clinicId: 'c-1',
  legacyPatientId: 78,
  legacyStudyId: 56,
  patientNo: 'P78',
  patientName: 'Test, Patient',
  studyDate: '2026-01-01',
  sAlignment: 4,
  sDescription: 'Bitewing',
  sComments: '',
  isDeleted: false,
};

function makeResult(): ClinicalCaptureResult {
  const corrected = new Uint16Array(WIDTH * HEIGHT).fill(1000);
  const luma8 = new Uint8Array(WIDTH * HEIGHT).fill(128);
  const decoded: DecodedFrame = {
    unpacked: corrected.slice(),
    corrected,
    windowed: luma8.slice(),
    tonemapped: luma8.slice(),
    window: autoWindow,
  };
  return {
    wire: new Uint8Array(0),
    decoded,
    luma8,
    mode: 'immediate',
    sliders: { f34: 73, f38: 1488, gamma: 0.8 },
    calibrationApplied: false,
  };
}

interface FakeTable<T> {
  rows: Map<string, T>;
  put(row: T): Promise<void>;
  get(id: string): Promise<T | undefined>;
  update(id: string, changes: Partial<T>): Promise<number>;
  toArray(): Promise<T[]>;
  where(field: string): { equals(value: unknown): { toArray(): Promise<T[]> } };
}

function table<T>(keyOf: (row: T) => string): FakeTable<T> {
  const rows = new Map<string, T>();
  return {
    rows,
    async put(row) { rows.set(keyOf(row), structuredClone(row)); },
    async get(id) { return rows.get(id) ? structuredClone(rows.get(id)!) : undefined; },
    async update(id, changes) {
      const existing = rows.get(id);
      if (!existing) return 0;
      rows.set(id, { ...existing, ...changes } as T);
      return 1;
    },
    async toArray() { return [...rows.values()].map(r => structuredClone(r)); },
    where(field: string) {
      return {
        equals: (value) => ({
          toArray: async () =>
            Promise.resolve([...rows.values()].filter((r: any) => r[field] === value)),
        }),
      };
    },
  };
}

function fakeDb(): ViewerDatabase {
  const images = table<ClinicImage>(row => row.imageId);
  const captureBlobs = table<{ imageId: string; blob: Blob; updatedAt: number }>(
    row => row.imageId,
  );
  const sensorFrames = table<{
    imageId: string; width: number; height: number; corrected: Uint16Array;
    autoWindow: Window; gamma: number; updatedAt: number;
  }>(row => row.imageId);
  const syncOutbox = table<{
    id: string; imageId: string; kind: string; status: string; attempts: number;
    nextAttemptAt: number; lastError: string | null; createdAt: number; updatedAt: number; study: unknown;
  }>(row => row.id);
  return {
    images,
    captureBlobs,
    sensorFrames,
    syncOutbox,
    studies: table<ClinicStudy>(row => row.studyId) as unknown as ViewerDatabase['studies'],
    jpegs: table<{ imageId: string; bytes: number; lastUsed: number; blob: Blob }>(
      row => row.imageId,
    ) as unknown as ViewerDatabase['jpegs'],
    pendingSync: table<{ id: string; imageId: string; annotations: unknown; metadataPatch?: unknown; updatedAt: number }>(
      row => row.id,
    ) as unknown as ViewerDatabase['pendingSync'],
    transaction: async (...args: unknown[]) => {
      const fn = args[args.length - 1];
      if (typeof fn === 'function') await (fn as () => Promise<void>)();
    },
  } as unknown as ViewerDatabase;
}

test('video/scan snapshot saves into the active study and queues the outbox', async () => {
  const db = fakeDb();
  const now = () => 1_000_000;
  const encoded: Blob[] = [];
  const saved = await saveCapturedRadiograph(
    db,
    { study, existingImages: [], result: makeResult(), sliders: { f34: 73, f38: 1488, gamma: 0.8 } },
    {
      encodeJpeg: async () => {
        const b = new Blob(['fake-jpeg'], { type: 'image/jpeg' });
        encoded.push(b);
        return b;
      },
      now,
    },
  );
  assert.equal(saved.studyId, study.studyId);
  assert.equal(saved.localCapture, true);
  assert.equal(saved.syncStatus, 'pending');

  const stored = await db.images.get(saved.imageId);
  assert.ok(stored, 'image stored in Dexie');
  assert.equal(stored!.isDeleted, false);

  const blob = await db.captureBlobs.get(saved.imageId);
  assert.ok(blob, 'capture blob stored');
  assert.equal(encoded.length, 1);

  const frame = await db.sensorFrames.get(saved.imageId);
  assert.ok(frame, 'sensor frame stored');

  const job = await db.syncOutbox.get(`capture:${saved.imageId}`);
  assert.ok(job, 'outbox job queued');
  assert.equal(job.status, 'queued');
  assert.equal(job.kind, 'capture');

  const counts = await captureQueueCounts(db);
  assert.equal(counts.pending, 1);
  assert.equal(counts.failed, 0);
});
