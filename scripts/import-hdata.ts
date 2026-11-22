/**
 * Publish the read-only HData.db fixture snapshot into Supabase.
 *
 * Node builtins only: PostgREST and Storage are reached with global fetch.
 * Every credential comes from ImportOptions; nothing is read from the environment.
 */

import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import {
  listImages,
  listStudies,
  openHData,
  type ResolvedImage,
  type StudyRow,
} from '../web/src/lib/ds-viewer/hdata.ts';
import { decodeTLocation } from '../web/src/lib/ds-viewer/tlocation.ts';

export interface ImportOptions {
  dbPath: string;
  fixtureRoot: string;
  supabaseUrl: string;
  serviceRoleKey: string;
  clinicId: string;
  dryRun?: boolean;
}

export interface ImportResult {
  studiesUpserted: number;
  imagesUpserted: number;
  softDeleted: number;
  skippedMissingFiles: number;
}

const STORAGE_BUCKET = 'diamond_xrays';

/** Values the importer already holds but the pure image mapper cannot derive. */
export interface ImageDisplayContext {
  /** dental_studies.id resolved from (legacy_patient_id, legacy_study_id). */
  studyId: string | null;
  /** Tenant scope, also the first Storage path segment. */
  clinicId: string;
  /** Supabase project URL used to build the public object URL. */
  supabaseUrl: string;
}

const NO_DISPLAY_CONTEXT: ImageDisplayContext = { studyId: null, clinicId: '', supabaseUrl: '' };

/** Legacy fields that listStudies does not select. */
interface StudyExtras {
  patientNo: string | null;
  sComments: string | null;
  pDeleted: number | null;
}

interface StudyExtrasRow {
  StudyID: number;
  PatientNo: string | null;
  SComments: string | null;
  PDeleted: number | null;
}

function loadStudyExtras(db: DatabaseSync): Map<number, StudyExtras> {
  const rows = db.prepare(
    'SELECT s.StudyID AS StudyID, s.SComments AS SComments, ' +
    'p.PatientNo AS PatientNo, p.PDeleted AS PDeleted ' +
    'FROM Study s JOIN Patient p ON p.PatientID = s.PatientID',
  ).all() as StudyExtrasRow[];
  return new Map(rows.map((row) => [row.StudyID, {
    patientNo: row.PatientNo,
    sComments: row.SComments,
    pDeleted: row.PDeleted,
  }]));
}

function isStudyDeleted(study: StudyRow, extras: Map<number, StudyExtras>): boolean {
  return (study.SDeleted ?? 0) === 1 || (extras.get(study.StudyID)?.pDeleted ?? 0) === 1;
}

/** One Storage object key, shared by the upload and the dental_images row. */
export function buildImageObjectPath(clinicId: string, image: ResolvedImage): string {
  return [clinicId, image.PatientID, image.StudyID, image.fileName]
    .map(part => encodeURIComponent(String(part)))
    .join('/');
}

function buildPublicUrl(supabaseUrl: string, objectPath: string): string | null {
  if (supabaseUrl === '') return null;
  return `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/${STORAGE_BUCKET}/${objectPath}`;
}

/**
 * Map one legacy image onto the locked dental_images columns plus the display
 * columns sync.ts selects. `clinic_id` is tenant scope supplied by importHData;
 * annotations are passed through as-is. Without display context (pure mapping
 * tests) the viewer-only columns stay empty/null.
 */
export function buildImageUpsert(
  image: ResolvedImage,
  existingAnnotations: unknown,
  display: ImageDisplayContext = NO_DISPLAY_CONTEXT,
): Record<string, unknown> {
  const toothSelection = decodeTLocation(image.TLocation ?? '');
  const objectPath = buildImageObjectPath(display.clinicId, image);
  return {
    legacy_image_id: image.ImageID,
    i_array_pos: image.IArrayPos,
    t_location_raw: toothSelection.raw,
    teeth_universal: toothSelection.teeth,
    dentition: toothSelection.dentition,
    i_comments: image.IComments,
    acquire_mode: image.AcquireMode,
    is_deleted: image.deleted,
    annotations_json: existingAnnotations,
    study_id: display.studyId,
    image_path: objectPath,
    public_url: buildPublicUrl(display.supabaseUrl, objectPath),
  };
}

/** Map one legacy study, including both date columns sync.ts reads. */
export function buildStudyUpsert(
  study: StudyRow,
  clinicId: string,
  extras: Map<number, StudyExtras>,
): Record<string, unknown> {
  const extra = extras.get(study.StudyID);
  const patientName = [study.FirstName, study.LastName].filter(Boolean).join(' ');
  return {
    clinic_id: clinicId,
    legacy_patient_id: study.PatientID,
    legacy_study_id: study.StudyID,
    patient_no: extra?.patientNo ?? null,
    patient_name: patientName === '' ? null : patientName,
    study_date: study.StudyDate,
    actual_study_date: study.StudyDate,
    s_alignment: study.SAlignment === null ? null : String(study.SAlignment),
    s_description: study.SDescription,
    s_comments: extra?.sComments ?? null,
    is_deleted: isStudyDeleted(study, extras),
  };
}

function studyKey(patientId: number, studyId: number): string {
  return `${patientId}:${studyId}`;
}

/** Counts describe the rows a run publishes; dry-run and live runs share this. */
function countRows(
  studies: StudyRow[],
  images: ResolvedImage[],
  extras: Map<number, StudyExtras>,
): ImportResult {
  const published = images.filter((image) => image.fileExists);
  return {
    studiesUpserted: studies.length,
    imagesUpserted: published.length,
    softDeleted: studies.filter((study) => isStudyDeleted(study, extras)).length +
      published.filter((image) => image.deleted).length,
    skippedMissingFiles: images.length - published.length,
  };
}

interface SupabaseClient {
  /** Returns the target dental_studies.id from the upsert representation. */
  upsertStudy(row: Record<string, unknown>): Promise<string>;
  selectImageAnnotations(legacyImageId: number): Promise<unknown>;
  uploadImage(image: ResolvedImage, objectPath: string): Promise<void>;
  upsertImage(row: Record<string, unknown>): Promise<void>;
}

async function requireOk(response: Response, action: string): Promise<void> {
  if (!response.ok) {
    throw new Error(`${action} failed (${response.status}): ${await response.text()}`);
  }
}

function createSupabaseClient(options: ImportOptions): SupabaseClient {
  const baseUrl = options.supabaseUrl.replace(/\/$/, '');
  const restUrl = `${baseUrl}/rest/v1`;
  const storageUrl = `${baseUrl}/storage/v1/object/diamond_xrays`;
  const authHeaders = {
    apikey: options.serviceRoleKey,
    Authorization: `Bearer ${options.serviceRoleKey}`,
  };

  return {
    async upsertStudy(row) {
      const response = await fetch(
        `${restUrl}/dental_studies?on_conflict=legacy_patient_id,legacy_study_id`,
        {
          method: 'POST',
          headers: {
            ...authHeaders,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=representation',
          },
          body: JSON.stringify(row),
        },
      );
      await requireOk(response, 'study upsert');
      const rows = (await response.json()) as Array<{ id?: unknown }>;
      const id = rows[0]?.id;
      if (typeof id !== 'string') {
        throw new Error(`study upsert returned no id for legacy study ${String(row.legacy_study_id)}`);
      }
      return id;
    },

    async selectImageAnnotations(legacyImageId) {
      const query = new URLSearchParams({
        select: 'annotations_json',
        legacy_image_id: `eq.${legacyImageId}`,
        clinic_id: `eq.${options.clinicId}`,
        limit: '1',
      });
      const response = await fetch(`${restUrl}/dental_images?${query}`, { headers: authHeaders });
      await requireOk(response, 'annotations select');
      const rows = (await response.json()) as Array<{ annotations_json?: unknown }>;
      return rows[0]?.annotations_json ?? {};
    },

    async uploadImage(image, objectPath) {
      if (image.absolutePath === null) {
        throw new Error(`Image ${image.ImageID} has no local file path`);
      }
      const response = await fetch(`${storageUrl}/${objectPath}`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' },
        body: readFileSync(image.absolutePath),
      });
      await requireOk(response, `upload of image ${image.ImageID}`);
    },

    async upsertImage(row) {
      const response = await fetch(`${restUrl}/dental_images?on_conflict=legacy_image_id`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(row),
      });
      await requireOk(response, 'image upsert');
    },
  };
}

export async function importHData(options: ImportOptions): Promise<ImportResult> {
  const db = openHData(options.dbPath);
  try {
    const extras = loadStudyExtras(db);
    // Include soft-deleted rows so their legacy flags propagate as is_deleted.
    const studies = listStudies(db, { includeDeleted: true });
    const images = listImages(db, {
      includeDeleted: true,
      fixturesRoot: options.fixtureRoot,
    });
    const result = countRows(studies, images, extras);
    if (options.dryRun) return result;

    const client = createSupabaseClient(options);
    // The viewer drops image rows without a string study_id, so resolve every
    // target primary key while the upsert representation is still available.
    const studyIds = new Map<string, string>();
    for (const study of studies) {
      const row = buildStudyUpsert(study, options.clinicId, extras);
      studyIds.set(
        studyKey(study.PatientID, study.StudyID),
        await client.upsertStudy(row),
      );
    }
    for (const image of images) {
      if (!image.fileExists) continue;
      const studyId = studyIds.get(studyKey(image.PatientID, image.StudyID));
      if (!studyId) {
        throw new Error(
          `No dental_studies row for image ${image.ImageID} (${image.PatientID}/${image.StudyID})`,
        );
      }
      const objectPath = buildImageObjectPath(options.clinicId, image);
      await client.uploadImage(image, objectPath);
      // Read first: annotations made in the new app are never overwritten.
      const annotations = await client.selectImageAnnotations(image.ImageID);
      await client.upsertImage({
        ...buildImageUpsert(image, annotations, {
          studyId,
          clinicId: options.clinicId,
          supabaseUrl: options.supabaseUrl,
        }),
        clinic_id: options.clinicId,
      });
    }
    return result;
  } finally {
    db.close();
  }
}
