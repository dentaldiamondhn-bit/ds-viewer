'use client';

import { useEffect, useState } from 'react';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { saveImageComments } from '../../lib/ds-viewer/localFixtures.ts';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import { COMMENT_TEMPLATES, insertTemplate } from './commentTemplates.ts';
import { INSPECTOR_CLASSES } from './layoutClasses.ts';
import { formatStudyTimestamp } from './patientTree.ts';

export interface ImageInspectorProps {
  study: ClinicStudy | null;
  image: ClinicImage | null;
  onEdit: () => void;
  onSaved?: (comments: string) => void;
}

/** Right pane: study metadata, editable local comments and `-- Insert` snippets. */
export default function ImageInspector({ study, image, onEdit, onSaved }: ImageInspectorProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [draft, setDraft] = useState(image?.iComments ?? '');
  const [insertKey, setInsertKey] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    setDraft(image?.iComments ?? '');
    setMessage('');
  }, [image?.imageId, image?.iComments]);

  async function save() {
    if (!image) return;
    try {
      await saveImageComments(openViewerDb(), image.imageId, draft);
      setMessage('Comments saved to this device.');
      onSaved?.(draft);
    } catch (cause) {
      setMessage(`Could not save comments — ${cause instanceof Error ? cause.message : 'unknown error'}.`);
    }
  }

  function insert(key: string) {
    if (key === '') return;
    setDraft(current => insertTemplate(current, key));
    setInsertKey('');
  }

  return (
    <section className={INSPECTOR_CLASSES} aria-label="ImageInfo">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-clinical-ink">ImageInfo</h2>
        <button
          type="button"
          onClick={() => setCollapsed(value => !value)}
          aria-expanded={!collapsed}
          className="ds-rim rounded-lg px-2 py-1 text-xs text-clinical-muted outline-none hover:text-clinical-ink"
        >
          {collapsed ? 'Expand' : 'Collapse'}
        </button>
      </div>

      {!collapsed && (
        <>
          <dl className="mt-3 space-y-2 text-xs">
            <div><dt className="ds-floating-label">Patient ID</dt><dd>{study?.patientNo ?? '—'}</dd></div>
            <div><dt className="ds-floating-label">Description</dt><dd>{study?.sDescription || '—'}</dd></div>
            <div><dt className="ds-floating-label">Image Type</dt><dd>{image?.acquireMode ?? '—'}</dd></div>
            <div>
              <dt className="ds-floating-label">Image Date</dt>
              <dd>{study ? formatStudyTimestamp(study.studyDate) || '—' : '—'}</dd>
            </div>
          </dl>

          <div className="mt-4">
            <label htmlFor="image-comments" className="ds-floating-label">Comments</label>
            <textarea
              id="image-comments"
              value={draft}
              onChange={event => setDraft(event.target.value)}
              disabled={!image}
              rows={5}
              className="ds-rim mt-1 w-full resize-y rounded-lg bg-clinical-surface/60 p-2 text-xs text-clinical-ink outline-none placeholder:text-clinical-muted focus:border-clinical-accent disabled:opacity-50"
              placeholder="Clinical notes for this radiograph"
            />
            <div className="mt-2 flex items-center gap-2">
              <select
                aria-label="Insert comment template"
                value={insertKey}
                onChange={event => insert(event.target.value)}
                disabled={!image}
                className="ds-rim min-w-0 flex-1 rounded-lg bg-clinical-surface/60 px-2 py-1 text-xs text-clinical-ink outline-none focus:border-clinical-accent disabled:opacity-50"
              >
                <option value="">-- Insert</option>
                {COMMENT_TEMPLATES.map(template => (
                  <option key={template.key} value={template.key}>{template.label}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => { void save(); }}
                disabled={!image}
                className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent disabled:opacity-50"
              >
                Save
              </button>
              <button
                type="button"
                onClick={onEdit}
                disabled={!image}
                className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent disabled:opacity-50"
              >
                Edit
              </button>
            </div>
            <p className="ds-floating-label mt-2 min-h-4" aria-live="polite">{message}</p>
          </div>
        </>
      )}
    </section>
  );
}
