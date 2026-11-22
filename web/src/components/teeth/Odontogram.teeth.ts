import { formatTooth, type ToothNotation } from '../../lib/ds-viewer/notation.ts';
import { decodeTLocation } from '../../lib/ds-viewer/tlocation.ts';

export interface DisplayTooth {
  /** Universal tooth number 1-32 (internal storage always uses Universal). */
  tooth: number;
  /** Clinician-facing label in the requested notation. */
  label: string;
}

/**
 * Pure projection of a legacy TLocation string into displayable teeth.
 *
 * Legacy deciduous (21-character) strings carry no recoverable bit mapping,
 * so they yield no teeth and no guessed labels; the caller shows the raw
 * string verbatim instead. Notation affects labels only, never the raw value.
 */
export function displayTeeth(
  raw: string,
  notation: ToothNotation = 'universal',
): DisplayTooth[] {
  const selection = decodeTLocation(raw);
  if (selection.dentition === 'legacy-deciduous') return [];
  return selection.teeth.map(tooth => ({ tooth, label: formatTooth(tooth, notation) }));
}
