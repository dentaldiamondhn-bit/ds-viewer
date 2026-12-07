import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  COCKPIT_SHELL_CLASSES,
  COCKPIT_INNER_CLASSES,
  COCKPIT_HEADER_CLASSES,
  COCKPIT_CONTENT_CLASSES,
  COCKPIT_MENUBAR_CLASSES,
  MENU_TRIGGER_CLASSES,
  COCKPIT_WORKSPACE_CLASSES,
  DEFAULT_PANEL_SIZES,
  PANEL_LIMITS,
  PANEL_STORAGE_KEY,
  clampPanelSize,
  dynamicWorkspaceClasses,
  parsePanelSizes,
  workspaceColumnTemplate,
  HISTORY_CARD_CLASSES,
  HISTORY_HEADER_CLASSES,
  HISTORY_SEARCH_CLASSES,
  HISTORY_LIST_CLASSES,
  WORKSTATION_CLASSES,
  ODONTOGRAM_BAR_CLASSES,
  ODONTOGRAM_STRIP_CLASSES,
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
  const both = workspaceColumnTemplate(true, true, 272, 300);
  const leftOnly = workspaceColumnTemplate(true, false, 272, 300);
  const rightOnly = workspaceColumnTemplate(false, true, 272, 300);
  const centreOnly = workspaceColumnTemplate(false, false, 272, 300);

  assert.equal(both, 'minmax(220px, 272px) minmax(520px, 1fr) minmax(240px, 300px)');
  assert.equal(leftOnly, 'minmax(220px, 272px) minmax(520px, 1fr)');
  assert.equal(rightOnly, 'minmax(520px, 1fr) minmax(240px, 300px)');
  assert.equal(centreOnly, 'minmax(520px, 1fr)');
  for (const template of [both, leftOnly, rightOnly, centreOnly]) {
    assert.ok(template.includes('minmax(520px, 1fr)'), 'center viewport keeps its 520px floor');
  }
  assertClasses(
    dynamicWorkspaceClasses(true, true),
    ['grid', 'min-h-0', 'gap-3', 'lg:flex-1', 'lg:min-h-0', 'lg:[grid-template-columns:var(--ds-workspace-columns)]'],
  );
  assertClasses(COCKPIT_WORKSPACE_CLASSES, ['lg:[grid-template-columns:var(--ds-workspace-columns)]']);
});

test('panel sizes clamp to the documented ranges and defaults', () => {
  assert.deepEqual(PANEL_LIMITS.left, { min: 220, max: 420, default: 272 });
  assert.deepEqual(PANEL_LIMITS.right, { min: 240, max: 440, default: 300 });
  assert.equal('odontogram' in PANEL_LIMITS, false);
  assert.equal(PANEL_STORAGE_KEY, 'ds-viewer.panel-sizes.v1');
  assert.deepEqual(DEFAULT_PANEL_SIZES, { left: 272, right: 300 });

  assert.equal(clampPanelSize('left', 100), 220);
  assert.equal(clampPanelSize('left', 999), 420);
  assert.equal(clampPanelSize('right', 200), 240);
  assert.equal(clampPanelSize('right', 999), 440);
  assert.equal(clampPanelSize('left', Number.NaN), 272);

  assert.deepEqual(parsePanelSizes(null), DEFAULT_PANEL_SIZES);
  assert.deepEqual(parsePanelSizes('not json'), DEFAULT_PANEL_SIZES);
  assert.deepEqual(
    parsePanelSizes(JSON.stringify({ left: 999, right: 'wide', odontogram: 200 })),
    { left: 420, right: 300 },
  );
});

test('center radiograph viewport keeps its protected minimum size', () => {
  assertClasses(STUDY_VIEWPORT_CLASSES, ['lg:min-h-[340px]', 'lg:min-w-[520px]', 'lg:flex-1']);
  assertClasses(STUDY_VIEWPORT_EMPTY_CLASSES, ['min-w-[520px]', 'lg:min-h-[340px]', 'lg:flex-1']);
});

test('splitter exposes an accessible drag handle with reset', () => {
  const splitter = source('../../components/cockpit/Splitter.tsx');
  assert.ok(splitter.includes('role="separator"'), 'separator role present');
  assert.ok(splitter.includes('aria-orientation={direction}'), 'orientation announced');
  assert.ok(splitter.includes('aria-valuemin={minSize}'), 'minimum announced');
  assert.ok(splitter.includes('aria-valuemax={maxSize}'), 'maximum announced');
  assert.ok(splitter.includes('aria-valuenow={size}'), 'current size announced');
  assert.ok(splitter.includes('setPointerCapture'), 'pointer drag is captured');
  assert.ok(splitter.includes('onDoubleClick={reset}'), 'double-click resets to default');
  assert.ok(splitter.includes('Math.min(Math.max(Math.round(next), minSize), maxSize)'), 'drag clamps to range');
  assert.ok(splitter.includes("handleSide = 'end'"), 'handle side defaults to the trailing edge');
  assert.ok(splitter.includes("handleSide === 'start' ? -raw : raw"), 'start handle inverts the drag direction');
});

test('cockpit opens with no study selected and persists panel sizes', () => {
  const cockpit = source('../../components/cockpit/Cockpit.tsx');
  assert.ok(cockpit.includes('useState<string | null>(null)'), 'study selection starts null');
  assert.ok(!cockpit.includes('visibleStudies[0]!.studyId'), 'no first-study auto-selection');
  assert.ok(cockpit.includes("from './layoutClasses.ts'"), 'panel contracts imported');
  assert.ok(cockpit.includes('parsePanelSizes'), 'stored sizes are validated on restore');
  assert.ok(cockpit.includes('PANEL_STORAGE_KEY'), 'versioned storage key reused');
  assert.ok(cockpit.includes('workspaceColumnTemplate'), 'CSS grid columns follow panel sizes');
  assert.ok(cockpit.includes('<Splitter'), 'panels render splitter handles');
  assert.ok(cockpit.includes('ODONTOGRAM_STRIP_CLASSES'), 'compact odontogram strip rendered');
  assert.ok(!cockpit.includes('direction="horizontal"'), 'no horizontal odontogram splitter');
  assert.ok(!cockpit.includes('panelSizes.odontogram'), 'odontogram size no longer persisted');
  assert.ok(cockpit.includes('Clinical radiograph viewport') || cockpit.includes('StudyViewport'), 'center viewport preserved');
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
    ['h-10', 'w-10', 'bg-white/10', 'hover:bg-white/20', 'focus-visible:ring-white/70'],
    ['ds-rim', 'border-clinical-rim', 'h-[34px]', 'w-[34px]', 'text-sm'],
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
  assertClasses(ODONTOGRAM_BAR_CLASSES, ['w-full', 'px-4'], ['p-3', 'sm:p-4', 'py-2']);
  assertClasses(ODONTOGRAM_STRIP_CLASSES, ['shrink-0', 'py-1.5', 'min-h-[96px]', 'max-h-28']);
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

test('scroll class contracts pin the compact odontogram strip', () => {
  assertClasses(ODONTOGRAM_STRIP_CLASSES, ['shrink-0', 'py-1.5', 'min-h-[96px]', 'max-h-28']);
  assertClasses(ODONTOGRAM_BAR_CLASSES, ['w-full', 'px-4']);
  assertClasses(
    ODONTOGRAM_PARTS_CLASSES,
    ['flex', 'w-full', 'flex-col', 'xl:flex-row', 'xl:items-center', 'xl:justify-between', 'xl:gap-6'],
    ['lg:grid-cols-[minmax(0,1fr)_auto_auto]'],
  );
  assertClasses(ODONTOGRAM_ARCH_CLASSES, ['w-full', 'xl:w-[52%]', 'min-w-0']);
  assertClasses(ODONTOGRAM_MATRIX_CLASSES, ['w-full', 'xl:w-[36%]', 'min-w-0']);
  assertClasses(ODONTOGRAM_DENTITION_CLASSES, ['w-full', 'xl:w-[12%]', 'min-w-0']);
  assertClasses(WORKSTATION_CLASSES, ['lg:min-h-0']);
  assertClasses(STUDY_VIEWPORT_EMPTY_CLASSES, ['lg:min-h-[340px]', 'lg:flex-1', 'lg:overflow-y-auto']);
  assertClasses(STUDY_VIEWPORT_CLASSES, ['lg:min-h-[340px]', 'lg:flex-1']);
  assertClasses(RADIOGRAPH_CARD_CLASSES, ['lg:min-h-0', 'lg:flex-1', 'lg:overflow-hidden']);
});

test('scroll class contracts isolate inspector scrolling without trapping mobile flow', () => {
  assertClasses(INSPECTOR_CLASSES, ['lg:h-full', 'lg:overflow-y-auto'], ['h-full', 'overflow-y-auto']);
});

function source(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

test('toolbar branding block removed so action buttons start at the left edge', () => {
  const toolbar = source('../../components/cockpit/Toolbar.tsx');
  assert.ok(!toolbar.includes('Clinical workstation'), 'workstation subtitle removed');
  assert.ok(
    !toolbar.includes('<span className="grid h-[34px] w-[34px]'),
    'DS icon block removed',
  );
  assert.ok(toolbar.includes('GROUPS.map'), 'action button groups still render');
});

test('radiograph viewport chrome removed from StudyGrid and StudyViewport', () => {
  const studyGrid = source('../../components/fmx/StudyGrid.tsx');
  assert.ok(!studyGrid.includes('Radiographs'), 'Radiographs header removed');
  assert.ok(
    !studyGrid.includes('ds-floating-label mt-1.5 truncate'),
    'per-tile position labels removed',
  );
  const viewport = source('../../components/cockpit/StudyViewport.tsx');
  assert.ok(!viewport.includes('Double-click a radiograph to edit'), 'footer hint removed');
});

test('Recent History search input removed, header shows total count', () => {
  const history = source('../../components/cockpit/PatientStudyTree.tsx');
  assert.ok(
    !history.includes('Search Patient ID, Last Name, First Name'),
    'history search input removed',
  );
  assert.ok(history.includes('Historial Reciente ('), 'header shows total patient count');
});
