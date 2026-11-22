import test from 'node:test';
import assert from 'node:assert/strict';
import type { PendingSyncRecord, ViewerDatabase } from './db.ts';
import type { ImageAnnotations } from './types.ts';
import { emptyAnnotations } from './annotations.ts';
import { queueAnnotationSave } from './syncAnnotations.ts';

/** Minimal in-memory stand-in: no IndexedDB, browser globals or network. */
function fakeDb(): ViewerDatabase {
  const rows = new Map<string, { annotations: ImageAnnotations }>();
  const pending: PendingSyncRecord[] = [];
  return {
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
}

test('queueAnnotationSave writes through Dexie and marks pending sync', async () => {
  const db = fakeDb();
  await queueAnnotationSave(db, 'img-1', emptyAnnotations());
  assert.equal(await db.pendingSync.count(), 1);
});
