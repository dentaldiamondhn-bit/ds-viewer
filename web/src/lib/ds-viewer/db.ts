import Dexie, { type Table } from 'dexie';
import { IMAGE_CACHE_MAX_BYTES, pruneImageCache, type CacheEntry } from './imageCache.ts';
import type { ClinicImage, ClinicPatient, ClinicStudy, ImageAnnotations } from './types.ts';

export interface CachedJpeg extends CacheEntry {
  blob: Blob;
}

export interface PendingSyncRecord {
  id: string;
  imageId: string;
  annotations: ImageAnnotations;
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

  constructor() {
    super('ds-viewer');
    this.version(1).stores({
      patients: 'legacyPatientId',
      studies: 'studyId, legacyPatientId, patientNo',
      images: 'imageId, studyId, [studyId+iArrayPos]',
      jpegs: 'imageId, lastUsed',
      pendingSync: 'id, updatedAt',
    });
  }
}

export function openViewerDb(): ViewerDatabase {
  return new ViewerDatabase();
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
  const entries = await db.jpegs.toArray();
  const keptIds = new Set(
    pruneImageCache(entries, IMAGE_CACHE_MAX_BYTES, protectedIds).map(entry => entry.imageId),
  );
  const staleIds = entries.filter(entry => !keptIds.has(entry.imageId)).map(entry => entry.imageId);
  if (staleIds.length > 0) await db.jpegs.bulkDelete(staleIds);
}
