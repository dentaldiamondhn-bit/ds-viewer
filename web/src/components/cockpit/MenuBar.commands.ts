/** Exact DS Viewer menu inventory. Every item stays visible in the web viewer. */

export interface MenuItemDefinition {
  readonly label: string;
  readonly actionId: string;
  readonly section?: 'Options';
}

export interface MenuDefinition {
  readonly label: string;
  readonly items: readonly MenuItemDefinition[];
}

export const MENUS: readonly MenuDefinition[] = [
  {
    label: 'Operation',
    items: [
      { label: 'New Patient / Study', actionId: 'new-study' },
      { label: 'Search Patient', actionId: 'search' },
      { label: 'Edit Patient', actionId: 'edit-patient' },
      { label: 'Delete Study', actionId: 'delete' },
      { label: 'Recycle Bin', actionId: 'recycle-bin' },
    ],
  },
  {
    label: 'Image Operation',
    items: [
      { label: 'Tile Grid', actionId: 'tile-grid' },
      { label: 'Play Slideshow', actionId: 'slideshow' },
      { label: 'Edit Image', actionId: 'edit-image' },
      { label: 'Delete Image', actionId: 'delete-selected' },
      { label: 'Import', actionId: 'import' },
      { label: 'Export', actionId: 'export' },
      { label: 'Pretreatment', actionId: 'pretreatment' },
      { label: 'Filter Presets', actionId: 'filter-presets' },
    ],
  },
  {
    label: 'Image Source',
    items: [
      { label: 'Intraoral X-Ray Sensor', actionId: 'capture-sensor' },
      { label: 'Video Camera', actionId: 'capture-camera' },
      { label: 'SCAN', actionId: 'capture-scan' },
      { label: 'Panorama', actionId: 'capture-panorama' },
    ],
  },
  {
    label: 'View',
    items: [
      { label: 'Toggle Left Tree', actionId: 'toggle-left' },
      { label: 'Toggle ImageInfo', actionId: 'toggle-right' },
      { label: 'Toggle Odontogram', actionId: 'toggle-odontogram' },
      { label: 'Reset View', actionId: 'reset-view' },
    ],
  },
  {
    label: 'Tools',
    items: [
      { label: 'Calibration', actionId: 'options-calibration', section: 'Options' },
      { label: 'Notation Default', actionId: 'options-notation', section: 'Options' },
      { label: 'Theme', actionId: 'options-theme', section: 'Options' },
    ],
  },
  {
    label: 'Help',
    items: [
      { label: 'Shortcuts & Info', actionId: 'help-shortcuts' },
      { label: 'About DS Viewer', actionId: 'help-about' },
    ],
  },
];
