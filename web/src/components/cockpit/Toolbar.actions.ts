export type CockpitMode = 'local' | 'remote';

export type ToolbarActionGroup = 'patient' | 'viewing' | 'capture' | 'menu-only';

export interface ToolbarAction {
  id: string;
  label: string;
  title: string;
  glyph: string;
  group: ToolbarActionGroup;
  disabled: boolean;
}

type CommandDefinition = Omit<ToolbarAction, 'disabled'>;

const LOCAL_DISABLED = new Set([
  'delete-selected',
  'capture-twain',
]);

const SELECTION_REQUIRED = new Set([
  'edit-image',
  'delete-selected',
  'import',
  'export',
]);

const IMPLEMENTED = new Set([
  'search',
  'capture-sensor',
  'tile-grid',
  'slideshow',
  'edit-image',
  'delete-selected',
  'recycle-bin',
  'import',
  'export',
  'refresh',
  'print',
  'flip-order',
  'toggle-left',
  'toggle-right',
  'toggle-odontogram',
  'reset-view',
  'options-calibration',
  'options-notation',
  'options-theme',
  'new-study',
  'edit-patient',
  'delete',
  'pretreatment',
  'filter-presets',
  'capture-camera',
  'capture-scan',
  'capture-panorama',
  'help-shortcuts',
  'help-about',
]);

/** Single ordered registry shared by the toolbar, menus and cockpit handler. */
const ACTIONS: readonly CommandDefinition[] = [
  { id: 'new-study', label: 'New Study', title: 'New patient / study', glyph: '+', group: 'patient' },
  { id: 'delete', label: 'Delete Study', title: 'Soft-delete study and its images', glyph: '-', group: 'patient' },
  { id: 'search', label: 'Search', title: 'Search patient', glyph: '⌕', group: 'menu-only' },
  { id: 'edit-patient', label: 'Edit Patient', title: 'Edit patient', glyph: '✎', group: 'patient' },
  { id: 'flip-order', label: 'Flip Order', title: 'Flip patient order', glyph: '⇅', group: 'patient' },
  { id: 'tile-grid', label: 'Tile Grid', title: 'Toggle dense tile grid', glyph: '⊞', group: 'viewing' },
  { id: 'slideshow', label: 'Slideshow', title: 'Play slideshow', glyph: '▶', group: 'viewing' },
  { id: 'edit-image', label: 'Edit Image', title: 'Edit selected image', glyph: '◈', group: 'viewing' },
  { id: 'delete-selected', label: 'Recycle Bin', title: 'Move selected radiographs to Recycle Bin', glyph: '🗑', group: 'viewing' },
  { id: 'recycle-bin', label: 'Recycle Bin', title: 'Open Recycle Bin', glyph: '🗑', group: 'menu-only' },
  { id: 'import', label: 'Import', title: 'Import radiograph preview', glyph: '⇧', group: 'viewing' },
  { id: 'export', label: 'Export', title: 'Download selected radiograph', glyph: '⇩', group: 'viewing' },
  { id: 'refresh', label: 'Refresh', title: 'Refresh studies', glyph: '↻', group: 'viewing' },
  { id: 'capture-camera', label: 'Video Camera', title: 'Video camera capture', glyph: '▣', group: 'capture' },
  { id: 'capture-sensor', label: 'Intraoral X-Ray Sensor', title: 'Intraoral X-Ray Sensor', glyph: '◉', group: 'capture' },
  { id: 'capture-twain', label: 'TWAIN', title: 'TWAIN scanner capture', glyph: 'TW', group: 'capture' },
  { id: 'capture-panorama', label: 'Panorama', title: 'Panorama capture', glyph: '▤', group: 'capture' },
  { id: 'print', label: 'Print', title: 'Print radiographs', glyph: '⎙', group: 'capture' },
  { id: 'pretreatment', label: 'Pretreatment', title: 'Pretreatment', glyph: '✚', group: 'menu-only' },
  { id: 'filter-presets', label: 'Filter Presets', title: 'Filter presets', glyph: '◫', group: 'menu-only' },
  { id: 'capture-scan', label: 'SCAN', title: 'SCAN capture', glyph: '⌗', group: 'menu-only' },
  { id: 'toggle-left', label: 'Toggle Left Tree', title: 'Toggle left tree', glyph: '│', group: 'menu-only' },
  { id: 'toggle-right', label: 'Toggle ImageInfo', title: 'Toggle ImageInfo', glyph: '│', group: 'menu-only' },
  { id: 'toggle-odontogram', label: 'Toggle Odontogram', title: 'Toggle odontogram', glyph: '◡', group: 'menu-only' },
  { id: 'reset-view', label: 'Reset View', title: 'Reset view', glyph: '⟲', group: 'menu-only' },
  { id: 'options-calibration', label: 'Calibration', title: 'Calibration options', glyph: '⌖', group: 'menu-only' },
  { id: 'options-notation', label: 'Notation Default', title: 'Default tooth notation', glyph: '#', group: 'menu-only' },
  { id: 'options-theme', label: 'Theme', title: 'Toggle theme', glyph: '◐', group: 'menu-only' },
  { id: 'help-shortcuts', label: 'Shortcuts & Info', title: 'Shortcuts and information', glyph: '?', group: 'menu-only' },
  { id: 'help-about', label: 'About DS Viewer', title: 'About DS Viewer', glyph: 'i', group: 'menu-only' },
];

function isDisabled(id: string, mode: CockpitMode, hasImage: boolean): boolean {
  if (LOCAL_DISABLED.has(id) && mode === 'local') return true;
  if ((id === 'edit-image' || id === 'delete-selected') && !hasImage) return true;
  return false;
}

function resolveAction(
  action: CommandDefinition,
  mode: CockpitMode,
  hasImage: boolean,
): ToolbarAction {
  const disabled = isDisabled(action.id, mode, hasImage);
  const localReason = disabled && LOCAL_DISABLED.has(action.id) && mode === 'local'
    ? ' (disabled in local fixture mode)'
    : '';
  const selectionReason = disabled && !hasImage && (action.id === 'edit-image' || action.id === 'delete-selected')
    ? ' (select a radiograph first)'
    : '';
  return { ...action, title: `${action.title}${localReason}${selectionReason}`, disabled };
}

/** Toolbar buttons: patient/study, viewing/editor and capture/output groups only. */
export function toolbarActions(mode: CockpitMode, hasImage: boolean): ToolbarAction[] {
  return ACTIONS
    .filter(action => action.group !== 'menu-only')
    .map(action => resolveAction(action, mode, hasImage));
}

/** Every command, including menu-only items, in one stable registry order. */
export function allCommands(mode: CockpitMode, hasImage: boolean): ToolbarAction[] {
  return ACTIONS.map(action => resolveAction(action, mode, hasImage));
}

/**
 * Status banner text for a command. Empty means the cockpit handles it fully.
 * Menu items stay visible and clickable; the banner explains unavailability.
 */
export function statusMessageFor(id: string, mode: CockpitMode, hasImage: boolean): string {
  if (IMPLEMENTED.has(id)) {
    if (SELECTION_REQUIRED.has(id) && !hasImage) {
      return `Select a radiograph before ${ACTIONS.find(action => action.id === id)?.label ?? id}.`;
    }
    return '';
  }

  const label = ACTIONS.find(action => action.id === id)?.label ?? id;
  const localReason = mode === 'local' && LOCAL_DISABLED.has(id)
    ? ' (disabled in local fixture mode)'
    : '';
  return `${label} is not available in web viewer${localReason}.`;
}
