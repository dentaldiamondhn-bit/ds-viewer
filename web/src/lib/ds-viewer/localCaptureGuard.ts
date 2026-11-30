/** Shared predicate for rows that must survive sync, seeding and cache pruning. */

import type { ClinicImage } from './types.ts';

/** True until a local capture has been uploaded and marked synced. */
export function isProtectedLocalCapture(image: ClinicImage): boolean {
  return (
    image.localCapture === true &&
    !image.isDeleted &&
    (image.pendingSync === true ||
      image.syncStatus === undefined ||
      image.syncStatus === 'pending' ||
      image.syncStatus === 'in-flight' ||
      image.syncStatus === 'failed')
  );
}
