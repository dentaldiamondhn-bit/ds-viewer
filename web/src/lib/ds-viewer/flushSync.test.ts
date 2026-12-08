import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PendingSyncRecord, ViewerDatabase } from './db.ts';
import type { ImageAnnotations } from './types.ts';
import { flushPendingSync } from './flushSync.ts';

interface UpdateCall {
  table: string;
  payload: Record<string, unknown>;
  column: string;
  value: string;
}

/** In-memory stubs only: no IndexedDB, browser globals, credentials or network. */
function fakeClientAndDb(options: {
  remoteId?: string;
  legacyImageId?: number;
  updateError?: Error;
} = {}): {
  client: SupabaseClient;
  db: ViewerDatabase;
  calls: UpdateCall[];
  pending: PendingSyncRecord[];
} {
  const calls: UpdateCall[] = [];
  const pending: PendingSyncRecord[] = [];
  const client = {
    from: (table: string) => ({
      update: (payload: Record<string, unknown>) => ({
        eq: async (column: string, value: string) => {
          calls.push({ table, payload, column, value });
          return { error: options.updateError ?? null };
        },
      }),
    }),
  } as unknown as SupabaseClient;

  const db = {
    images: {
      get: async () => ({
        remoteId: options.remoteId,
        legacyImageId: options.legacyImageId ?? 1234,
      }),
    },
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

  return { client, db, calls, pending };
}

test('flushPendingSync updates only annotations_json and clears the queue on success', async () => {
  const { client, db, calls, pending } = fakeClientAndDb();
  await db.pendingSync.put({
    id: 'p1',
    imageId: 'img-1',
    annotations: { rulerLines: [] } as unknown as ImageAnnotations,
    updatedAt: 1,
  });
  const result = await flushPendingSync(client, db);
  assert.equal(result.pushed, 1);
  assert.equal(pending.length, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.table, 'dental_images');
  assert.deepEqual(calls[0]!.payload, { annotations_json: { rulerLines: [] } });
});

test('flushPendingSync targets the remote UUID and maps a metadata patch', async () => {
  const { client, db, calls, pending } = fakeClientAndDb({ remoteId: 'uuid-1' });
  const annotations = { rulerLines: [] } as unknown as ImageAnnotations;
  await db.pendingSync.put({
    id: 'p2',
    imageId: 'legacy-78-56-1',
    annotations,
    metadataPatch: {
      iComments: 'local comment',
      tLocationRaw: '4',
      teethUniversal: [4],
      dentition: 'legacy-deciduous',
    },
    updatedAt: 2,
  });

  assert.deepEqual(await flushPendingSync(client, db), { pushed: 1, failed: 0 });

  assert.equal(calls[0]!.column, 'id');
  assert.equal(calls[0]!.value, 'uuid-1');
  assert.deepEqual(calls[0]!.payload, {
    annotations_json: annotations,
    i_comments: 'local comment',
    t_location_raw: '4',
    teeth_universal: [4],
    dentition: 'legacy-deciduous',
  });
  assert.equal(pending.length, 0);
});

test('flushPendingSync falls back to legacy_image_id for an unsynced capture', async () => {
  const { client, db, calls } = fakeClientAndDb({ legacyImageId: 1234 });
  await db.pendingSync.put({
    id: 'p3', imageId: 'legacy-78-56-1',
    annotations: { rulerLines: [] } as unknown as ImageAnnotations,
    updatedAt: 1,
  });

  await flushPendingSync(client, db);

  assert.equal(calls[0]!.column, 'legacy_image_id');
  assert.equal(calls[0]!.value, '1234');
});

test('flushPendingSync keeps a queue row after the remote update fails', async () => {
  const { client, db, pending } = fakeClientAndDb({ updateError: new Error('RLS denied') });
  await db.pendingSync.put({
    id: 'p4', imageId: 'img-4',
    annotations: { rulerLines: [] } as unknown as ImageAnnotations,
    updatedAt: 1,
  });

  assert.deepEqual(await flushPendingSync(client, db), { pushed: 0, failed: 1 });
  assert.equal(pending.length, 1, 'the failed write stays queued for the next flush');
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
