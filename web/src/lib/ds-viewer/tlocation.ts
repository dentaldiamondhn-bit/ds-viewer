/**
 * Strict codec for the legacy `TLocation` tooth-selection bitstring.
 *
 * Permanent format (33 chars): char 1 is a leading flag, chars 2-33 are
 * Universal teeth in screen-quadrant order:
 *   2-9   -> UR 1-8
 *   10-17 -> UL 9-16
 *   18-25 -> LR 32-25
 *   26-33 -> LL 24-17
 *
 * Deciduous format (21 chars): the bit positions are NOT recoverable from the
 * available data (one sample exists). We store the string verbatim and never
 * guess a tooth mapping.
 */

export const PERMANENT_LENGTH = 33;
export const LEGACY_DECIDUOUS_LENGTH = 21;

export type Dentition = 'permanent' | 'legacy-deciduous';

export interface ToothSelection {
  /** Universal tooth numbers 1-32, sorted ascending. Empty for legacy deciduous. */
  teeth: number[];
  dentition: Dentition;
  /** Original TLocation string, preserved verbatim. */
  raw: string;
  /** Character 1 of the original string; preserved so encode() round-trips. */
  leadingFlag: '0' | '1';
}

/** Index 0 is the leading flag (not a tooth); indices 1-32 are teeth. */
export const PERMANENT_SLOTS: readonly number[] = (() => {
  const slots: number[] = [0];
  for (let tooth = 1; tooth <= 16; tooth++) slots.push(tooth);
  for (let tooth = 32; tooth >= 17; tooth--) slots.push(tooth);
  return slots;
})();

const INDEX_BY_TOOTH: ReadonlyMap<number, number> = (() => {
  const map = new Map<number, number>();
  PERMANENT_SLOTS.forEach((tooth, index) => {
    if (tooth !== 0) map.set(tooth, index);
  });
  return map;
})();

/** Decode a legacy TLocation string without guessing any unknown semantics. */
export function decodeTLocation(raw: string): ToothSelection {
  if (typeof raw !== 'string') {
    throw new TypeError('TLocation must be a string');
  }
  if (raw.length === 0) {
    return { teeth: [], dentition: 'permanent', raw, leadingFlag: '0' };
  }
  if (!/^[01]+$/.test(raw)) {
    throw new Error(`TLocation contains characters other than 0/1: ${raw}`);
  }
  const leadingFlag = raw[0] as '0' | '1';

  if (raw.length === PERMANENT_LENGTH) {
    const teeth: number[] = [];
    for (let index = 1; index < PERMANENT_LENGTH; index++) {
      if (raw[index] === '1') teeth.push(PERMANENT_SLOTS[index]!);
    }
    teeth.sort((a, b) => a - b);
    return { teeth, dentition: 'permanent', raw, leadingFlag };
  }

  if (raw.length === LEGACY_DECIDUOUS_LENGTH) {
    return { teeth: [], dentition: 'legacy-deciduous', raw, leadingFlag };
  }

  throw new Error(`Unsupported TLocation length ${raw.length}: ${raw}`);
}

/** Encode a permanent selection. Legacy deciduous strings are returned verbatim. */
export function encodeTLocation(selection: ToothSelection): string {
  if (selection.dentition === 'legacy-deciduous') return selection.raw;

  const chars: string[] = new Array<string>(PERMANENT_LENGTH).fill('0');
  chars[0] = selection.leadingFlag === '1' ? '1' : '0';

  for (const tooth of selection.teeth) {
    if (!Number.isInteger(tooth) || tooth < 1 || tooth > 32) {
      throw new RangeError(`Tooth number out of range 1-32: ${tooth}`);
    }
    const index = INDEX_BY_TOOTH.get(tooth);
    if (index === undefined) throw new RangeError(`No permanent slot for tooth ${tooth}`);
    chars[index] = '1';
  }
  return chars.join('');
}

/** True when the raw string is one of the two supported legacy widths. */
export function isSupportedTLocation(raw: string): boolean {
  return raw.length === 0 ||
    raw.length === PERMANENT_LENGTH ||
    raw.length === LEGACY_DECIDUOUS_LENGTH;
}
