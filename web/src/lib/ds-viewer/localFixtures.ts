/** Idempotent local fixture seeding. Never clears or merges an existing mirror. */

import type { ViewerDatabase } from './db.ts';
import type { LocalFixturePayload } from './fixtureRows.ts';
import type { ImageAnnotations } from './types.ts';

export interface LocalSeedResult {
  studies: number;
  images: number;
  fixtureStudyIds: string[];
  skipped: boolean;
}

export async function seedLocalFixtures(
  db: ViewerDatabase,
  payload: LocalFixturePayload,
): Promise<LocalSeedResult> {
  const [studyCount, imageCount] = await Promise.all([
    db.studies.count(),
    db.images.count(),
  ]);
  if (studyCount > 0 || imageCount > 0) {
    return {
      studies: studyCount,
      images: imageCount,
      fixtureStudyIds: payload.fixtureStudyIds,
      skipped: true,
    };
  }

  await db.transaction('rw', db.patients, db.studies, db.images, async () => {
    await Promise.all([
      db.patients.bulkPut(payload.patients),
      db.studies.bulkPut(payload.studies),
      db.images.bulkPut(payload.images),
    ]);
  });

  return {
    studies: payload.studies.length,
    images: payload.images.length,
    fixtureStudyIds: payload.fixtureStudyIds,
    skipped: false,
  };
}

/** Local edits stay in Dexie; they never enter the Supabase pending-sync queue. */
export async function saveImageComments(
  db: ViewerDatabase,
  imageId: string,
  comments: string,
): Promise<void> {
  await db.images.update(imageId, { iComments: comments });
}

export async function saveImageAnnotations(
  db: ViewerDatabase,
  imageId: string,
  annotations: ImageAnnotations,
): Promise<void> {
  await db.images.update(imageId, { annotations });
}
