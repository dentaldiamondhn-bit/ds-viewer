/** Tailwind class contracts for the viewport-locked desktop cockpit. */

export const COCKPIT_SHELL_CLASSES =
  'min-h-screen bg-clinical-canvas lg:min-h-0 lg:h-dvh lg:flex lg:flex-col lg:overflow-hidden';

/** Full-bleed clinical header band; the two chrome rows share this one surface. */
export const COCKPIT_HEADER_CLASSES =
  'w-full shrink-0 border-b border-blue-400/25 bg-gradient-to-b from-[#16529a] to-[#0f3f7a] text-white';

export const COCKPIT_CONTENT_CLASSES = 'flex min-h-0 flex-1 flex-col p-3 sm:p-4';

export const COCKPIT_INNER_CLASSES =
  'mx-auto flex w-full max-w-[1800px] flex-col gap-3 lg:h-full lg:min-h-0';

export const COCKPIT_MENUBAR_CLASSES =
  'flex h-7 shrink-0 items-center gap-1 border-b border-white/10 px-3 text-xs font-medium';

export const MENU_TRIGGER_CLASSES =
  'rounded-md px-2 py-0.5 text-xs font-medium text-white/90 outline-none transition hover:bg-white/15 focus-visible:bg-white/15 focus-visible:ring-2 focus-visible:ring-white/60';

export const TOOLBAR_CLASSES =
  'flex min-h-10 max-h-12 shrink-0 items-center gap-2 px-3 py-1.5';

export const TOOLBAR_BUTTON_CLASSES =
  'relative grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white/10 text-lg text-white outline-none transition hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white/10';

export const TOOLBAR_DIVIDER_CLASSES =
  'mx-1 h-6 w-px shrink-0 bg-white/20';

export const COCKPIT_WORKSPACE_CLASSES =
  'grid min-h-0 gap-3 lg:flex-1 lg:min-h-0 lg:[grid-template-columns:var(--ds-workspace-columns)]';

/** Resizable panel contract: user range, default, and storage key. */
export const PANEL_LIMITS = {
  left: { min: 220, max: 420, default: 272 },
  right: { min: 240, max: 440, default: 300 },
  odontogram: { min: 110, max: 260, default: 148 },
} as const;

export type PanelName = keyof typeof PANEL_LIMITS;

export interface PanelSizes {
  left: number;
  right: number;
  odontogram: number;
}

export const PANEL_STORAGE_KEY = 'ds-viewer.panel-sizes.v1';

export const DEFAULT_PANEL_SIZES: PanelSizes = {
  left: PANEL_LIMITS.left.default,
  right: PANEL_LIMITS.right.default,
  odontogram: PANEL_LIMITS.odontogram.default,
};

export function clampPanelSize(panel: PanelName, size: number): number {
  const { min, max, default: fallback } = PANEL_LIMITS[panel];
  if (!Number.isFinite(size)) return fallback;
  return Math.min(Math.max(Math.round(size), min), max);
}

export function parsePanelSizes(raw: string | null): PanelSizes {
  if (!raw) return { ...DEFAULT_PANEL_SIZES };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<PanelName, unknown>>;
    return {
      left: clampPanelSize('left', typeof parsed.left === 'number' ? parsed.left : DEFAULT_PANEL_SIZES.left),
      right: clampPanelSize('right', typeof parsed.right === 'number' ? parsed.right : DEFAULT_PANEL_SIZES.right),
      odontogram: clampPanelSize(
        'odontogram',
        typeof parsed.odontogram === 'number' ? parsed.odontogram : DEFAULT_PANEL_SIZES.odontogram,
      ),
    };
  } catch {
    return { ...DEFAULT_PANEL_SIZES };
  }
}

/**
 * Center radiograph viewport stays at 520px minimum. Side tracks use
 * minmax(min, preferred) so a narrow window shrinks panels to their floor
 * before the protected center can be squeezed.
 */
export function workspaceColumnTemplate(
  leftVisible: boolean,
  rightVisible: boolean,
  leftSize: number,
  rightSize: number,
): string {
  const center = 'minmax(520px, 1fr)';
  const left = `minmax(${PANEL_LIMITS.left.min}px, ${clampPanelSize('left', leftSize)}px)`;
  const right = `minmax(${PANEL_LIMITS.right.min}px, ${clampPanelSize('right', rightSize)}px)`;

  if (leftVisible && rightVisible) return `${left} ${center} ${right}`;
  if (leftVisible) return `${left} ${center}`;
  if (rightVisible) return `${center} ${right}`;
  return center;
}

/** Static grid classes; the column template arrives through a CSS variable. */
export function dynamicWorkspaceClasses(leftVisible: boolean, rightVisible: boolean): string {
  return leftVisible || rightVisible
    ? COCKPIT_WORKSPACE_CLASSES
    : `${COCKPIT_WORKSPACE_CLASSES} lg:grid-cols-1`;
}

export const HISTORY_CARD_CLASSES =
  'ds-glass flex max-h-full flex-col rounded-2xl p-4 lg:h-full lg:flex lg:flex-col lg:min-h-0';

export const HISTORY_HEADER_CLASSES =
  'flex shrink-0 items-baseline justify-between gap-2';

export const HISTORY_SEARCH_CLASSES =
  'ds-rim mt-3 h-8 w-full shrink-0 rounded-lg bg-clinical-surface/60 px-3 text-xs text-clinical-ink outline-none placeholder:text-clinical-muted focus:border-clinical-accent';

export const HISTORY_LIST_CLASSES =
  'mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1';

export const WORKSTATION_CLASSES =
  'flex min-w-0 flex-col gap-3 lg:min-h-0';

export const ODONTOGRAM_CLASSES = 'ds-glass shrink-0 rounded-2xl p-3 sm:p-4';

export const ODONTOGRAM_BAR_CLASSES = 'ds-glass w-full shrink-0 rounded-2xl px-4 py-2';

/** Full-width three-section strip on desktop; stacks cleanly on narrow screens. */
export const ODONTOGRAM_PARTS_CLASSES =
  'flex w-full flex-col items-stretch gap-3 xl:flex-row xl:items-center xl:justify-between xl:gap-6';

export const ODONTOGRAM_ARCH_CLASSES = 'w-full min-w-0 xl:w-[52%]';

export const ODONTOGRAM_MATRIX_CLASSES = 'w-full min-w-0 xl:w-[36%]';

export const ODONTOGRAM_DENTITION_CLASSES = 'w-full min-w-0 xl:w-[12%]';

/** One continuous row per arch: 16 permanent or 10 primary cells, no column gap. */
export const ODONTOGRAM_MATRIX_16_CLASSES =
  'grid grid-cols-[repeat(16,minmax(0,1fr))] gap-x-0 gap-y-0.5';

export const ODONTOGRAM_MATRIX_10_CLASSES =
  'grid grid-cols-[repeat(10,minmax(0,1fr))] gap-x-0 gap-y-0.5';

export const ODONTOGRAM_MATRIX_CHECKBOX_CLASSES =
  'grid h-3.5 w-4 place-items-center rounded-[3px] border text-[0.5rem] font-bold leading-none outline-none transition focus-visible:ring-1 focus-visible:ring-clinical-accent';

export const ODONTOGRAM_MATRIX_LABEL_CLASSES =
  'text-center text-[0.55rem] font-semibold leading-none tabular-nums text-clinical-muted';

export const STUDY_VIEWPORT_EMPTY_CLASSES =
  'ds-glass flex min-h-[24rem] min-w-[520px] flex-col items-center justify-center rounded-2xl p-8 text-center lg:min-h-[340px] lg:flex-1 lg:overflow-y-auto';

export const STUDY_VIEWPORT_CLASSES =
  'flex min-w-0 flex-col gap-2 lg:min-h-[340px] lg:min-w-[520px] lg:flex-1';

export const RADIOGRAPH_CARD_CLASSES =
  'ds-glass rounded-2xl p-5 sm:p-6 lg:min-h-0 lg:flex-1 lg:overflow-hidden';

export const INSPECTOR_CLASSES =
  'ds-glass rounded-2xl p-4 lg:h-full lg:overflow-y-auto';
