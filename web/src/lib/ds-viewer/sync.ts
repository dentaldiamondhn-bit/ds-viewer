import type { SupabaseClient } from '@supabase/supabase-js';
import { normaliseAnnotations } from './annotations.ts';
import type { ViewerDatabase } from './db.ts';
import type { ClinicImage, ClinicStudy } from './types.ts';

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

/**
 * Mirror clinic-scoped metadata into Dexie. This selects columns only: no
 * Storage call and no JPEG bytes are ever fetched here.
 */
export async function pullMetadata(
  client: SupabaseClient,
  clinicId: string,
  db: ViewerDatabase,
): Promise<{ studies: number; images: number }> {
  const studyQuery = client.from('dental_studies').select(STUDY_COLUMNS).eq('clinic_id', clinicId);
  const imageQuery = client.from('dental_images').select(IMAGE_COLUMNS).eq('clinic_id', clinicId);
  const [studyResult, imageResult] = await Promise.all([studyQuery, imageQuery]);
  if (studyResult.error) throw new Error(`Study metadata sync failed: ${studyResult.error.message}`);
  if (imageResult.error) throw new Error(`Image metadata sync failed: ${imageResult.error.message}`);

  const studies = ((studyResult.data ?? []) as unknown as StudyRow[])
    .map(mapStudy)
    .filter((study): study is ClinicStudy => study !== null);
  const images = ((imageResult.data ?? []) as unknown as ImageRow[])
    .map(mapImage)
    .filter((image): image is ClinicImage => image !== null);

  await Promise.all([db.studies.bulkPut(studies), db.images.bulkPut(images)]);
  return { studies: studies.length, images: images.length };
}
