/** Shared predicate for rows that must survive sync, seeding and cache pruning. */

import type { ClinicImage } from './types.ts';

/** True only for a capture that is still awaiting its first server upload. */
export function isProtectedLocalCapture(image: ClinicImage): boolean {
  return image.localCapture === true && image.pendingSync === true && !image.isDeleted;
}
