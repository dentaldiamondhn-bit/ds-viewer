/** Screen quadrants for the cockpit odontogram, in bitstring slot order. */

import { PERMANENT_SLOTS } from '../../lib/ds-viewer/tlocation.ts';

export const ODONTOGRAM_QUADRANTS = [
  { id: 'ur', label: 'Upper right', teeth: PERMANENT_SLOTS.slice(1, 9) },
  { id: 'ul', label: 'Upper left', teeth: PERMANENT_SLOTS.slice(9, 17) },
  { id: 'lr', label: 'Lower right', teeth: PERMANENT_SLOTS.slice(17, 25) },
  { id: 'll', label: 'Lower left', teeth: PERMANENT_SLOTS.slice(25, 33) },
] as const;
