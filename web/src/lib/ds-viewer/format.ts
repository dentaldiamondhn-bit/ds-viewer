/** Shared clinical date and study-card text for every cockpit surface. */

const CLINICAL_DATE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/;

/**
 * Render legacy `YYYY-MM-DD HH:mm:ss` and ISO timestamps in one clinical
 * 12-hour format. Date-only values stay date-only; unknown input is unchanged.
 */
export function formatClinicalDateTime(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return '';

  const match = CLINICAL_DATE.exec(trimmed);
  if (!match) return trimmed;
  const [, date, rawHour, rawMinute, rawSecond] = match;
  if (rawHour === undefined || rawMinute === undefined) return date!;

  const hour24 = Number(rawHour);
  const period = hour24 < 12 ? 'AM' : 'PM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const minute = rawMinute.padStart(2, '0');
  const second = (rawSecond ?? '00').padStart(2, '0');
  return `${date} ${String(hour12).padStart(2, '0')}:${minute}:${second} ${period}`;
}

/**
 * Study-card description. Empty descriptions fall back to the non-deleted
 * radiograph count; only a count of one uses the singular.
 */
export function studyCardDescription(
  sDescription: string | null | undefined,
  imageCount: number,
): string {
  const description = (sDescription ?? '').trim();
  if (description !== '') return description;
  const count = Number.isFinite(imageCount) ? Math.max(0, Math.trunc(imageCount)) : 0;
  return `${count} ${count === 1 ? 'radiografía' : 'radiografías'}`;
}
