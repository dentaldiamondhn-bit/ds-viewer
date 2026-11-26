/** Local fixture seeding: reconcile the mirror without discarding local edits. */

import type { ViewerDatabase } from './db.ts';
import type { LocalFixturePayload } from './fixtureRows.ts';
import type { ImageAnnotations } from './types.ts';

export interface LocalSeedResult {
  studies: number;
  images: number;
  fixtureStudyIds: string[];
  skipped: boolean;
  removed: number;
}

export async function seedLocalFixtures(
  db: ViewerDatabase,
  payload: LocalFixturePayload,
): Promise<LocalSeedResult> {
  const [existingImages, existingStudies, existingPatients] = await Promise.all([
    db.images.toArray(),
    db.studies.toArray(),
    db.patients.toArray(),
  ]);

  const previousImages = new Map(existingImages.map(image => [image.imageId, image]));
  const mergedImages = payload.images.map((image) => {
    const previous = previousImages.get(image.imageId);
    if (!previous) return image;
    return {
      ...image,
      iComments: previous.iComments,
      tLocationRaw: previous.tLocationRaw,
      teethUniversal: previous.teethUniversal,
      dentition: previous.dentition,
      annotations: previous.annotations,
    };
  });

  const imageIds = new Set(payload.images.map(image => image.imageId));
  const studyIds = new Set(payload.studies.map(study => study.studyId));
  const patientIds = new Set(payload.patients.map(patient => patient.legacyPatientId));
  const staleImageIds = existingImages
    .filter(image => !imageIds.has(image.imageId))
    .map(image => image.imageId);
  const staleStudyIds = existingStudies
    .filter(study => !studyIds.has(study.studyId))
    .map(study => study.studyId);
  const stalePatientIds = existingPatients
    .filter(patient => !patientIds.has(patient.legacyPatientId))
    .map(patient => patient.legacyPatientId);

  await db.transaction('rw', db.patients, db.studies, db.images, async () => {
    await Promise.all([
      db.patients.bulkPut(payload.patients),
      db.studies.bulkPut(payload.studies),
      db.images.bulkPut(mergedImages),
    ]);
    await Promise.all([
      db.patients.bulkDelete(stalePatientIds),
      db.studies.bulkDelete(staleStudyIds),
      db.images.bulkDelete(staleImageIds),
    ]);
  });

  return {
    studies: payload.studies.length,
    images: payload.images.length,
    fixtureStudyIds: payload.fixtureStudyIds,
    skipped: false,
    removed: staleImageIds.length + staleStudyIds.length + stalePatientIds.length,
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
