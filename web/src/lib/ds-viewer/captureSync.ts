/** Background capture outbox. Only `dental_studies`, `dental_images` and `diamond_xrays` are writable. */

import type { SupabaseClient } from '@supabase/supabase-js';
import { openViewerDb, type ViewerDatabase } from './db.ts';
import { createDentalClient, STORAGE_BUCKET } from './supabase.ts';
import type { ClinicImage, ClinicStudy, MetadataPatch } from './types.ts';

export interface DrainResult {
  pushed: number;
  failed: number;
  deferred: number;
}

export interface DrainDeps {
  now?: () => number;
}

/** Deterministic Storage key, identical for historical and live captures. */
export function buildCaptureObjectPath(study: ClinicStudy, image: ClinicImage): string {
  const patient = study.legacyPatientId;
  const legacyStudy = study.legacyStudyId;
  return `${patient}/${legacyStudy}/${patient}-${legacyStudy}-${image.legacyImageId}.jpg`;
}

export function nextAttemptDelayMs(attempt: number): number {
  return Math.min(60_000 * 2 ** Math.min(Math.max(attempt - 1, 0), 5), 3_600_000);
}

function isNetworkError(cause: unknown): boolean {
  if (!(cause instanceof Error)) return false;
  return /failed to fetch|network|offline|abort|load failed/i.test(cause.message);
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export async function drainCaptureOutbox(
  client: SupabaseClient,
  db: ViewerDatabase,
  deps: DrainDeps = {},
): Promise<DrainResult> {
  const now = deps.now ?? Date.now;
  const result: DrainResult = { pushed: 0, failed: 0, deferred: 0 };
  const jobs = await db.syncOutbox.toArray();
  const eligible = jobs
    .filter(job => job.nextAttemptAt <= now())
    .sort((a, b) => a.nextAttemptAt - b.nextAttemptAt || a.createdAt - b.createdAt);

  for (const queued of eligible) {
    const job = (await db.syncOutbox.get(queued.id)) ?? queued;
    await db.syncOutbox.update(job.id, { status: 'in-flight', updatedAt: now() });

    try {
      // Study-kind jobs don't reference an image; skip image lookup.
      let image: ClinicImage | undefined;
      if (
        job.kind !== 'study-create' &&
        job.kind !== 'study-update' &&
        job.kind !== 'study-delete'
      ) {
        image = await db.images.get(job.imageId!);
        if (!image) throw new Error('capture image is missing locally');
      }

      if (job.kind === 'soft-delete') {
        const imageRef = image!;
        const { error: deleteError } = await client
          .from('dental_images')
          .update({ is_deleted: true })
          .eq(
            imageRef.remoteId ? 'id' : 'legacy_image_id',
            imageRef.remoteId ?? String(image!.legacyImageId),
          );
        if (deleteError) throw deleteError;
        await db.transaction('rw', db.images, db.syncOutbox, async () => {
          await db.images.update(image!.imageId, {
            isDeleted: true,
            syncStatus: 'synced' as const,
            pendingSync: false,
          });
          await db.syncOutbox.delete(job.id);
        });
        result.pushed += 1;
        continue;
      }

      if (job.kind === 'study-create' || job.kind === 'study-update') {
        const study = job.study;
        if (!study) throw new Error('study is missing locally');
        const { data, error } = await client
          .from('dental_studies')
          .upsert(
            {
              legacy_patient_id: String(study.legacyPatientId),
              legacy_study_id: String(study.legacyStudyId),
              paciente_id: study.patientNo || String(study.legacyPatientId),
              patient_no: study.patientNo,
              patient_name: study.patientName,
              study_number: `legacy-${study.legacyStudyId}`,
              directory_name: String(study.legacyPatientId),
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
        if (!data || typeof (data as { id?: unknown }).id !== 'string') {
          throw new Error('study upsert did not return an id');
        }
        const remoteId = (data as { id: string }).id;
        await db.transaction('rw', db.studies, db.syncOutbox, async () => {
          await db.studies.update(study.studyId, {
            remoteId,
            syncStatus: 'synced' as const,
            pendingSync: false,
          });
          await db.syncOutbox.delete(job.id);
        });
        result.pushed += 1;
        continue;
      }

      if (job.kind === 'study-delete') {
        const study = job.study;
        if (!study) throw new Error('study is missing locally');
        const { error: deleteError } = await client
          .from('dental_studies')
          .update({ is_deleted: true })
          .eq(
            study.remoteId ? 'id' : 'legacy_study_id',
            study.remoteId ?? String(study.legacyStudyId),
          );
        if (deleteError) throw deleteError;
        await db.transaction('rw', db.studies, db.syncOutbox, async () => {
          await db.studies.update(study.studyId, {
            isDeleted: true,
            syncStatus: 'synced' as const,
            pendingSync: false,
          });
          await db.syncOutbox.delete(job.id);
        });
        result.pushed += 1;
        continue;
      }

      // Capture jobs need image and study
      const study = job.study ?? (await db.studies.get(image!.studyId));
      if (!study) throw new Error('capture study is missing locally');
      const blob = await db.captureBlobs.get(image!.imageId);
      if (!blob) throw new Error('capture blob is missing locally');

      let studyRemoteId = study.remoteId;
      if (!studyRemoteId) {
        const { data, error } = await client
          .from('dental_studies')
          .upsert(
            {
              legacy_patient_id: String(study.legacyPatientId),
              legacy_study_id: String(study.legacyStudyId),
              paciente_id: study.patientNo || String(study.legacyPatientId),
              patient_no: study.patientNo,
              patient_name: study.patientName,
              study_number: `legacy-${study.legacyStudyId}`,
              directory_name: String(study.legacyPatientId),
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
        if (!data || typeof (data as { id?: unknown }).id !== 'string') {
          throw new Error('study upsert did not return an id');
        }
        studyRemoteId = (data as { id: string }).id;
      }

      const objectPath = buildCaptureObjectPath(study, image!);
      const storage = client.storage.from(STORAGE_BUCKET);
      const { error: uploadError } = await storage.upload(objectPath, blob.blob, {
        upsert: true,
        contentType: blob.blob.type || 'image/jpeg',
      });
      if (uploadError) throw uploadError;
      const publicUrl = storage.getPublicUrl(objectPath).data.publicUrl;

      const patch = await latestPendingPatch(db, image!.imageId);
      const { data: imageData, error: imageError } = await client
        .from('dental_images')
        .upsert(
          {
            legacy_image_id: String(image!.legacyImageId),
            image_name: String(image!.legacyImageId),
            study_id: studyRemoteId,
            image_path: objectPath,
            public_url: publicUrl,
            file_size: blob.blob.size,
            mime_type: blob.blob.type || 'image/jpeg',
            i_array_pos: image!.iArrayPos,
            t_location_raw:
              patch?.metadataPatch?.tLocationRaw ?? image!.tLocationRaw,
            teeth_universal:
              patch?.metadataPatch?.teethUniversal ?? image!.teethUniversal,
            dentition: patch?.metadataPatch?.dentition ?? image!.dentition,
            i_comments: patch?.metadataPatch?.iComments ?? image!.iComments,
            acquire_mode: image!.acquireMode,
            annotations_json: patch?.annotations ?? image!.annotations,
            is_deleted: image!.isDeleted,
          },
          { onConflict: 'legacy_image_id' },
        )
        .select('id')
        .single();
      if (imageError) throw imageError;
      if (!imageData || typeof (imageData as { id?: unknown }).id !== 'string') {
        throw new Error('image upsert did not return an id');
      }

      await db.transaction(
        'rw',
        db.images,
        db.studies,
        db.jpegs,
        db.captureBlobs,
        db.syncOutbox,
        async () => {
          await db.images.update(image!.imageId, {
            remoteId: (imageData as { id: string }).id,
            publicUrl,
            storagePath: objectPath,
            syncStatus: 'synced',
            pendingSync: false,
          });
          await db.studies.update(study.studyId, { remoteId: studyRemoteId });
          await db.jpegs.put({
            imageId: image!.imageId,
            bytes: blob.blob.size,
            lastUsed: now(),
            blob: blob.blob,
          });
          await db.captureBlobs.delete(image!.imageId);
          await db.syncOutbox.delete(job.id);
        },
      );
      result.pushed += 1;
    } catch (cause) {
      const attempts = job.attempts + 1;
      await db.transaction('rw', db.images, db.syncOutbox, async () => {
        if (job.imageId) {
          await db.images.update(job.imageId!, {
            syncStatus: 'failed',
            pendingSync: true,
          });
        }
        await db.syncOutbox.update(job.id, {
          status: 'failed',
          attempts,
          nextAttemptAt: now() + nextAttemptDelayMs(attempts),
          lastError: errorMessage(cause),
          updatedAt: now(),
        });
      });
      if (isNetworkError(cause)) result.deferred += 1;
      else result.failed += 1;
      console.error('[captureSync] job failed', {
        jobId: job.id,
        kind: job.kind,
        study: job.study ? { legacyPatientId: job.study.legacyPatientId, legacyStudyId: job.study.legacyStudyId, studyId: job.study.studyId, remoteId: job.study.remoteId } : null,
        imageId: job.imageId,
        attempts,
        error: errorMessage(cause),
        pgCode: (cause as { code?: string }).code,
        pgDetails: (cause as { details?: string }).details,
        pgHint: (cause as { hint?: string }).hint,
      });
    }
  }

  return result;
}

async function latestPendingPatch(
  db: ViewerDatabase,
  imageId: string,
): Promise<{ annotations: ClinicImage['annotations']; metadataPatch?: MetadataPatch } | null> {
  const table = db.pendingSync as unknown as {
    toArray?: () => Promise<Array<{
      imageId: string;
      updatedAt: number;
      annotations: ClinicImage['annotations'];
      metadataPatch?: MetadataPatch;
    }>>;
  };
  const records = table.toArray ? await table.toArray() : [];
  const matching = records.filter(record => record.imageId === imageId);
  if (matching.length === 0) return null;
  matching.sort((a, b) => b.updatedAt - a.updatedAt);
  return { annotations: matching[0]!.annotations, metadataPatch: matching[0]!.metadataPatch };
}

let inFlight: Promise<DrainResult> | null = null;

export interface RequestDrainDeps {
  client?: SupabaseClient | null;
  db?: ViewerDatabase;
  now?: () => number;
}

/** Single-flight entry point. Returns null when Supabase is not configured. */
export function requestCaptureOutboxDrain(deps: RequestDrainDeps = {}): Promise<DrainResult | null> {
  if (inFlight) return inFlight;
  const client = 'client' in deps ? deps.client : createDentalClient();
  if (!client) return Promise.resolve(null);
  const db = deps.db ?? openViewerDb();
  const run = drainCaptureOutbox(client, db, { now: deps.now }).finally(() => {
    inFlight = null;
  });
  inFlight = run;
  return run;
}

export interface CaptureTriggerDeps {
  target?: EventTarget;
  drain?: () => unknown;
  isVisible?: () => boolean;
}

/** Install `online` and visible `visibilitychange` drains; returns cleanup. */
export function installCaptureSyncTriggers(deps: CaptureTriggerDeps = {}): () => void {
  const target = deps.target ?? (typeof window === 'undefined' ? undefined : window);
  if (!target) return () => {};
  const drain = deps.drain ?? (() => requestCaptureOutboxDrain());
  const isVisible = deps.isVisible ?? (() => typeof document === 'undefined' || document.visibilityState === 'visible');

  const onOnline = () => {
    try {
      const outcome = drain();
      if (outcome && typeof (outcome as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(outcome).catch(() => {});
      }
    } catch {
      // Best effort only; a failed trigger must never break the cockpit.
    }
  };
  const onVisibility = () => {
    if (isVisible()) onOnline();
  };
  target.addEventListener('online', onOnline);
  target.addEventListener('visibilitychange', onVisibility);
  return () => {
    target.removeEventListener('online', onOnline);
    target.removeEventListener('visibilitychange', onVisibility);
  };
}

export async function captureQueueCounts(
  db: ViewerDatabase,
): Promise<{ pending: number; failed: number }> {
  const jobs = await db.syncOutbox.toArray();
  return {
    pending: jobs.filter(job => job.status === 'queued' || job.status === 'in-flight').length,
    failed: jobs.filter(job => job.status === 'failed').length,
  };
}
