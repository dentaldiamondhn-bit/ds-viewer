import type { SupabaseClient } from '@supabase/supabase-js';
import type { ViewerDatabase } from './db.ts';

/**
 * Push queued annotation snapshots to Supabase, oldest first. The write is
 * scoped by the caller's clinic through RLS, so only the image's primary key is
 * filtered here. A queue entry is removed only after a successful update;
 * failures stay queued so a later flush can retry them.
 */
export async function flushPendingSync(
  client: SupabaseClient,
  db: ViewerDatabase,
): Promise<{ pushed: number; failed: number }> {
  const queued = await db.pendingSync.orderBy('updatedAt').toArray();
  let pushed = 0;
  let failed = 0;

  for (const record of queued) {
    try {
      const { error } = await client
        .from('dental_images')
        .update({ annotations_json: record.annotations })
        .eq('id', record.imageId);
      if (error) throw error;
      await db.pendingSync.delete(record.id);
      pushed += 1;
    } catch {
      failed += 1;
    }
  }

  return { pushed, failed };
}
