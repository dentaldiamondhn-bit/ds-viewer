import Dexie, { type Table } from 'dexie';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Window } from '../../../../packages/handy-sensor/src/index.ts';
import { IMAGE_CACHE_MAX_BYTES, pruneImageCache, type CacheEntry } from './imageCache.ts';
import { isProtectedLocalCapture } from './localCaptureGuard.ts';
import { createDentalClient } from './supabase.ts';
import type {
  ClinicImage,
  ClinicPatient,
  ClinicStudy,
  ImageAnnotations,
  MetadataPatch,
} from './types.ts';

export interface CachedJpeg extends CacheEntry {
  blob: Blob;
}

export interface PendingSyncRecord {
  id: string;
  imageId: string;
  annotations: ImageAnnotations;
  metadataPatch?: MetadataPatch;
  updatedAt: number;
}

/** Unsynced capture bytes: never evicted by the ordinary JPEG LRU. */
export interface CaptureBlobRecord {
  imageId: string;
  blob: Blob;
  updatedAt: number;
}

export interface CaptureOutboxRecord {
  id: string;
  kind: 'capture' | 'soft-delete' | 'study-create' | 'study-update' | 'study-delete';
  /** Only set for `capture`/`soft-delete` kinds; undefined for study operations. */
  imageId?: string;
  /** The study to upsert/soft-delete for study operations. */
  study: ClinicStudy | null;
  status: 'queued' | 'in-flight' | 'failed';
  attempts: number;
  nextAttemptAt: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

/** Raw calibrated words retained so editor window sliders stay non-destructive. */
export interface StoredSensorFrame {
  imageId: string;
  width: number;
  height: number;
  corrected: Uint16Array;
  autoWindow: Window;
  gamma: number;
  updatedAt: number;
}

/**
 * Offline mirror schema only. Constructing this class does not touch IndexedDB;
 * Dexie opens the database lazily on the first table operation.
 */
export class ViewerDatabase extends Dexie {
  patients!: Table<ClinicPatient, number>;
  studies!: Table<ClinicStudy, string>;
  images!: Table<ClinicImage, string>;
  jpegs!: Table<CachedJpeg, string>;
  pendingSync!: Table<PendingSyncRecord, string>;
  sensorFrames!: Table<StoredSensorFrame, string>;
  syncOutbox!: Table<CaptureOutboxRecord, string>;
  captureBlobs!: Table<CaptureBlobRecord, string>;

  constructor() {
    super('ds-viewer');
    this.version(1).stores({
      patients: 'legacyPatientId',
      studies: 'studyId, legacyPatientId, patientNo',
      images: 'imageId, studyId, [studyId+iArrayPos]',
      jpegs: 'imageId, lastUsed',
      pendingSync: 'id, updatedAt',
    });
    this.version(2).stores({
      patients: 'legacyPatientId',
      studies: 'studyId, legacyPatientId, patientNo',
      images: 'imageId, studyId, [studyId+iArrayPos]',
      jpegs: 'imageId, lastUsed',
      pendingSync: 'id, updatedAt',
      sensorFrames: 'imageId, updatedAt',
    });
    this.version(3).stores({
      patients: 'legacyPatientId',
      studies: 'studyId, legacyPatientId, patientNo',
      images: 'imageId, studyId, [studyId+iArrayPos]',
      jpegs: 'imageId, lastUsed',
      pendingSync: 'id, updatedAt',
      sensorFrames: 'imageId, updatedAt',
      syncOutbox: 'id, imageId, status, createdAt, nextAttemptAt',
      captureBlobs: 'imageId, updatedAt',
    });
    this.version(4).stores({
      patients: 'legacyPatientId',
      studies: 'studyId, legacyPatientId, patientNo, isDeleted, deletedAt',
      images: 'imageId, studyId, [studyId+iArrayPos], isDeleted, deletedAt',
      jpegs: 'imageId, lastUsed',
      pendingSync: 'id, updatedAt',
      sensorFrames: 'imageId, updatedAt',
      syncOutbox: 'id, imageId, status, createdAt, nextAttemptAt',
      captureBlobs: 'imageId, updatedAt',
    });
  }
}

export function openViewerDb(): ViewerDatabase {
  return new ViewerDatabase();
}

export async function getSensorFrame(
  db: ViewerDatabase,
  imageId: string,
): Promise<StoredSensorFrame | undefined> {
  return db.sensorFrames.get(imageId);
}

/** Store an on-demand JPEG and shrink the cache back under its hard cap. */
export async function putImageBlob(
  db: ViewerDatabase,
  imageId: string,
  blob: Blob,
  protectedIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  await db.jpegs.put({ imageId, bytes: blob.size, lastUsed: Date.now(), blob });
  await enforceCacheLimit(db, new Set([imageId, ...protectedIds]));
}

/** Bytes captured locally before their first successful upload. */
export async function getCaptureBlob(
  db: ViewerDatabase,
  imageId: string,
): Promise<Blob | undefined> {
  const entry = await db.captureBlobs.get(imageId);
  return entry?.blob;
}

/** Blob precedence for the editor: protected capture bytes, then the LRU cache. */
export async function getDisplayBlob(
  db: ViewerDatabase,
  image: ClinicImage,
): Promise<Blob | undefined> {
  const capture = await getCaptureBlob(db, image.imageId);
  if (capture) return capture;
  return (await db.jpegs.get(image.imageId))?.blob;
}

/** A public URL may only be used once the capture has been synced. */
export function canUsePublicUrl(image: ClinicImage): boolean {
  return !isProtectedLocalCapture(image) && (image.syncStatus ?? 'synced') === 'synced';
}

/** Return a cached JPEG, promoting it to most-recently-used. */
export async function getImageBlob(db: ViewerDatabase, imageId: string): Promise<Blob | undefined> {
  const cached = await db.jpegs.get(imageId);
  if (!cached) return undefined;
  await touchImage(db, imageId);
  return cached.blob;
}

/** Bump an entry's recency without rewriting its bytes. */
export async function touchImage(
  db: ViewerDatabase,
  imageId: string,
  protectedIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  await db.jpegs.update(imageId, { lastUsed: Date.now() });
  await enforceCacheLimit(db, new Set([imageId, ...protectedIds]));
}

async function enforceCacheLimit(
  db: ViewerDatabase,
  protectedIds: ReadonlySet<string>,
): Promise<void> {
  const [entries, images] = await Promise.all([db.jpegs.toArray(), db.images.toArray()]);
  // Local captures have publicUrl=null, so an evicted JPEG cannot be fetched again.
  const localCaptureIds = images.filter(isProtectedLocalCapture).map(image => image.imageId);
  const keptIds = new Set(
    pruneImageCache(
      entries,
      IMAGE_CACHE_MAX_BYTES,
      new Set([...protectedIds, ...localCaptureIds]),
    ).map(entry => entry.imageId),
  );
  const staleIds = entries.filter(entry => !keptIds.has(entry.imageId)).map(entry => entry.imageId);
  if (staleIds.length > 0) await db.jpegs.bulkDelete(staleIds);
}

/**
 * Create a study in the local Dexie mirror only. `remoteId` stays pending
 * (`undefined`) until a successful Supabase upsert assigns the remote UUID.
 * Never writes to the `patients` table: the study carries its patient
 * identity denormalized (`legacyPatientId`, `patientNo`, `patientName`).
 */
export async function createLocalStudy(
  db: ViewerDatabase,
  input: Omit<ClinicStudy, 'studyId' | 'remoteId'> & {
    studyId?: string;
    remoteId?: string;
    /** New-patient first/last name, written to local `patients` table. */
    firstName?: string;
    lastName?: string;
  },
): Promise<ClinicStudy> {
  const studyId = input.studyId ?? `local-${Date.now()}`;
  const study: ClinicStudy = {
    studyId,
    clinicId: input.clinicId,
    legacyPatientId: input.legacyPatientId,
    legacyStudyId: input.legacyStudyId ?? Date.now(),
    patientNo: input.patientNo,
    patientName: input.patientName,
    studyDate: input.studyDate ?? new Date().toISOString(),
    sAlignment: input.sAlignment,
    sDescription: input.sDescription,
    sComments: input.sComments ?? '',
    isDeleted: false,
    remoteId: input.remoteId,
    pendingSync: input.pendingSync,
    syncStatus: input.syncStatus,
  };
  await db.transaction('rw', db.studies, db.patients, async () => {
    await db.studies.put(study);
    // A brand-new patient is written to the local patients table so the
    // Recent History tree can group by patient and the patient survives
    // metadata pulls even before the study syncs to Supabase.
    if (input.firstName || input.lastName) {
      await db.patients.put({
        legacyPatientId: input.legacyPatientId,
        patientNo: input.patientNo,
        firstName: input.firstName ?? '',
        lastName: input.lastName ?? '',
        isDeleted: false,
      });
    }
  });
  return study;
}

/**
 * Soft-delete a study and all of its images in the local Dexie mirror.
 * Sets `isDeleted = true`; rows are never removed from `patients`.
 */
export async function softDeleteStudy(
  db: ViewerDatabase,
  studyId: string,
): Promise<{ study: ClinicStudy | null; imageCount: number }> {
  const study = await db.studies.get(studyId);
  if (!study) return { study: null, imageCount: 0 };
  const images = await db.images.where('studyId').equals(studyId).toArray();
  await db.transaction('rw', db.studies, db.images, async () => {
    await db.studies.update(studyId, { isDeleted: true });
    for (const image of images) {
      await db.images.update(image.imageId, { isDeleted: true });
    }
  });
  return { study: { ...study, isDeleted: true }, imageCount: images.length };
}

/**
 * Upsert a study's denormalized metadata to Supabase `dental_studies`
 * (anon-key dental client, Clerk auth). Mirrors the column set used by the
 * capture outbox drain. Returns the remote UUID, or null when it cannot be
 * resolved. Never touches `patients`.
 */
export async function upsertStudyToSupabase(
  client: SupabaseClient,
  study: ClinicStudy,
): Promise<string | null> {
  const { data, error } = await client
    .from('dental_studies')
    .upsert(
      {
        legacy_patient_id: String(study.legacyPatientId),
        legacy_study_id: String(study.legacyStudyId),
        patient_no: study.patientNo,
        patient_name: study.patientName,
        actual_study_date: study.studyDate,
        s_alignment: String(study.sAlignment),
        s_description: study.sDescription,
        s_comments: study.sComments,
        is_deleted: study.isDeleted,
      },
      { onConflict: 'legacy_patient_id,legacy_study_id' },
    )
    .select('id')
    .single();
  if (error) throw error;
  if (!data || typeof (data as { id?: unknown }).id !== 'string') return null;
  return (data as { id: string }).id;
}

/**
 * Soft-delete a study and its images in Supabase by setting `is_deleted =
 * true` on `dental_studies` and `dental_images`. Never touches `patients`.
 */
export async function softDeleteRecordsInSupabase(
  client: SupabaseClient,
  study: ClinicStudy,
  imageIds: readonly number[],
): Promise<void> {
  await upsertStudyToSupabase(client, { ...study, isDeleted: true });
  for (const legacyImageId of imageIds) {
    const { error } = await client
      .from('dental_images')
      .update({ is_deleted: true })
      .eq('legacy_image_id', String(legacyImageId));
    if (error) throw error;
  }
}

/**
 * Soft-delete images by setting `isDeleted = true` and `deletedAt` timestamp.
 * Also persists the change to Supabase `dental_images`.
 */
export async function softDeleteImages(
  db: ViewerDatabase,
  imageIds: readonly string[],
): Promise<number> {
  const imagesToDelete: ClinicImage[] = [];
  for (const imageId of imageIds) {
    const image = await db.images.get(imageId);
    if (image && !image.isDeleted) {
      imagesToDelete.push(image);
    }
  }

  if (imagesToDelete.length === 0) return 0;

  const deletedAt = new Date().toISOString();

  // Update local Dexie
  await db.transaction('rw', db.images, async () => {
    for (const image of imagesToDelete) {
      await db.images.update(image.imageId, { isDeleted: true, deletedAt });
    }
  });

  // Persist to Supabase
  const client = createDentalClient();
  if (client) {
    const remoteIds = imagesToDelete.filter(img => img.remoteId).map(img => img.remoteId!);
    const legacyIds = imagesToDelete.filter(img => img.legacyImageId).map(img => String(img.legacyImageId));

    if (remoteIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .update({ is_deleted: true, deleted_at: deletedAt })
        .in('id', remoteIds);
      if (error) throw new Error(`Supabase soft-delete failed: ${error.message}`);
    }
    if (legacyIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .update({ is_deleted: true, deleted_at: deletedAt })
        .in('legacy_image_id', legacyIds);
      if (error) throw new Error(`Supabase soft-delete (legacy) failed: ${error.message}`);
    }
  }

  return imagesToDelete.length;
}

/**
 * Restore soft-deleted images by setting `isDeleted = false` and clearing `deletedAt`.
 * Also persists the change to Supabase `dental_images`.
 */
export async function restoreImages(
  db: ViewerDatabase,
  imageIds: readonly string[],
): Promise<number> {
  const imagesToRestore: ClinicImage[] = [];
  for (const imageId of imageIds) {
    const image = await db.images.get(imageId);
    if (image && image.isDeleted) {
      imagesToRestore.push(image);
    }
  }

  if (imagesToRestore.length === 0) return 0;

  // Update local Dexie
  await db.transaction('rw', db.images, async () => {
    for (const image of imagesToRestore) {
      await db.images.update(image.imageId, { isDeleted: false, deletedAt: undefined });
    }
  });

  // Persist to Supabase
  const client = createDentalClient();
  if (client) {
    const remoteIds = imagesToRestore.filter(img => img.remoteId).map(img => img.remoteId!);
    const legacyIds = imagesToRestore.filter(img => img.legacyImageId).map(img => String(img.legacyImageId));

    if (remoteIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .update({ is_deleted: false, deleted_at: null })
        .in('id', remoteIds);
      if (error) throw new Error(`Supabase restore failed: ${error.message}`);
    }
    if (legacyIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .update({ is_deleted: false, deleted_at: null })
        .in('legacy_image_id', legacyIds);
      if (error) throw new Error(`Supabase restore (legacy) failed: ${error.message}`);
    }
  }

  return imagesToRestore.length;
}

/**
 * Restore a soft-deleted study and all its images.
 * Also persists the change to Supabase `dental_studies` and `dental_images`.
 */
export async function restoreStudy(
  db: ViewerDatabase,
  studyId: string,
): Promise<{ study: ClinicStudy | null; imageCount: number }> {
  const study = await db.studies.get(studyId);
  if (!study) return { study: null, imageCount: 0 };
  const images = await db.images.where('studyId').equals(studyId).toArray();

  // Update local Dexie
  await db.transaction('rw', db.studies, db.images, async () => {
    await db.studies.update(studyId, { isDeleted: false, deletedAt: undefined });
    for (const image of images) {
      await db.images.update(image.imageId, { isDeleted: false, deletedAt: undefined });
    }
  });

  // Persist to Supabase
  const client = createDentalClient();
  if (client) {
    // Restore study
    if (study.remoteId) {
      const { error } = await client
        .from('dental_studies')
        .update({ is_deleted: false, deleted_at: null })
        .eq('id', study.remoteId);
      if (error) throw new Error(`Supabase study restore failed: ${error.message}`);
    } else if (study.legacyStudyId) {
      const { error } = await client
        .from('dental_studies')
        .update({ is_deleted: false, deleted_at: null })
        .eq('legacy_patient_id', String(study.legacyPatientId))
        .eq('legacy_study_id', String(study.legacyStudyId));
      if (error) throw new Error(`Supabase study restore (legacy) failed: ${error.message}`);
    }

    // Restore images
    const remoteIds = images.filter(img => img.remoteId).map(img => img.remoteId!);
    const legacyIds = images.filter(img => img.legacyImageId).map(img => String(img.legacyImageId));

    if (remoteIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .update({ is_deleted: false, deleted_at: null })
        .in('id', remoteIds);
      if (error) throw new Error(`Supabase image restore failed: ${error.message}`);
    }
    if (legacyIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .update({ is_deleted: false, deleted_at: null })
        .in('legacy_image_id', legacyIds);
      if (error) throw new Error(`Supabase image restore (legacy) failed: ${error.message}`);
    }
  }

  return { study: { ...study, isDeleted: false, deletedAt: undefined }, imageCount: images.length };
}

/**
 * Permanently delete images (hard delete) from local Dexie.
 * Also removes associated blobs and sensor frames.
 * Also deletes from Supabase `dental_images`.
 */
export async function permanentDeleteImages(
  db: ViewerDatabase,
  imageIds: readonly string[],
): Promise<number> {
  const imagesToDelete: ClinicImage[] = [];
  for (const imageId of imageIds) {
    const image = await db.images.get(imageId);
    if (image) {
      imagesToDelete.push(image);
    }
  }

  if (imagesToDelete.length === 0) return 0;

  // Delete from local Dexie
  await db.transaction('rw', db.images, db.captureBlobs, db.sensorFrames, async () => {
    for (const image of imagesToDelete) {
      await db.images.delete(image.imageId);
      await db.captureBlobs.delete(image.imageId);
      await db.sensorFrames.delete(image.imageId);
    }
  });

  // Delete from Supabase
  const client = createDentalClient();
  if (client) {
    const remoteIds = imagesToDelete.filter(img => img.remoteId).map(img => img.remoteId!);
    const legacyIds = imagesToDelete.filter(img => img.legacyImageId).map(img => String(img.legacyImageId));

    if (remoteIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .delete()
        .in('id', remoteIds);
      if (error) throw new Error(`Supabase permanent delete failed: ${error.message}`);
    }
    if (legacyIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .delete()
        .in('legacy_image_id', legacyIds);
      if (error) throw new Error(`Supabase permanent delete (legacy) failed: ${error.message}`);
    }
  }

  return imagesToDelete.length;
}

/**
 * Permanently delete a study and all its images (hard delete).
 * Also deletes from Supabase `dental_studies` and `dental_images`.
 */
export async function permanentDeleteStudy(
  db: ViewerDatabase,
  studyId: string,
): Promise<{ imageCount: number }> {
  const images = await db.images.where('studyId').equals(studyId).toArray();
  const study = await db.studies.get(studyId);

  // Delete from local Dexie
  const imageIds = images.map(i => i.imageId);
  await db.transaction('rw', db.studies, db.images, db.captureBlobs, db.sensorFrames, async () => {
    await db.studies.delete(studyId);
    for (const imageId of imageIds) {
      await db.images.delete(imageId);
      await db.captureBlobs.delete(imageId);
      await db.sensorFrames.delete(imageId);
    }
  });

  // Delete from Supabase
  const client = createDentalClient();
  if (client && study) {
    // Delete study
    if (study.remoteId) {
      const { error } = await client
        .from('dental_studies')
        .delete()
        .eq('id', study.remoteId);
      if (error) throw new Error(`Supabase study permanent delete failed: ${error.message}`);
    } else if (study.legacyStudyId) {
      const { error } = await client
        .from('dental_studies')
        .delete()
        .eq('legacy_patient_id', String(study.legacyPatientId))
        .eq('legacy_study_id', String(study.legacyStudyId));
      if (error) throw new Error(`Supabase study permanent delete (legacy) failed: ${error.message}`);
    }

    // Delete images
    const remoteIds = images.filter(img => img.remoteId).map(img => img.remoteId!);
    const legacyIds = images.filter(img => img.legacyImageId).map(img => String(img.legacyImageId));

    if (remoteIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .delete()
        .in('id', remoteIds);
      if (error) throw new Error(`Supabase image permanent delete failed: ${error.message}`);
    }
    if (legacyIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .delete()
        .in('legacy_image_id', legacyIds);
      if (error) throw new Error(`Supabase image permanent delete (legacy) failed: ${error.message}`);
    }
  }

  return { imageCount: imageIds.length };
}

/**
 * Get all soft-deleted images.
 */
export async function getDeletedImages(db: ViewerDatabase): Promise<ClinicImage[]> {
  return db.images.filter(img => img.isDeleted).toArray();
}

/**
 * Get all soft-deleted studies.
 */
export async function getDeletedStudies(db: ViewerDatabase): Promise<ClinicStudy[]> {
  return db.studies.filter(study => study.isDeleted).toArray();
}

/**
 * Permanently delete all soft-deleted items (empty recycle bin).
 * Also deletes from Supabase `dental_studies` and `dental_images`.
 */
export async function emptyRecycleBin(db: ViewerDatabase): Promise<{ studies: number; images: number }> {
  const deletedStudies = await getDeletedStudies(db);
  const deletedImages = await getDeletedImages(db);
  const studyIds = deletedStudies.map(s => s.studyId);
  const imageIds = deletedImages.map(i => i.imageId);

  // Delete from local Dexie
  await db.transaction('rw', db.studies, db.images, db.captureBlobs, db.sensorFrames, async () => {
    if (studyIds.length > 0) {
      await db.studies.bulkDelete(studyIds);
    }
    if (imageIds.length > 0) {
      await db.images.bulkDelete(imageIds);
      await db.captureBlobs.bulkDelete(imageIds);
      await db.sensorFrames.bulkDelete(imageIds);
    }
  });

  // Delete from Supabase
  const client = createDentalClient();
  if (client) {
    // Delete studies
    const studyRemoteIds = deletedStudies.filter(s => s.remoteId).map(s => s.remoteId!);
    const studyLegacyIds = deletedStudies.filter(s => s.legacyStudyId).map(s => ({ legacy_patient_id: String(s.legacyPatientId), legacy_study_id: String(s.legacyStudyId) }));

    if (studyRemoteIds.length > 0) {
      const { error } = await client
        .from('dental_studies')
        .delete()
        .in('id', studyRemoteIds);
      if (error) throw new Error(`Supabase study empty recycle bin failed: ${error.message}`);
    }
    for (const legacy of studyLegacyIds) {
      const { error } = await client
        .from('dental_studies')
        .delete()
        .eq('legacy_patient_id', legacy.legacy_patient_id)
        .eq('legacy_study_id', legacy.legacy_study_id);
      if (error) throw new Error(`Supabase study empty recycle bin (legacy) failed: ${error.message}`);
    }

    // Delete images
    const imageRemoteIds = deletedImages.filter(img => img.remoteId).map(img => img.remoteId!);
    const imageLegacyIds = deletedImages.filter(img => img.legacyImageId).map(img => String(img.legacyImageId));

    if (imageRemoteIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .delete()
        .in('id', imageRemoteIds);
      if (error) throw new Error(`Supabase image empty recycle bin failed: ${error.message}`);
    }
    if (imageLegacyIds.length > 0) {
      const { error } = await client
        .from('dental_images')
        .delete()
        .in('legacy_image_id', imageLegacyIds);
      if (error) throw new Error(`Supabase image empty recycle bin (legacy) failed: ${error.message}`);
    }
  }

  return { studies: studyIds.length, images: imageIds.length };
}

/**
 * Get count of soft-deleted items.
 */
export async function getDeletedCounts(db: ViewerDatabase): Promise<{ studies: number; images: number }> {
  const [studies, images] = await Promise.all([
    db.studies.filter(study => study.isDeleted).count(),
    db.images.filter(img => img.isDeleted).count(),
  ]);
  return { studies, images };
}