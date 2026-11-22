import type { ViewerDatabase } from './db.ts';
import type { ImageAnnotations } from './types.ts';

let saveSequence = 0;

/**
 * Commit an annotation snapshot to the offline mirror and queue it for the
 * server. The Dexie row is the offline source of truth; pendingSync holds the
 * same whole snapshot so Task 12 can flush it to `annotations_json` later.
 */
export async function queueAnnotationSave(
  db: ViewerDatabase,
  imageId: string,
  annotations: ImageAnnotations,
): Promise<void> {
  await db.images.update(imageId, { annotations });

  const updatedAt = Date.now();
  saveSequence += 1;
  await db.pendingSync.add({
    id: `${imageId}:${updatedAt}:${saveSequence}`,
    imageId,
    annotations,
    updatedAt,
  });
}
