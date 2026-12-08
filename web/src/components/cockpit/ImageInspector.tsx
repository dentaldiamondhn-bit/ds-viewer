'use client';

import { useEffect, useState } from 'react';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { saveImageComments } from '../../lib/ds-viewer/localFixtures.ts';
import { formatClinicalDateTime } from '../../lib/ds-viewer/format.ts';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import { COMMENT_TEMPLATES, insertTemplate } from './commentTemplates.ts';
import { INSPECTOR_CLASSES } from './layoutClasses.ts';

export interface ImageInspectorProps {
  study: ClinicStudy | null;
  image: ClinicImage | null;
  onEdit: () => void;
  onSaved?: (comments: string) => void;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}

/** Right pane: study metadata, editable local comments and `-- Insert` snippets. */
export default function ImageInspector({ study, image, onEdit, onSaved, collapsed: collapsedProp, onCollapsedChange }: ImageInspectorProps) {
  const [localCollapsed, setLocalCollapsed] = useState(false);
  const collapsed = collapsedProp ?? localCollapsed;
  const setCollapsed = (next: boolean | ((v: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(collapsed) : next;
    if (onCollapsedChange) onCollapsedChange(value);
    else setLocalCollapsed(value);
  };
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
      setMessage('Comentarios guardados en este dispositivo.');
      onSaved?.(draft);
    } catch (cause) {
      setMessage(`No se pudieron guardar los comentarios — ${cause instanceof Error ? cause.message : 'error desconocido'}.`);
    }
  }

  function insert(key: string) {
    if (key === '') return;
    setDraft(current => insertTemplate(current, key));
    setInsertKey('');
  }

  return (
    <section className={INSPECTOR_CLASSES} aria-label="Info de Imagen">
      <div className="flex items-center justify-between gap-2">
        <h2 className="whitespace-nowrap text-sm font-semibold text-clinical-ink">Info de Imagen</h2>
        <button
          type="button"
          onClick={() => setCollapsed(value => !value)}
          aria-expanded={!collapsed}
          className="ds-rim shrink-0 whitespace-nowrap rounded-lg px-2 py-1 text-xs text-clinical-muted outline-none hover:text-clinical-ink"
        >
          {collapsed ? 'Expandir' : 'Contraer'}
        </button>
      </div>

      {!collapsed && (
        <>
          <dl className="mt-3 space-y-2 text-xs">
            <div><dt className="ds-floating-label">ID de Paciente</dt><dd>{study?.patientNo ?? '—'}</dd></div>
            <div><dt className="ds-floating-label">Descripción</dt><dd>{study?.sDescription || '—'}</dd></div>
            <div><dt className="ds-floating-label">Tipo de Imagen</dt><dd>{image?.acquireMode ?? '—'}</dd></div>
            <div>
              <dt className="ds-floating-label">Fecha de Imagen</dt>
              <dd>{study ? formatClinicalDateTime(study.studyDate) || '—' : '—'}</dd>
            </div>
          </dl>

          <div className="mt-4">
            <label htmlFor="image-comments" className="ds-floating-label">Comentarios</label>
            <textarea
              id="image-comments"
              value={draft}
              onChange={event => setDraft(event.target.value)}
              disabled={!image}
              rows={5}
              className="ds-rim mt-1 w-full resize-y rounded-lg bg-clinical-surface/60 p-2 text-xs text-clinical-ink outline-none placeholder:text-clinical-muted focus:border-clinical-accent disabled:opacity-50"
              placeholder="Notas clínicas de esta radiografía"
            />
            <div className="mt-2 flex items-center gap-2">
              <select
                aria-label="Insertar plantilla de comentario"
                value={insertKey}
                onChange={event => insert(event.target.value)}
                disabled={!image}
                className="ds-rim min-w-0 flex-1 rounded-lg bg-clinical-surface/60 px-2 py-1 text-xs text-clinical-ink outline-none focus:border-clinical-accent disabled:opacity-50"
              >
                <option value="">-- Insertar</option>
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
                Guardar
              </button>
              <button
                type="button"
                onClick={onEdit}
                disabled={!image}
                className="ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none hover:border-clinical-accent disabled:opacity-50"
              >
                Editar
              </button>
            </div>
            <p className="ds-floating-label mt-2 min-h-4" aria-live="polite">{message}</p>
          </div>
        </>
      )}
    </section>
  );
}
