import type { SupabaseClient } from '@supabase/supabase-js';
import { normaliseAnnotations } from './annotations.ts';
import type { PendingSyncRecord, ViewerDatabase } from './db.ts';
import { isProtectedLocalCapture } from './localCaptureGuard.ts';
import type { ClinicImage, ClinicStudy } from './types.ts';

/** PostgREST caps a single select; page below that cap so images are never truncated. */
const PAGE_SIZE = 1000;

/** Inclusive range for one metadata page, matching PostgREST's `.range(from, to)`. */
export function pageRange(page: number, pageSize = PAGE_SIZE): { from: number; to: number } {
  const from = page * pageSize;
  return { from, to: from + pageSize - 1 };
}

/** Every mapped column, including the base-table columns used as legacy fallbacks. */
const STUDY_COLUMNS = [
  'id',
  'clinic_id',
  'legacy_patient_id',
  'legacy_study_id',
  'patient_no',
  'paciente_id',
  'patient_name',
  'study_date',
  'actual_study_date',
  's_alignment',
  's_description',
  's_comments',
  'is_deleted',
  'deleted_at',
].join(', ');

const IMAGE_COLUMNS = [
  'id',
  'study_id',
  'clinic_id',
  'image_path',
  'public_url',
  'legacy_image_id',
  'i_array_pos',
  't_location_raw',
  'teeth_universal',
  'dentition',
  'i_comments',
  'acquire_mode',
  'is_deleted',
  'deleted_at',
  'annotations_json',
].join(', ');

interface StudyRow {
  id: string | null;
  clinic_id: string | null;
  legacy_patient_id: string | null;
  legacy_study_id: string | null;
  patient_no: string | null;
  paciente_id: string | null;
  patient_name: string | null;
  study_date: string | null;
  actual_study_date: string | null;
  s_alignment: string | number | null;
  s_description: string | null;
  s_comments: string | null;
  is_deleted: boolean | null;
  deleted_at: string | null;
}

interface ImageRow {
  id: string | null;
  study_id: string | null;
  clinic_id: string | null;
  image_path: string | null;
  public_url: string | null;
  legacy_image_id: string | null;
  i_array_pos: number | null;
  t_location_raw: string | null;
  teeth_universal: number[] | null;
  dentition: string | null;
  i_comments: string | null;
  acquire_mode: number | null;
  is_deleted: boolean | null;
  deleted_at: string | null;
  annotations_json: unknown;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function mapStudy(row: StudyRow): ClinicStudy | null {
  if (typeof row.id !== 'string') return null;
  return {
    studyId: row.id,
    clinicId: asText(row.clinic_id),
    legacyPatientId: asFiniteNumber(row.legacy_patient_id || row.paciente_id),
    legacyStudyId: asFiniteNumber(row.legacy_study_id),
    patientNo: asText(row.patient_no) || asText(row.paciente_id),
    patientName: asText(row.patient_name),
    studyDate: asText(row.actual_study_date) || asText(row.study_date),
    sAlignment: asFiniteNumber(row.s_alignment),
    sDescription: asText(row.s_description),
    sComments: asText(row.s_comments),
    isDeleted: row.is_deleted === true,
    deletedAt: row.deleted_at ?? undefined,
  };
}

function mapImage(row: ImageRow): ClinicImage | null {
  if (typeof row.id !== 'string' || typeof row.study_id !== 'string') return null;
  return {
    imageId: row.id,
    studyId: row.study_id,
    clinicId: asText(row.clinic_id),
    legacyImageId: asFiniteNumber(row.legacy_image_id),
    iArrayPos: asNullableNumber(row.i_array_pos),
    tLocationRaw: asText(row.t_location_raw),
    teethUniversal: Array.isArray(row.teeth_universal) ? row.teeth_universal.filter(Number.isFinite) : [],
    dentition: row.dentition === 'legacy-deciduous' ? 'legacy-deciduous' : 'permanent',
    iComments: asText(row.i_comments),
    acquireMode: asNullableNumber(row.acquire_mode),
    isDeleted: row.is_deleted === true,
    deletedAt: row.deleted_at ?? undefined,
    annotations: normaliseAnnotations(row.annotations_json),
    storagePath: asText(row.image_path),
    publicUrl: typeof row.public_url === 'string' ? row.public_url : null,
  };
}

/** Pure visibility predicates: soft-deleted rows stay in Dexie but never surface in the UI. */
export function filterVisibleStudies(studies: readonly ClinicStudy[]): ClinicStudy[] {
  return studies.filter(study => !study.isDeleted);
}

export function filterVisibleImages(images: readonly ClinicImage[]): ClinicImage[] {
  return images.filter(image => !image.isDeleted);
}

/** Fetch every RLS-visible row in pages, stopping at the first short page. */
async function fetchAllRows<T>(
  client: SupabaseClient,
  table: 'dental_studies' | 'dental_images',
  columns: string,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; ; page += 1) {
    const { from, to } = pageRange(page, PAGE_SIZE);
    const { data, error } = await client
      .from(table)
      .select(columns)
      .range(from, to);
    if (error) throw new Error(`${table} metadata sync failed: ${error.message} (code: ${error.code ?? 'unknown'})`);
    const pageRows = (data ?? []) as unknown as T[];
    rows.push(...pageRows);
    if (pageRows.length < PAGE_SIZE) return rows;
  }
}

function legacyStudyKey(patient: number, study: number): string {
  return `${patient}:${study}`;
}

/**
 * Mirror all RLS-visible metadata into Dexie. This selects columns only: no
 * Storage call and no JPEG bytes are ever fetched here. Remote UUIDs are
 * reconciled onto stable local keys so frames, the sync queue, and any held
 * selection keep resolving after a pull.
 */
export async function pullMetadata(
  client: SupabaseClient,
  db: ViewerDatabase,
): Promise<{ studies: number; images: number }> {
  const [studyRows, imageRows] = await Promise.all([
    fetchAllRows<StudyRow>(client, 'dental_studies', STUDY_COLUMNS),
    fetchAllRows<ImageRow>(client, 'dental_images', IMAGE_COLUMNS),
  ]);

  const [existingImages, existingStudies] = await Promise.all([
    db.images.toArray(),
    db.studies.toArray(),
  ]);

  // An anon request under authenticated-only RLS can return zero rows. Never let
  // that silently clear a populated offline mirror: refuse the swap instead.
  if (studyRows.length === 0 && imageRows.length === 0) {
    const localStudies = await db.studies.count();
    if (localStudies > 0 || existingImages.length > 0) {
      throw new Error('Server returned no dental metadata; keeping the non-empty offline mirror');
    }
  }

  // Sets of remote IDs currently present on Supabase for fast membership checks.
  const remoteStudyIds = new Set(studyRows.map(r => r.id).filter((id): id is string => typeof id === 'string'));
  const remoteImageIds = new Set(imageRows.map(r => r.id).filter((id): id is string => typeof id === 'string'));

  // Pending annotations and metadata patches are the offline source of truth.
  // The queue itself stays intact for the later flush.
  const pending = await db.pendingSync.toArray();
  const latestByImage = new Map<string, PendingSyncRecord>();
  for (const record of pending) {
    const current = latestByImage.get(record.imageId);
    if (!current || record.updatedAt >= current.updatedAt) {
      latestByImage.set(record.imageId, record);
    }
  }

  const localStudyByRemote = new Map(
    existingStudies.filter(study => study.remoteId).map(study => [study.remoteId!, study]),
  );
  const localStudyByLegacy = new Map(
    existingStudies.map(study => [legacyStudyKey(study.legacyPatientId, study.legacyStudyId), study]),
  );

  const mergedStudies: ClinicStudy[] = [];
  // Track which legacy keys have been matched to a remote row
  const matchedLegacyKeys = new Set<string>();
  for (const row of studyRows) {
    if (typeof row.id !== 'string') continue;
    const mapped = mapStudy(row);
    if (!mapped) continue;
    const legacyKey = legacyStudyKey(mapped.legacyPatientId, mapped.legacyStudyId);
    const local = localStudyByRemote.get(row.id)
      ?? localStudyByLegacy.get(legacyKey);
    mergedStudies.push(local
      ? { ...local, ...mapped, studyId: local.studyId, remoteId: row.id }
      : { ...mapped, remoteId: row.id });
    matchedLegacyKeys.add(legacyKey);
  }

  const mergedStudyIds = new Set(mergedStudies.map(study => study.studyId));

  // A capture's study may not exist on the server yet; keep its local parent so
  // the image remains reachable in the patient/study tree after the swap.
  const protectedLocals = existingImages.filter(isProtectedLocalCapture);
  for (const localStudy of existingStudies) {
    if (
      protectedLocals.some(image => image.studyId === localStudy.studyId) &&
      !mergedStudyIds.has(localStudy.studyId)
    ) {
      mergedStudies.push(localStudy);
      mergedStudyIds.add(localStudy.studyId);
    }
  }

  // Preserve local-only studies that have no server counterpart yet (for
  // example, a new study whose Supabase upsert is still pending). Without this
  // the swap below would clear them from Dexie.
  const remoteLegacyKeys = new Set(
    studyRows.map(row => `${row.legacy_patient_id}:${row.legacy_study_id}`),
  );
  for (const localStudy of existingStudies) {
    const key = `${localStudy.legacyPatientId}:${localStudy.legacyStudyId}`;
    // Only preserve if:
    // 1. Not already merged, AND
    // 2. Legacy key not present on server (truly local-only), AND
    // 3. Not a duplicate of a matched legacy key (i.e., not a stale Feb 15 row)
    // 4. Has NO remoteId (if it has a remoteId, it was previously synced and should be handled by the pruning logic below)
    const hasRemoteId = Boolean(localStudy.remoteId);
    const isDuplicateOfMatched = matchedLegacyKeys.has(key) && !mergedStudyIds.has(localStudy.studyId);
    if (!hasRemoteId && !mergedStudyIds.has(localStudy.studyId) && !remoteLegacyKeys.has(key) && !isDuplicateOfMatched) {
      mergedStudies.push(localStudy);
      mergedStudyIds.add(localStudy.studyId);
    }
  }

  // Prune local studies that are no longer on Supabase.
  // A study is stale if:
  // - It has a remoteId that is NOT in remoteStudyIds (deleted from Supabase), OR
  // - It was matched by legacy key but is a duplicate (another local study already claimed that legacy key)
  // Only keep stale studies if they have pendingSync or are protected parents.
  const protectedStudyIds = new Set(protectedLocals.map(img => img.studyId));
  for (const localStudy of existingStudies) {
    const hasRemoteId = Boolean(localStudy.remoteId);
    const isGoneFromRemote = hasRemoteId && !remoteStudyIds.has(localStudy.remoteId!);
    const hasPendingSync = localStudy.pendingSync === true;
    const isProtectedParent = protectedStudyIds.has(localStudy.studyId);

    // Also check if this study is a duplicate of a legacy key that was already matched
    const legacyKey = `${localStudy.legacyPatientId}:${localStudy.legacyStudyId}`;
    const isDuplicateOfMatched = matchedLegacyKeys.has(legacyKey) && !mergedStudyIds.has(localStudy.studyId);

    if ((isGoneFromRemote || isDuplicateOfMatched) && !hasPendingSync && !isProtectedParent) {
      // This study was deleted on Supabase (or is a duplicate of a matched legacy key)
      // and has no local pending changes — drop it.
      // Do NOT add to mergedStudies; it will be removed by the clear+bulkPut swap.
    } else if (!mergedStudyIds.has(localStudy.studyId)) {
      // Keep local studies that don't match remote but aren't gone-from-remote
      // (e.g., brand-new unsynced studies with no remoteId yet).
      mergedStudies.push(localStudy);
      mergedStudyIds.add(localStudy.studyId);
    }
  }

  const studyIdByRemote = new Map<string, string>();
  for (const study of mergedStudies) {
    if (study.remoteId) studyIdByRemote.set(study.remoteId, study.studyId);
  }

  const localImageByRemote = new Map(
    existingImages.filter(image => image.remoteId).map(image => [image.remoteId!, image]),
  );
  const localImageByLegacy = new Map(
    existingImages.map(image => [image.legacyImageId, image]),
  );

  const mergedImages: ClinicImage[] = [];
  for (const row of imageRows) {
    if (typeof row.id !== 'string') continue;
    const mapped = mapImage(row);
    if (!mapped) continue;
    const legacyId = Number(row.legacy_image_id);
    const local = localImageByRemote.get(row.id)
      ?? (Number.isFinite(legacyId) ? localImageByLegacy.get(legacyId) : undefined);

    // A protected capture is the offline source of truth: skip the remote row.
    if (local && isProtectedLocalCapture(local)) {
      mergedImages.push(local);
      continue;
    }

    const stableStudyId = local?.studyId
      ?? studyIdByRemote.get(mapped.studyId)
      ?? mapped.studyId;
    mergedImages.push(local
      ? { ...local, ...mapped, imageId: local.imageId, studyId: stableStudyId, remoteId: row.id }
      : { ...mapped, studyId: stableStudyId, remoteId: row.id });
  }

  const mergedImageIds = new Set(mergedImages.map(image => image.imageId));
  for (const local of protectedLocals) {
    if (!mergedImageIds.has(local.imageId)) mergedImages.push(local);
  }
  // Refresh mergedImageIds after adding protected locals.
  for (const img of mergedImages) mergedImageIds.add(img.imageId);

  // Prune local images that are no longer on Supabase.
  // Only keep images that:
  // 1. Match a server image (already in mergedImages via merge loop), OR
  // 2. Are protected local captures (already added), OR
  // 3. Have pending local mutations (in latestByImage)
  // Everything else (stale local images with no pending changes) is dropped.
  for (const localImage of existingImages) {
    if (mergedImageIds.has(localImage.imageId)) continue; // Already kept
    const hasPendingSync = latestByImage.has(localImage.imageId);
    const isProtected = isProtectedLocalCapture(localImage);
    if (hasPendingSync || isProtected) {
      mergedImages.push(localImage);
      mergedImageIds.add(localImage.imageId);
    }
    // Else: drop stale local image (no remote match, no pending sync, not protected)
  }

  const withPendingOverlay = mergedImages.map((image) => {
    const record = latestByImage.get(image.imageId);
    if (!record) return image;
    const patch = record.metadataPatch;
    return {
      ...image,
      annotations: record.annotations,
      iComments: patch?.iComments ?? image.iComments,
      tLocationRaw: patch?.tLocationRaw ?? image.tLocationRaw,
      teethUniversal: patch?.teethUniversal ?? image.teethUniversal,
      dentition: patch?.dentition ?? image.dentition,
    };
  });

  // A remotely deleted, already-synced image has no offline value left to
  // protect; drop only its refetchable bytes. The patients and pendingSync
  // tables are never part of this swap.
  const deletedBlobIds = withPendingOverlay
    .filter(image => image.isDeleted && !isProtectedLocalCapture(image))
    .map(image => image.imageId);

  const swap = async () => {
    await db.studies.clear();
    await db.images.clear();
    await db.studies.bulkPut(mergedStudies);
    await db.images.bulkPut(withPendingOverlay);
    for (const imageId of deletedBlobIds) {
      await db.jpegs.delete(imageId);
      await db.captureBlobs.delete(imageId);
    }
  };

  if (deletedBlobIds.length > 0) {
    await db.transaction('rw', db.studies, db.images, db.jpegs, db.captureBlobs, swap);
  } else {
    await db.transaction('rw', db.studies, db.images, swap);
  }
  return {
    studies: studyRows.length,
    images: imageRows.length,
  };
}

/**
 * Subscribe to Realtime changes on dental_studies and dental_images.
 * Merges remote INSERT/UPDATE/DELETE changes into the local Dexie mirror
 * while protecting un-synced local edits (pendingSync === true).
 * Returns a cleanup function that unsubscribes the channel.
 * Degrades gracefully when Realtime is not enabled on the tables.
 */
export function subscribeToRealtimeSync(
  client: SupabaseClient,
  db: ViewerDatabase,
  onChange: () => void,
): () => void {
  const channel = client.channel('ds-viewer-live-sync');

  channel
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'dental_studies' },
      async (payload) => {
        await handleStudyRealtimeChange(db, payload, onChange);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'dental_images' },
      async (payload) => {
        await handleImageRealtimeChange(db, payload, onChange);
      }
    )
    .subscribe();

  return () => {
    channel.unsubscribe();
  };
}

async function handleStudyRealtimeChange(
  db: ViewerDatabase,
  payload: any,
  onChange: () => void,
): Promise<void> {
  const record = payload.new ?? payload.old;
  if (!record) return;

  const studyId = record.id;
  if (!studyId || typeof studyId !== 'string') {
    console.warn('[realtime] Received study change without valid id:', record);
    return;
  }
  const existing = await db.studies.get(studyId);
  if (existing?.pendingSync) return; // Protect un-synced local edits

  const study: ClinicStudy = {
    studyId,
    clinicId: record.clinic_id ?? '',
    legacyPatientId: Number(record.legacy_patient_id),
    legacyStudyId: Number(record.legacy_study_id),
    patientNo: record.patient_no ?? '',
    patientName: record.patient_name ?? '',
    studyDate: record.actual_study_date ?? record.study_date ?? '',
    sAlignment: Number(record.s_alignment) || 0,
    sDescription: record.s_description ?? '',
    sComments: record.s_comments ?? '',
    isDeleted: record.is_deleted ?? false,
    deletedAt: record.deleted_at ?? undefined,
    remoteId: record.id,
    pendingSync: false,
    syncStatus: 'synced',
  };

  if (payload.event === 'DELETE') {
    await db.studies.update(studyId, {
      isDeleted: true,
      deletedAt: new Date().toISOString(),
      syncStatus: 'synced',
      pendingSync: false,
    });
  } else {
    await db.studies.put(study);
  }
  onChange();
}

async function handleImageRealtimeChange(
  db: ViewerDatabase,
  payload: any,
  onChange: () => void,
): Promise<void> {
  const record = payload.new ?? payload.old;
  if (!record) return;

  const imageId = record.id;
  if (!imageId || typeof imageId !== 'string') {
    console.warn('[realtime] Received image change without valid id:', record);
    return;
  }
  const existing = await db.images.get(imageId);
  if (existing?.pendingSync) return; // Protect un-synced local edits

  const image: ClinicImage = {
    imageId,
    studyId: record.study_id,
    clinicId: record.clinic_id ?? '',
    legacyImageId: Number(record.legacy_image_id),
    iArrayPos: record.i_array_pos ?? null,
    tLocationRaw: record.t_location_raw ?? '',
    teethUniversal: Array.isArray(record.teeth_universal)
      ? record.teeth_universal.filter(Number.isFinite)
      : [],
    dentition: record.dentition === 'legacy-deciduous' ? 'legacy-deciduous' : 'permanent',
    iComments: record.i_comments ?? '',
    acquireMode: record.acquire_mode ?? null,
    isDeleted: record.is_deleted ?? false,
    deletedAt: record.deleted_at ?? undefined,
    annotations: record.annotations_json
      ? record.annotations_json
      : {
          calibration: null,
          rulerLines: [],
          drawings: [],
          diagnosisMarkers: [],
          texts: [],
          mmPerPixel: null,
          presets: [],
        },
    storagePath: record.image_path ?? '',
    publicUrl: record.public_url ?? null,
    remoteId: record.id,
    pendingSync: false,
    syncStatus: 'synced',
  };

  if (payload.event === 'DELETE') {
    await db.images.update(imageId, {
      isDeleted: true,
      deletedAt: new Date().toISOString(),
      syncStatus: 'synced',
      pendingSync: false,
    });
  } else {
    await db.images.put(image);
  }
  onChange();
}
