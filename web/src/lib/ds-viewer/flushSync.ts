import type { SupabaseClient } from '@supabase/supabase-js';
import type { ViewerDatabase } from './db.ts';

/**
 * Push queued annotation snapshots and metadata patches to Supabase, oldest
 * first. Synced images are targeted by their remote UUID; a local capture that
 * has not uploaded yet is targeted by its stable `legacy_image_id`. A queue
 * entry is removed only after a successful update; failures stay queued.
 */
export async function flushPendingSync(
  client: SupabaseClient,
  db: ViewerDatabase,
): Promise<{ pushed: number; failed: number }> {
  let pushed = 0;
  let failed = 0;

  try {
    const queued = await db.pendingSync.orderBy('updatedAt').toArray();
    for (const record of queued) {
      try {
        const image = typeof db.images?.get === 'function'
          ? await db.images.get(record.imageId)
          : undefined;
        const remoteId = image?.remoteId;
        const column = remoteId ? 'id' : 'legacy_image_id';
        const value = remoteId
          ?? (image?.legacyImageId !== undefined ? String(image.legacyImageId) : record.imageId);

        const payload: Record<string, unknown> = { annotations_json: record.annotations };
        const patch = record.metadataPatch;
        if (patch) {
          if (patch.iComments !== undefined) payload.i_comments = patch.iComments;
          if (patch.tLocationRaw !== undefined) payload.t_location_raw = patch.tLocationRaw;
          if (patch.teethUniversal !== undefined) payload.teeth_universal = patch.teethUniversal;
          if (patch.dentition !== undefined) payload.dentition = patch.dentition;
        }

        const { error } = await client
          .from('dental_images')
          .update(payload)
          .eq(column, value);
        if (error) throw error;
        await db.pendingSync.delete(record.id);
        pushed += 1;
      } catch {
        failed += 1;
      }
    }
  } catch {
    // A Dexie read failure means nothing was attempted. Keep the documented
    // return contract instead of rejecting the caller's flush.
    return { pushed, failed };
  }

  return { pushed, failed };
}
