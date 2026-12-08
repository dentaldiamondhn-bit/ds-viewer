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
  { id: 'new-study', label: 'Nuevo Estudio', title: 'Nuevo paciente / estudio', glyph: '+', group: 'patient' },
  { id: 'delete', label: 'Eliminar Estudio', title: 'Eliminar estudio e imágenes', glyph: '-', group: 'patient' },
  { id: 'search', label: 'Buscar', title: 'Buscar paciente', glyph: '⌕', group: 'menu-only' },
  { id: 'edit-patient', label: 'Editar Paciente', title: 'Editar paciente', glyph: '✎', group: 'patient' },
  { id: 'flip-order', label: 'Invertir Orden', title: 'Invertir orden de pacientes', glyph: '⇅', group: 'patient' },
  { id: 'tile-grid', label: 'Cuadrícula', title: 'Alternar cuadrícula compacta', glyph: '⊞', group: 'viewing' },
  { id: 'slideshow', label: 'Presentación', title: 'Reproducir presentación', glyph: '▶', group: 'viewing' },
  { id: 'edit-image', label: 'Editar Imagen', title: 'Editar imagen seleccionada', glyph: '◈', group: 'viewing' },
  { id: 'delete-selected', label: 'Papelera', title: 'Mover radiografías seleccionadas a la Papelera de Reciclaje', glyph: '🗑', group: 'viewing' },
  { id: 'recycle-bin', label: 'Papelera de Reciclaje', title: 'Abrir Papelera de Reciclaje', glyph: '🗑', group: 'menu-only' },
  { id: 'import', label: 'Importar', title: 'Importar vista previa de radiografía', glyph: '⇧', group: 'viewing' },
  { id: 'export', label: 'Exportar', title: 'Descargar radiografía seleccionada', glyph: '⇩', group: 'viewing' },
  { id: 'refresh', label: 'Actualizar', title: 'Actualizar estudios', glyph: '↻', group: 'viewing' },
  { id: 'capture-camera', label: 'Cámara de Video', title: 'Captura con cámara de video', glyph: '▣', group: 'capture' },
  { id: 'capture-sensor', label: 'Sensor de Rayos X Intraoral', title: 'Sensor de Rayos X Intraoral', glyph: '◉', group: 'capture' },
  { id: 'capture-twain', label: 'TWAIN', title: 'Captura con escáner TWAIN', glyph: 'TW', group: 'capture' },
  { id: 'capture-panorama', label: 'Panorámica', title: 'Captura panorámica', glyph: '▤', group: 'capture' },
  { id: 'print', label: 'Imprimir', title: 'Imprimir radiografías', glyph: '⎙', group: 'capture' },
  { id: 'pretreatment', label: 'Pretratamiento', title: 'Pretratamiento', glyph: '✚', group: 'menu-only' },
  { id: 'filter-presets', label: 'Filtros Preestablecidos', title: 'Filtros preestablecidos', glyph: '◫', group: 'menu-only' },
  { id: 'capture-scan', label: 'SCAN', title: 'Captura SCAN', glyph: '⌗', group: 'menu-only' },
  { id: 'toggle-left', label: 'Mostrar/Ocultar Árbol Izquierdo', title: 'Mostrar u ocultar el árbol izquierdo', glyph: '│', group: 'menu-only' },
  { id: 'toggle-right', label: 'Mostrar/Ocultar Información de Imagen', title: 'Mostrar u ocultar la información de imagen', glyph: '│', group: 'menu-only' },
  { id: 'toggle-odontogram', label: 'Mostrar/Ocultar Odontograma', title: 'Mostrar u ocultar el odontograma', glyph: '◡', group: 'menu-only' },
  { id: 'reset-view', label: 'Restablecer Vista', title: 'Restablecer vista', glyph: '⟲', group: 'menu-only' },
  { id: 'options-calibration', label: 'Calibración', title: 'Opciones de calibración', glyph: '⌖', group: 'menu-only' },
  { id: 'options-notation', label: 'Notación Predeterminada', title: 'Notación dental predeterminada', glyph: '#', group: 'menu-only' },
  { id: 'options-theme', label: 'Tema', title: 'Alternar tema', glyph: '◐', group: 'menu-only' },
  { id: 'help-shortcuts', label: 'Atajos e Información', title: 'Atajos e información', glyph: '?', group: 'menu-only' },
  { id: 'help-about', label: 'Acerca de DS Viewer', title: 'Acerca de DS Viewer', glyph: 'i', group: 'menu-only' },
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
    ? ' (deshabilitado en modo local de prueba)'
    : '';
  const selectionReason = disabled && !hasImage && (action.id === 'edit-image' || action.id === 'delete-selected')
    ? ' (seleccione una radiografía primero)'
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
      return `Seleccione una radiografía antes de ${ACTIONS.find(action => action.id === id)?.label ?? id}.`;
    }
    return '';
  }

  const label = ACTIONS.find(action => action.id === id)?.label ?? id;
  const localReason = mode === 'local' && LOCAL_DISABLED.has(id)
    ? ' (deshabilitado en modo local de prueba)'
    : '';
  return `${label} no está disponible en el visor web${localReason}.`;
}
