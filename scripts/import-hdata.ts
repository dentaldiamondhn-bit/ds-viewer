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

/**
 * Map one legacy image onto the locked dental_images columns. `clinic_id` is
 * tenant scope supplied by importHData; annotations are passed through as-is.
 */
export function buildImageUpsert(
  image: ResolvedImage,
  existingAnnotations: unknown,
): Record<string, unknown> {
  const toothSelection = decodeTLocation(image.TLocation ?? '');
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
  };
}

function buildStudyUpsert(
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
    s_alignment: study.SAlignment === null ? null : String(study.SAlignment),
    s_description: study.SDescription,
    s_comments: extra?.sComments ?? null,
    is_deleted: isStudyDeleted(study, extras),
  };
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
  upsertStudy(row: Record<string, unknown>): Promise<void>;
  selectImageAnnotations(legacyImageId: number): Promise<unknown>;
  uploadImage(image: ResolvedImage): Promise<void>;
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
          headers: { ...authHeaders, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify(row),
        },
      );
      await requireOk(response, 'study upsert');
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

    async uploadImage(image) {
      if (image.absolutePath === null) {
        throw new Error(`Image ${image.ImageID} has no local file path`);
      }
      const objectPath = [options.clinicId, image.PatientID, image.StudyID, image.fileName]
        .map((part) => encodeURIComponent(String(part)))
        .join('/');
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
    for (const study of studies) {
      await client.upsertStudy(buildStudyUpsert(study, options.clinicId, extras));
    }
    for (const image of images) {
      if (!image.fileExists) continue;
      await client.uploadImage(image);
      // Read first: annotations made in the new app are never overwritten.
      const annotations = await client.selectImageAnnotations(image.ImageID);
      await client.upsertImage({
        ...buildImageUpsert(image, annotations),
        clinic_id: options.clinicId,
      });
    }
    return result;
  } finally {
    db.close();
  }
}
