import Dexie, { type Table } from 'dexie';
import type { Window } from '../../../../packages/handy-sensor/src/index.ts';
import { IMAGE_CACHE_MAX_BYTES, pruneImageCache, type CacheEntry } from './imageCache.ts';
import { isProtectedLocalCapture } from './localCaptureGuard.ts';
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
  kind: 'capture' | 'soft-delete';
  imageId: string;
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
