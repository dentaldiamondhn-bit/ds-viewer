/** Exact DS Viewer menu inventory. Every item stays visible in the web viewer. */

export interface MenuItemDefinition {
  readonly label: string;
  readonly actionId: string;
  readonly section?: 'Opciones' | 'Preset';
}

export interface MenuDefinition {
  readonly label: string;
  readonly items: readonly MenuItemDefinition[];
}

export const MENUS: readonly MenuDefinition[] = [
  {
    label: 'Operación',
    items: [
      { label: 'Nuevo Paciente / Estudio', actionId: 'new-study' },
      { label: 'Buscar Paciente', actionId: 'search' },
      { label: 'Editar Paciente', actionId: 'edit-patient' },
      { label: 'Eliminar Estudio', actionId: 'delete' },
      { label: 'Papelera de Reciclaje', actionId: 'recycle-bin' },
    ],
  },
  {
    label: 'Operación de Imagen',
    items: [
      { label: 'Cuadrícula', actionId: 'tile-grid' },
      { label: 'Reproducir Presentación', actionId: 'slideshow' },
      { label: 'Editar Imagen', actionId: 'edit-image' },
      { label: 'Eliminar Imagen', actionId: 'delete-selected' },
      { label: 'Importar', actionId: 'import' },
      { label: 'Exportar', actionId: 'export' },
      { label: 'Pretratamiento', actionId: 'pretreatment' },
      { label: 'Filtros Preestablecidos', actionId: 'filter-presets' },
      { label: 'Original', actionId: 'preset:Original', section: 'Preset' },
      { label: 'Endo Alto Contraste', actionId: 'preset:Endodoncia Alto Contraste', section: 'Preset' },
      { label: 'Detalle \u00d3seo Perio', actionId: 'preset:Detalle \u00d3seo Periodontal', section: 'Preset' },
      { label: 'Dentina / Caries', actionId: 'preset:Dentina / Caries', section: 'Preset' },
      { label: 'Invertir', actionId: 'preset:Negativo', section: 'Preset' },
      { label: 'Enfocar', actionId: 'preset:Nitidez', section: 'Preset' },
    ],
  },
  {
    label: 'Fuente de Imagen',
    items: [
      { label: 'Sensor de Rayos X Intraoral', actionId: 'capture-sensor' },
      { label: 'Cámara de Video', actionId: 'capture-camera' },
      { label: 'SCAN', actionId: 'capture-scan' },
      { label: 'Panorámica', actionId: 'capture-panorama' },
    ],
  },
  {
    label: 'Ver',
    items: [
      { label: 'Mostrar/Ocultar \u00c1rbol Izquierdo', actionId: 'toggle-left' },
      { label: 'Mostrar/Ocultar Info de Imagen', actionId: 'toggle-right' },
      { label: 'Mostrar/Ocultar Odontograma', actionId: 'toggle-odontogram' },
      { label: 'Restablecer Vista', actionId: 'reset-view' },
    ],
  },
  {
    label: 'Herramientas',
    items: [
      { label: 'Calibración', actionId: 'options-calibration', section: 'Opciones' },
      { label: 'Notación Predeterminada', actionId: 'options-notation', section: 'Opciones' },
      { label: 'Tema', actionId: 'options-theme', section: 'Opciones' },
    ],
  },
  {
    label: 'Ayuda',
    items: [
      { label: 'Atajos e Información', actionId: 'help-shortcuts' },
      { label: 'Acerca de DS Viewer', actionId: 'help-about' },
    ],
  },
];
