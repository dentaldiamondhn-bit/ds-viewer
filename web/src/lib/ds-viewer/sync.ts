import type { SupabaseClient } from '@supabase/supabase-js';
import { normaliseAnnotations } from './annotations.ts';
import type { PendingSyncRecord, ViewerDatabase } from './db.ts';
import { isProtectedLocalCapture } from './localCapture.ts';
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
    if (error) throw new Error(`${table} metadata sync failed: ${error.message}`);
    const pageRows = (data ?? []) as unknown as T[];
    rows.push(...pageRows);
    if (pageRows.length < PAGE_SIZE) return rows;
  }
}

/**
 * Mirror all RLS-visible metadata into Dexie. This selects columns only: no
 * Storage call and no JPEG bytes are ever fetched here. The metadata tables are
 * replaced atomically so a re-sync never leaves stale rows in the offline index.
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

  // Pending annotations are the offline source of truth. Merge the newest
  // snapshot per image back into the pulled rows so a sync cannot resurrect an
  // older server copy; the queue itself stays intact for the later flush.
  const pending = await db.pendingSync.toArray();
  const latestByImage = new Map<string, PendingSyncRecord>();
  for (const record of pending) {
    const current = latestByImage.get(record.imageId);
    if (!current || record.updatedAt >= current.updatedAt) {
      latestByImage.set(record.imageId, record);
    }
  }

  const studies = studyRows.map(mapStudy).filter((study): study is ClinicStudy => study !== null);
  const serverImages = imageRows
    .map(mapImage)
    .filter((image): image is ClinicImage => image !== null)
    .map((image) => {
      const record = latestByImage.get(image.imageId);
      return record ? { ...image, annotations: record.annotations } : image;
    });

  // Local captures have no server row yet; keep the Dexie copy verbatim until
  // the future upload path replaces `pendingSync` with a real record.
  const localCaptures = existingImages.filter(isProtectedLocalCapture);
  const protectedIds = new Set(localCaptures.map(image => image.imageId));
  const images = [
    ...serverImages.filter(image => !protectedIds.has(image.imageId)),
    ...localCaptures,
  ];

  // A capture's study may not exist on the server yet; keep its local parent so
  // the image remains reachable in the patient/study tree after the swap.
  const localStudyIds = new Set(localCaptures.map(image => image.studyId));
  const serverStudyIds = new Set(studies.map(study => study.studyId));
  const retainedStudies = existingStudies.filter(
    study => localStudyIds.has(study.studyId) && !serverStudyIds.has(study.studyId),
  );
  const mergedStudies = [...studies, ...retainedStudies];

  await db.transaction('rw', db.studies, db.images, async () => {
    await db.studies.clear();
    await db.images.clear();
    await db.studies.bulkPut(mergedStudies);
    await db.images.bulkPut(images);
  });
  return { studies: mergedStudies.length, images: images.length };
}
