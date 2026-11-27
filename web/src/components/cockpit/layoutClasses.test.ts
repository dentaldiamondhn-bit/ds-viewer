import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COCKPIT_SHELL_CLASSES,
  COCKPIT_INNER_CLASSES,
  COCKPIT_HEADER_CLASSES,
  COCKPIT_CONTENT_CLASSES,
  COCKPIT_MENUBAR_CLASSES,
  MENU_TRIGGER_CLASSES,
  COCKPIT_WORKSPACE_CLASSES,
  workspaceClasses,
  HISTORY_CARD_CLASSES,
  HISTORY_HEADER_CLASSES,
  HISTORY_SEARCH_CLASSES,
  HISTORY_LIST_CLASSES,
  WORKSTATION_CLASSES,
  ODONTOGRAM_BAR_CLASSES,
  ODONTOGRAM_CLASSES,
  ODONTOGRAM_PARTS_CLASSES,
  ODONTOGRAM_ARCH_CLASSES,
  ODONTOGRAM_MATRIX_CLASSES,
  ODONTOGRAM_DENTITION_CLASSES,
  ODONTOGRAM_MATRIX_16_CLASSES,
  ODONTOGRAM_MATRIX_10_CLASSES,
  ODONTOGRAM_MATRIX_CHECKBOX_CLASSES,
  ODONTOGRAM_MATRIX_LABEL_CLASSES,
  STUDY_VIEWPORT_EMPTY_CLASSES,
  STUDY_VIEWPORT_CLASSES,
  RADIOGRAPH_CARD_CLASSES,
  INSPECTOR_CLASSES,
  TOOLBAR_CLASSES,
  TOOLBAR_BUTTON_CLASSES,
  TOOLBAR_DIVIDER_CLASSES,
} from './layoutClasses.ts';

const tokens = (classes: string) => new Set(classes.split(/\s+/).filter(Boolean));

function assertClasses(actual: string, required: readonly string[], forbidden: readonly string[] = []) {
  const actualTokens = tokens(actual);
  for (const token of required) {
    assert.ok(actualTokens.has(token), `missing required class: ${token}`);
  }
  for (const token of forbidden) {
    assert.ok(!actualTokens.has(token), `forbidden class present: ${token}`);
  }
}

test('scroll class contracts lock the desktop shell without trapping mobile flow', () => {
  assertClasses(
    COCKPIT_SHELL_CLASSES,
    ['min-h-screen', 'lg:min-h-0', 'lg:h-dvh', 'lg:flex', 'lg:flex-col', 'lg:overflow-hidden'],
    ['h-dvh', 'overflow-hidden'],
  );
  assertClasses(COCKPIT_INNER_CLASSES, ['lg:h-full', 'lg:min-h-0']);
  assertClasses(COCKPIT_CONTENT_CLASSES, ['min-h-0', 'flex-1', 'p-3']);
  assertClasses(COCKPIT_WORKSPACE_CLASSES, ['lg:flex-1', 'lg:min-h-0']);
});

test('workspace variants keep the visible panes viewport-locked', () => {
  const both = workspaceClasses(true, true);
  const leftOnly = workspaceClasses(true, false);
  const rightOnly = workspaceClasses(false, true);
  const centreOnly = workspaceClasses(false, false);

  assertClasses(both, ['lg:flex-1', 'lg:min-h-0', 'lg:grid-cols-[15rem_minmax(0,1fr)_18rem]']);
  assertClasses(leftOnly, ['lg:flex-1', 'lg:min-h-0', 'lg:grid-cols-[15rem_minmax(0,1fr)]']);
  assertClasses(rightOnly, ['lg:flex-1', 'lg:min-h-0', 'lg:grid-cols-[minmax(0,1fr)_18rem]']);
  assertClasses(centreOnly, ['lg:flex-1', 'lg:min-h-0', 'lg:grid-cols-[minmax(0,1fr)]']);
});

test('menu strip and action toolbar form one fixed blue header band', () => {
  assertClasses(
    COCKPIT_HEADER_CLASSES,
    ['w-full', 'shrink-0', 'bg-gradient-to-b', 'from-[#16529a]', 'to-[#0f3f7a]', 'border-b', 'border-blue-400/25', 'text-white'],
    ['ds-glass', 'rounded-xl', 'rounded-2xl'],
  );
  assertClasses(
    COCKPIT_MENUBAR_CLASSES,
    ['h-7', 'shrink-0', 'border-b', 'border-white/10', 'px-3', 'text-xs', 'font-medium'],
    ['ds-glass', 'rounded-xl'],
  );
  assertClasses(MENU_TRIGGER_CLASSES, ['hover:bg-white/15', 'focus-visible:ring-white/60'], ['ds-rim', 'rounded-lg']);
  assertClasses(
    TOOLBAR_CLASSES,
    ['shrink-0', 'flex', 'min-h-10', 'max-h-12', 'px-3', 'py-1.5'],
    ['ds-glass', 'rounded-2xl'],
  );
  assertClasses(
    TOOLBAR_BUTTON_CLASSES,
    ['h-[34px]', 'w-[34px]', 'bg-white/10', 'hover:bg-white/20', 'focus-visible:ring-white/70'],
    ['ds-rim', 'border-clinical-rim'],
  );
  assertClasses(TOOLBAR_DIVIDER_CLASSES, ['w-px', 'bg-white/20']);
});

test('scroll class contracts pin the history header and isolate tree scrolling', () => {
  assertClasses(HISTORY_CARD_CLASSES, ['lg:h-full', 'lg:flex', 'lg:flex-col', 'lg:min-h-0']);
  assertClasses(HISTORY_HEADER_CLASSES, ['shrink-0']);
  assertClasses(HISTORY_SEARCH_CLASSES, ['shrink-0']);
  assertClasses(HISTORY_LIST_CLASSES, ['flex-1', 'min-h-0', 'overflow-y-auto']);
});

test('odontogram matrix keeps one compact continuous row per arch', () => {
  assertClasses(ODONTOGRAM_BAR_CLASSES, ['w-full', 'shrink-0', 'px-4', 'py-2'], ['p-3', 'sm:p-4']);
  assertClasses(
    ODONTOGRAM_MATRIX_16_CLASSES,
    ['grid', 'grid-cols-[repeat(16,minmax(0,1fr))]', 'gap-x-0'],
    ['grid-cols-8'],
  );
  assertClasses(ODONTOGRAM_MATRIX_10_CLASSES, [
    'grid',
    'grid-cols-[repeat(10,minmax(0,1fr))]',
    'gap-x-0',
  ]);
  assertClasses(
    ODONTOGRAM_MATRIX_CHECKBOX_CLASSES,
    ['h-3.5', 'w-4', 'rounded-[3px]'],
    ['h-6', 'rounded-md'],
  );
  assertClasses(ODONTOGRAM_MATRIX_LABEL_CLASSES, ['text-center', 'leading-none']);
});

test('scroll class contracts pin the odontogram and isolate radiograph scrolling', () => {
  assertClasses(ODONTOGRAM_CLASSES, ['shrink-0']);
  assertClasses(ODONTOGRAM_BAR_CLASSES, ['w-full', 'shrink-0', 'px-4', 'py-2']);
  assertClasses(
    ODONTOGRAM_PARTS_CLASSES,
    ['flex', 'w-full', 'flex-col', 'xl:flex-row', 'xl:items-center', 'xl:justify-between', 'xl:gap-6'],
    ['lg:grid-cols-[minmax(0,1fr)_auto_auto]'],
  );
  assertClasses(ODONTOGRAM_ARCH_CLASSES, ['w-full', 'xl:w-[52%]', 'min-w-0']);
  assertClasses(ODONTOGRAM_MATRIX_CLASSES, ['w-full', 'xl:w-[36%]', 'min-w-0']);
  assertClasses(ODONTOGRAM_DENTITION_CLASSES, ['w-full', 'xl:w-[12%]', 'min-w-0']);
  assertClasses(WORKSTATION_CLASSES, ['lg:min-h-0']);
  assertClasses(STUDY_VIEWPORT_EMPTY_CLASSES, ['lg:min-h-0', 'lg:flex-1', 'lg:overflow-y-auto']);
  assertClasses(STUDY_VIEWPORT_CLASSES, ['lg:min-h-0', 'lg:flex-1']);
  assertClasses(RADIOGRAPH_CARD_CLASSES, ['lg:min-h-0', 'lg:flex-1', 'lg:overflow-y-auto']);
});

test('scroll class contracts isolate inspector scrolling without trapping mobile flow', () => {
  assertClasses(INSPECTOR_CLASSES, ['lg:h-full', 'lg:overflow-y-auto'], ['h-full', 'overflow-y-auto']);
});
