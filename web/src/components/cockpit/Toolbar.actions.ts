export type CockpitMode = 'local' | 'remote';

export interface ToolbarAction {
  id: string;
  label: string;
  title: string;
  glyph: string;
  disabled: boolean;
}

const LOCAL_DISABLED = new Set([
  'new-study',
  'edit-patient',
  'delete',
  'delete-image',
  'import',
  'export',
]);

const ACTIONS: ReadonlyArray<Omit<ToolbarAction, 'disabled'>> = [
  { id: 'new-study', label: 'New Study', title: 'New study', glyph: '+' },
  { id: 'search', label: 'Search', title: 'Search Recent History', glyph: '⌕' },
  { id: 'edit-patient', label: 'Edit Patient', title: 'Edit patient', glyph: '✎' },
  { id: 'delete', label: 'Delete', title: 'Delete study', glyph: '⌫' },
  { id: 'tile-grid', label: 'Tile Grid', title: 'Tile study grid', glyph: '▦' },
  { id: 'slideshow', label: 'Slideshow', title: 'Slideshow radiographs', glyph: '▶' },
  { id: 'edit-image', label: 'Edit Image', title: 'Edit selected image', glyph: '◈' },
  { id: 'delete-image', label: 'Delete Image', title: 'Delete selected image', glyph: '⊖' },
  { id: 'import', label: 'Import', title: 'Import studies', glyph: '⇧' },
  { id: 'export', label: 'Export', title: 'Export study', glyph: '⇩' },
  { id: 'refresh', label: 'Refresh', title: 'Refresh studies', glyph: '↻' },
  { id: 'print', label: 'Print', title: 'Print radiographs', glyph: '⎙' },
];

/** Every action stays visible; local mode only disables backend/destructive ones. */
export function toolbarActions(mode: CockpitMode, hasImage: boolean): ToolbarAction[] {
  return ACTIONS.map((action) => {
    let disabled = false;
    if (LOCAL_DISABLED.has(action.id) && mode === 'local') disabled = true;
    if ((action.id === 'edit-image' || action.id === 'delete-image') && !hasImage) disabled = true;

    const localReason = disabled && LOCAL_DISABLED.has(action.id) && mode === 'local'
      ? ' (disabled in local fixture mode)'
      : '';
    const selectionReason = disabled && !hasImage && (action.id === 'edit-image' || action.id === 'delete-image')
      ? ' (select a radiograph first)'
      : '';
    return { ...action, title: `${action.title}${localReason}${selectionReason}`, disabled };
  });
}
