import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PendingSyncRecord, ViewerDatabase } from './db.ts';
import type { ImageAnnotations } from './types.ts';
import { flushPendingSync } from './flushSync.ts';

/** A client stub that exposes the payload handed to `.update()` for assertions. */
type FakeClient = SupabaseClient & { lastUpdatePayload: unknown };

/** In-memory stubs only: no IndexedDB, browser globals, credentials or network. */
function fakeClientAndDb(): { client: FakeClient; db: ViewerDatabase } {
  const pending: PendingSyncRecord[] = [];
  let lastUpdatePayload: unknown = null;

  const client = {
    from: () => ({
      update: (payload: unknown) => {
        lastUpdatePayload = payload;
        return { eq: async () => ({ error: null }) };
      },
    }),
    get lastUpdatePayload() {
      return lastUpdatePayload;
    },
  } as unknown as FakeClient;

  const db = {
    pendingSync: {
      put: async (record: PendingSyncRecord) => {
        const index = pending.findIndex(row => row.id === record.id);
        if (index >= 0) pending[index] = record;
        else pending.push(record);
      },
      count: async () => pending.length,
      orderBy: (_key: string) => ({
        toArray: async () => [...pending].sort((a, b) => a.updatedAt - b.updatedAt),
      }),
      delete: async (id: string) => {
        const index = pending.findIndex(row => row.id === id);
        if (index >= 0) pending.splice(index, 1);
      },
    },
  } as unknown as ViewerDatabase;

  return { client, db };
}

test('flushPendingSync updates only annotations_json and clears the queue on success', async () => {
  const { client, db } = fakeClientAndDb();
  await db.pendingSync.put({
    id: 'p1',
    imageId: 'img-1',
    annotations: { rulerLines: [] } as unknown as ImageAnnotations,
    updatedAt: 1,
  });
  const result = await flushPendingSync(client, db);
  assert.equal(result.pushed, 1);
  assert.equal(await db.pendingSync.count(), 0);
  assert.deepEqual(client.lastUpdatePayload, { annotations_json: { rulerLines: [] } });
});

test('flushPendingSync reports zero counts when the Dexie read rejects', async () => {
  const db = {
    pendingSync: {
      orderBy: () => ({
        toArray: async () => {
          throw new Error('IndexedDB read failed');
        },
      }),
    },
  } as unknown as ViewerDatabase;
  const client = {
    from: () => {
      throw new Error('no writes should be attempted after a failed read');
    },
  } as unknown as SupabaseClient;

  assert.deepEqual(await flushPendingSync(client, db), { pushed: 0, failed: 0 });
});
