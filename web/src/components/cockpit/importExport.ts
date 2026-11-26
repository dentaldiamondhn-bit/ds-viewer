import type { ClinicImage } from '../../lib/ds-viewer/types.ts';

/** Safe browser filename derived from the stored legacy path. */
export function exportFileName(image: ClinicImage): string {
  const basename = image.storagePath.split(/[\\/]/).pop()?.trim();
  return basename && /\.[^./\\]+$/.test(basename)
    ? basename
    : `radiograph-${image.imageId}.jpg`;
}

/** Export needs a selected row with a JPEG URL. Import stays available with a study. */
export function canExport(image: ClinicImage | null): boolean {
  return image !== null && image.publicUrl !== null && image.publicUrl.trim() !== '';
}

/** Trigger a direct JPEG download; returns false when no browser API is available. */
export function downloadRadiograph(image: ClinicImage): boolean {
  if (!canExport(image) || typeof document === 'undefined') return false;

  const link = document.createElement('a');
  link.href = image.publicUrl!;
  link.download = exportFileName(image);
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  return true;
}
