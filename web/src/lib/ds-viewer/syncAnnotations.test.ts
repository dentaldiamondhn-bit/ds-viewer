import test from 'node:test';
import assert from 'node:assert/strict';
import type { PendingSyncRecord, ViewerDatabase } from './db.ts';
import type { ImageAnnotations } from './types.ts';
import { emptyAnnotations } from './annotations.ts';
import { queueAnnotationSave, queueMetadataPatch } from './syncAnnotations.ts';

/** Minimal in-memory stand-in: no IndexedDB, browser globals or network. */
function fakeDb(): { db: ViewerDatabase; pending: PendingSyncRecord[] } {
  const rows = new Map<string, { annotations: ImageAnnotations }>();
  const pending: PendingSyncRecord[] = [];
  const db = {
    images: {
      update: async (imageId: string, patch: { annotations: ImageAnnotations }) => {
        const row = rows.get(imageId) ?? { annotations: emptyAnnotations() };
        row.annotations = patch.annotations;
        rows.set(imageId, row);
        return 1;
      },
      get: async (imageId: string) => rows.get(imageId),
    },
    pendingSync: {
      add: async (record: PendingSyncRecord) => {
        pending.push(record);
        return record.id;
      },
      count: async () => pending.length,
    },
  } as unknown as ViewerDatabase;
  return { db, pending };
}

test('queueAnnotationSave writes through Dexie and marks pending sync', async () => {
  const { db, pending } = fakeDb();
  await queueAnnotationSave(db, 'img-1', emptyAnnotations());
  assert.equal(pending.length, 1);
  assert.deepEqual(pending[0]?.annotations, emptyAnnotations());
  assert.equal(pending[0]?.metadataPatch, undefined);
});

test('queueMetadataPatch keeps comments and metadata alongside annotations', async () => {
  const { db, pending } = fakeDb();
  const patch = {
    iComments: 'local comment',
    tLocationRaw: '4',
    teethUniversal: [4],
    dentition: 'permanent' as const,
  };

  await queueMetadataPatch(db, 'img-2', patch);

  assert.equal(pending.length, 1);
  assert.deepEqual(pending[0]?.metadataPatch, patch);
  assert.deepEqual(pending[0]?.annotations, emptyAnnotations());
});

test('queueAnnotationSave accepts an optional metadata patch in the same queue row', async () => {
  const { db, pending } = fakeDb();
  const annotations = { ...emptyAnnotations(), rulerLines: [] };
  const metadataPatch = { iComments: 'edited' };

  await queueAnnotationSave(db, 'img-3', annotations, metadataPatch);

  assert.equal(pending.length, 1, 'one queue row per save, not two');
  assert.deepEqual(pending[0]?.annotations, annotations);
  assert.deepEqual(pending[0]?.metadataPatch, metadataPatch);
});
