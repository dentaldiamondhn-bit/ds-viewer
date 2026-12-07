/** Four comment snippets from fixture `template.ini` / `English.ini`. */

export interface CommentTemplate {
  key: string;
  label: string;
  snippet: string;
}

export const COMMENT_TEMPLATES: readonly CommentTemplate[] = [
  { key: 'TP_CARIES', label: 'Caries', snippet: 'Caries' },
  { key: 'TP_ABSCESS', label: 'Absceso', snippet: 'Absceso' },
  { key: 'TP_ROOTCANAL', label: 'Conducto Radicular', snippet: 'Conducto Radicular' },
  { key: 'TP_FILLING', label: 'Obturación', snippet: 'Obturación' },
] as const;

/** Append a template snippet to an existing comment draft, on a new line. */
export function insertTemplate(comments: string, key: string): string {
  const template = COMMENT_TEMPLATES.find(item => item.key === key);
  if (!template) return comments;
  const existing = comments.replace(/\s+$/, '');
  return existing === '' ? template.snippet : `${existing}\n${template.snippet}`;
}
