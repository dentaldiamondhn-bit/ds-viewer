/**
 * Local-first capture persistence. Supabase upload is deliberately out of
 * scope: captured rows are tagged so metadata sync and fixture seeding keep
 * them until an upload path exists.
 */

import { HEIGHT, WIDTH } from '../../../../packages/handy-sensor/src/index.ts';
import { getSensorFrame, type CaptureOutboxRecord, type ViewerDatabase } from './db.ts';
import { emptyAnnotations } from './annotations.ts';
import { isProtectedLocalCapture } from './localCaptureGuard.ts';
import { retoneMapFrame, type ClinicalCaptureResult, type PreviewSliders } from './sensorAdapter.ts';
import type { ClinicImage, ClinicStudy } from './types.ts';

export { getSensorFrame, isProtectedLocalCapture };

export interface CapturedImageInput {
  study: ClinicStudy;
  existingImages: readonly ClinicImage[];
  result: ClinicalCaptureResult;
  sliders: PreviewSliders;
  invert?: boolean;
  /** Explicit layout slot; without it the legacy maximum slot is continued. */
  targetSlot?: number;
}

export interface CaptureSaveDeps {
  encodeJpeg?: (luma: Uint8Array, width: number, height: number) => Blob | Promise<Blob>;
  now?: () => number;
  triggerDrain?: () => void;
}

function nextValue(values: readonly number[], fallback: number): number {
  return values.reduce((max, value) => (Number.isFinite(value) ? Math.max(max, value) : max), fallback);
}

/**
 * Continue the legacy numbering inside one study. Soft-deleted rows still own
 * their ID and layout slot, so they are included in both maxima.
 */
export function buildCapturedImage(input: CapturedImageInput): ClinicImage {
  const { study, existingImages } = input;
  const studyImages = existingImages.filter(image => image.studyId === study.studyId);
  const legacyImageId =
    nextValue(studyImages.map(image => image.legacyImageId), 0) + 1;
  const iArrayPos =
    input.targetSlot ??
    (nextValue(
      studyImages.map(image => image.iArrayPos ?? -1),
      -1,
    ) + 1);
  const fileName = `${study.legacyPatientId}-${study.legacyStudyId}-${legacyImageId}.jpg`;

  return {
    imageId: `legacy-${study.legacyPatientId}-${study.legacyStudyId}-${legacyImageId}`,
    studyId: study.studyId,
    clinicId: study.clinicId,
    legacyImageId,
    iArrayPos,
    tLocationRaw: '',
    teethUniversal: [],
    dentition: 'permanent',
    iComments: '',
    acquireMode: null,
    isDeleted: false,
    annotations: emptyAnnotations(),
    // Route-local form of Images/<patient>/<study>/<patient>-<study>-<image>.jpg.
    storagePath: `${study.legacyPatientId}/${study.legacyStudyId}/${fileName}`,
    publicUrl: null,
    localCapture: true,
    pendingSync: true,
    syncStatus: 'pending',
  };
}

/** Browser canvas encoder; injectable so node:test never needs a DOM. */
async function encodeJpegToBlob(
  luma: Uint8Array,
  width: number,
  height: number,
): Promise<Blob> {
  if (typeof document === 'undefined') {
    throw new Error('JPEG encoding requires a browser canvas');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas context unavailable');

  const imageData = context.createImageData(width, height);
  for (let index = 0; index < luma.length; index += 1) {
    const offset = index * 4;
    imageData.data[offset] = luma[index]!;
    imageData.data[offset + 1] = luma[index]!;
    imageData.data[offset + 2] = luma[index]!;
    imageData.data[offset + 3] = 255;
  }
  context.putImageData(imageData, 0, 0);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      blob => (blob ? resolve(blob) : reject(new Error('JPEG encoding failed'))),
      'image/jpeg',
      0.9,
    );
  });
}

export async function saveCapturedRadiograph(
  db: ViewerDatabase,
  input: CapturedImageInput,
  deps: CaptureSaveDeps = {},
): Promise<ClinicImage> {
  const image = buildCapturedImage(input);
  const toned = retoneMapFrame(input.result.decoded, input.sliders).tonemapped;
  const luma = input.invert ? Uint8Array.from(toned, value => 255 - value) : toned;
  const blob = await (deps.encodeJpeg ?? encodeJpegToBlob)(luma, WIDTH, HEIGHT);
  const now = (deps.now ?? Date.now)();
  const job: CaptureOutboxRecord = {
    id: `capture:${image.imageId}`,
    kind: 'capture',
    imageId: image.imageId,
    study: input.study,
    status: 'queued',
    attempts: 0,
    nextAttemptAt: now,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  await db.transaction(
    'rw',
    db.images,
    db.captureBlobs,
    db.sensorFrames,
    db.syncOutbox,
    async () => {
      await db.images.put(image);
      await db.captureBlobs.put({ imageId: image.imageId, blob, updatedAt: now });
      await db.sensorFrames.put({
        imageId: image.imageId,
        width: WIDTH,
        height: HEIGHT,
        corrected: input.result.decoded.corrected,
        autoWindow: input.result.decoded.window,
        gamma: input.sliders.gamma,
        updatedAt: now,
      });
      await db.syncOutbox.put(job);
    },
  );

  const trigger = deps.triggerDrain ?? (() => {
    void import('./captureSync.ts').then(({ requestCaptureOutboxDrain }) => {
      void requestCaptureOutboxDrain();
    });
  });
  trigger();
  return image;
}
