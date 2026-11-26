/** Tailwind class contracts for the viewport-locked desktop cockpit. */

export const COCKPIT_SHELL_CLASSES =
  'min-h-screen bg-clinical-canvas p-3 sm:p-4 lg:min-h-0 lg:h-dvh lg:flex lg:flex-col lg:overflow-hidden';

export const COCKPIT_INNER_CLASSES =
  'mx-auto flex max-w-[1800px] flex-col gap-3 lg:h-full lg:min-h-0';

export const COCKPIT_TOOLBAR_CLASSES = 'shrink-0';

export const COCKPIT_MENUBAR_CLASSES =
  'ds-glass flex shrink-0 flex-wrap items-center gap-1 rounded-xl px-2 py-1';

export const TOOLBAR_CLASSES =
  'ds-glass flex shrink-0 min-h-10 max-h-11 items-center gap-2 rounded-2xl px-3 py-1.5';

export const TOOLBAR_BUTTON_CLASSES =
  'ds-rim relative grid h-[34px] w-[34px] shrink-0 place-items-center rounded-lg text-sm text-clinical-ink outline-none transition hover:border-clinical-accent hover:bg-clinical-accent/10 focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-clinical-rim';

export const TOOLBAR_DIVIDER_CLASSES =
  'mx-1 h-6 w-px shrink-0 bg-clinical-rim/40';

export const COCKPIT_WORKSPACE_CLASSES =
  'grid min-h-0 gap-3 lg:flex-1 lg:min-h-0 lg:grid-cols-[15rem_minmax(0,1fr)_18rem]';

/** Literal grid variants keep Tailwind's scanner happy when panes are hidden. */
export function workspaceClasses(leftVisible: boolean, rightVisible: boolean): string {
  if (leftVisible && rightVisible) {
    return 'grid min-h-0 gap-3 lg:flex-1 lg:min-h-0 lg:grid-cols-[15rem_minmax(0,1fr)_18rem]';
  }
  if (leftVisible) {
    return 'grid min-h-0 gap-3 lg:flex-1 lg:min-h-0 lg:grid-cols-[15rem_minmax(0,1fr)]';
  }
  if (rightVisible) {
    return 'grid min-h-0 gap-3 lg:flex-1 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_18rem]';
  }
  return 'grid min-h-0 gap-3 lg:flex-1 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)]';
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

export const ODONTOGRAM_BAR_CLASSES = 'ds-glass shrink-0 rounded-2xl p-2 sm:p-3';

export const ODONTOGRAM_PARTS_CLASSES =
  'grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto_auto]';

export const STUDY_VIEWPORT_EMPTY_CLASSES =
  'ds-glass flex min-h-[24rem] flex-col items-center justify-center rounded-2xl p-8 text-center lg:min-h-0 lg:flex-1 lg:overflow-y-auto';

export const STUDY_VIEWPORT_CLASSES =
  'flex min-w-0 flex-col gap-2 lg:min-h-0 lg:flex-1';

export const RADIOGRAPH_CARD_CLASSES =
  'ds-glass rounded-2xl p-5 sm:p-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto';

export const INSPECTOR_CLASSES =
  'ds-glass rounded-2xl p-4 lg:h-full lg:overflow-y-auto';
