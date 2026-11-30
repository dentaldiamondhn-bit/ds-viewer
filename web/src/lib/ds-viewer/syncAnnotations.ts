import { emptyAnnotations } from './annotations.ts';
import type { ViewerDatabase } from './db.ts';
import type { ImageAnnotations, MetadataPatch } from './types.ts';

let saveSequence = 0;

/**
 * Queue a local metadata edit alongside the newest annotation snapshot. The
 * Dexie row is the offline source of truth; pendingSync holds the same values
 * so a later flush can push them to `dental_images` without waiting for a pull.
 */
export async function queueMetadataPatch(
  db: ViewerDatabase,
  imageId: string,
  metadataPatch: MetadataPatch,
): Promise<void> {
  await queueAnnotationSave(db, imageId, emptyAnnotations(), metadataPatch);
}

/**
 * Commit an annotation snapshot to the offline mirror and queue it for the
 * server. One queue row holds both the annotations and any metadata patch so
 * a single successful update clears them together.
 */
export async function queueAnnotationSave(
  db: ViewerDatabase,
  imageId: string,
  annotations: ImageAnnotations,
  metadataPatch?: MetadataPatch,
): Promise<void> {
  await db.images.update(imageId, { annotations });

  const updatedAt = Date.now();
  saveSequence += 1;
  await db.pendingSync.add({
    id: `${imageId}:${updatedAt}:${saveSequence}`,
    imageId,
    annotations,
    metadataPatch,
    updatedAt,
  });
}
