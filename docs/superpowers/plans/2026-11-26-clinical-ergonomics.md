# DS Viewer clinical ergonomics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the desktop cockpit the DS Viewer command structure: top menu bar, grouped 40–44 px toolbar, compact three-part odontogram, and fully numbered empty study-template slots.

**Architecture:** Keep one pure command registry in `Toolbar.actions.ts`; the menu bar, toolbar and cockpit all consume it. Render with hand-rolled accessible Tailwind components (no new dependencies) and keep all inspectable logic in `.ts` modules so Node's built-in test runner can pin it. Preserve the viewport-locked shell and local fixture read-only rules.

**Tech Stack:** Next.js 15, React 19, TypeScript, Tailwind 3.4, Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-11-26-clinical-ergonomics-design.md`

## Global Constraints

- Zero new dependencies; no shadcn/Radix, no service-worker changes.
- Tests use Node built-ins only, `.ts` files only, no third-party packages; `npm test` and `npx tsc --noEmit` must pass from `web/`.
- Menu items are always visible; menu clicks on unavailable commands surface a status banner containing `not available in web viewer`.
- Local fixture mode disables backend/destructive commands: `new-study`, `edit-patient`, `delete`, `delete-image`, and the four capture commands in the toolbar. `import` and `export` are browser-only and enabled in both modes.
- Tooth storage stays 33-char Universal `TLocation`; CH/FDI are display-only; 21-char deciduous values remain verbatim/read-only.
- Below `lg`, document flow and drawers are unchanged.
- Work only in `C:\opencode\DS-Viewer`; `C:\opencode\DS Viewer` is read-only.

## Review Focus

- Desktop menu click on a hardware/patient command → the status banner says `not available in web viewer`; pinned by `statusMessageFor` tests in Task 1.
- No radiograph selected → Edit/Delete Image disabled on the toolbar and Export/Import show a status banner; pinned by Task 1 disabled tests and Task 4 export tests.
- 18-slot FMX / 20-slot grid with missing JPEGs → all numbered template slots remain visible; pinned by Task 6 merge tests.
- Long history tree with view toggles → shell stays viewport-locked and panes toggle without trapping scroll; pinned by Task 3 `workspaceClasses` tests.
- Import preview → no database write, read-only editor; pinned by Task 4 `importExport` tests and Task 4 read-only `EditorDrawer` prop contract.

---

### Task 1: Command registry, menu inventory and status text

**Files:**
- Commit: `docs/superpowers/specs/2026-11-26-clinical-ergonomics-design.md` and this plan
- Modify: `web/src/components/cockpit/Toolbar.actions.ts`
- Modify: `web/src/components/cockpit/Toolbar.actions.test.ts`
- Create: `web/src/components/cockpit/MenuBar.commands.ts`
- Create: `web/src/components/cockpit/MenuBar.commands.test.ts`
- Modify: `web/package.json`

**Interfaces:**
- Produces: `ToolbarAction.group: 'patient' | 'viewing' | 'capture' | 'menu-only'`; `toolbarActions(mode: CockpitMode, hasImage: boolean): ToolbarAction[]` (toolbar groups only, ordered); `allCommands(mode: CockpitMode, hasImage: boolean): ToolbarAction[]` (all groups, registry order); `statusMessageFor(id: string, mode: CockpitMode, hasImage: boolean): string` (`''` for implemented commands).
- Produces: `MENUS: ReadonlyArray<{ label: string; items: ReadonlyArray<{ label: string; actionId: string; section?: 'Options' }> }>` with exact labels from the spec.
- Consumes: `CockpitMode` from `Toolbar.actions.ts`.

- [ ] **Step 1: Commit the approved spec and plan**

Run from repo root: `git add docs/superpowers/specs/2026-11-26-clinical-ergonomics-design.md docs/superpowers/plans/2026-11-26-clinical-ergonomics.md && git commit -m "Document clinical ergonomics design"`.

- [ ] **Step 2: Write failing command tests**

In `Toolbar.actions.test.ts`, replace the twelve-ID expectation with the exact ordered toolbar IDs from the design (`new-study`, `delete`, `search`, `edit-patient`, `flip-order`, `tile-grid`, `slideshow`, `edit-image`, `delete-image`, `import`, `export`, `refresh`, `capture-camera`, `capture-sensor`, `capture-twain`, `capture-panorama`, `print`). Assert local-disabled IDs are `new-study`, `edit-patient`, `delete`, `delete-image`, `capture-camera`, `capture-sensor`, `capture-twain`, `capture-panorama`; assert `import` and `export` are enabled in local mode; assert `statusMessageFor('capture-sensor', 'local', true)` and `statusMessageFor('help-about', 'local', true)` contain `not available in web viewer`.

In `MenuBar.commands.test.ts`, assert `MENUS.map(menu => menu.label)` equals `['Operation','Image Operation','Image Source','View','Tools','Help']`; assert every `item.actionId` exists in `allCommands('remote', true)`; assert the exact labels `New Patient / Study`, `Search Patient`, `Edit Patient`, `Delete Patient`, `Intraoral X-Ray Sensor`, `Video Camera`, `SCAN`, `Panorama`, `Toggle Left Tree`, `Toggle ImageInfo`, `Toggle Odontogram`, `Reset View`, `Calibration`, `Notation Default`, `Theme`, `Shortcuts & Info`, `About DS Viewer` are present; assert the three Tools items have `section: 'Options'`.

- [ ] **Step 3: Verify the tests fail**

Run `npm test -- --test-name-pattern="command|menu"`. Expected: FAIL (missing IDs/exports).

- [ ] **Step 4: Implement the registry**

Extend `ToolbarAction` with `group`; add the new IDs with the exact menu labels and glyphs; keep `toolbarActions` returning patient/viewing/capture groups only; add `allCommands`, `statusMessageFor`, and `MenuBar.commands.ts`. Remove `import`/`export` from `LOCAL_DISABLED`, add the four capture IDs. Add both new test files to the `web/package.json` test script.

- [ ] **Step 5: Verify and commit**

Run `npm test` (all pass) and commit.

---

### Task 2: Menu bar and grouped toolbar

**Files:**
- Create: `web/src/components/cockpit/MenuBar.tsx`
- Create: `web/src/components/cockpit/theme.ts`
- Modify: `web/src/components/cockpit/Toolbar.tsx`
- Modify: `web/src/components/cockpit/ThemeToggle.tsx`
- Modify: `web/src/components/cockpit/layoutClasses.ts`
- Modify: `web/src/components/cockpit/layoutClasses.test.ts`

**Interfaces:**
- Consumes: `MENUS`, `allCommands`, `statusMessageFor`, `CockpitMode` from Task 1.
- Produces: `MenuBarProps = { mode: CockpitMode; hasImage: boolean; onAction: (id: string) => void }`; `ToolbarProps` gains `searchRef: RefObject<HTMLInputElement | null>` (React 19 type).
- Produces: `toggleStoredTheme(): Theme` in `theme.ts`; `COCKPIT_MENUBAR_CLASSES`, `TOOLBAR_CLASSES`, `TOOLBAR_BUTTON_CLASSES`, `TOOLBAR_DIVIDER_CLASSES` in `layoutClasses.ts`.

- [ ] **Step 1: Write failing class-contract test**

Add to `layoutClasses.test.ts`: shell/menu classes include `shrink-0`; `TOOLBAR_CLASSES` includes `min-h-10`, `max-h-11`, `flex`; `TOOLBAR_BUTTON_CLASSES` includes `h-[34px]`, `w-[34px]`, `focus-visible:ring-2`; `TOOLBAR_DIVIDER_CLASSES` includes `w-px`.

- [ ] **Step 2: Verify it fails**

Run `node --test src/components/cockpit/layoutClasses.test.ts`. Expected: FAIL (missing exports).

- [ ] **Step 3: Add the constants and `theme.ts`**

`TOOLBAR_CLASSES` = `ds-glass flex min-h-10 max-h-11 items-center rounded-2xl px-3 py-1.5`; button base keeps existing hover/disabled tokens plus `h-[34px] w-[34px]`. `theme.ts` exports `Theme`, `applyTheme`, and `toggleStoredTheme` using the `ds-viewer-theme` localStorage key; DOM access guarded so Node can import the module.

- [ ] **Step 4: Build `MenuBar`**

Buttons for each menu with `aria-haspopup="menu"` and `aria-expanded`; open menu is `role="menu"` with `role="menuitem"` buttons; close on Escape, outside pointerdown, or another menu button; Tools `section: 'Options'` items are rendered flat under a visible `Options` label. Menu items stay clickable when disabled, with `aria-disabled` and the action title; clicking calls `onAction(item.actionId)`.

- [ ] **Step 5: Upgrade `Toolbar` and `ThemeToggle`**

Render three action groups with dividers using `toolbarActions(mode, hasImage)`, 34×34 buttons with `title` tooltips, accept `searchRef` instead of creating one, keep the search input and sync banner. `ThemeToggle` delegates to `toggleStoredTheme()`.

- [ ] **Step 6: Verify and commit**

Run `npm test` and `npx tsc --noEmit`; commit.

---

### Task 3: View toggles, flip order and tile grid

**Files:**
- Modify: `web/src/components/cockpit/patientTree.ts`
- Modify: `web/src/components/cockpit/patientTree.test.ts`
- Modify: `web/src/components/cockpit/PatientStudyTree.tsx`
- Modify: `web/src/components/cockpit/layoutClasses.ts`
- Modify: `web/src/components/cockpit/layoutClasses.test.ts`
- Modify: `web/src/components/fmx/StudyGrid.tsx`
- Modify: `web/src/components/cockpit/StudyViewport.tsx`
- Modify: `web/src/components/cockpit/Cockpit.tsx`

**Interfaces:**
- Consumes: `MENUS` action IDs `toggle-left`, `toggle-right`, `toggle-odontogram`, `reset-view`, `flip-order`, `tile-grid` from Task 1; `MenuBarProps`, `ToolbarProps` from Task 2.
- Produces: `buildPatientTree(studies: readonly ClinicStudy[], fixtureStudyIds: readonly string[], reverseOrder?: boolean): PatientGroup[]`; `PatientStudyTreeProps.reverseOrder?: boolean`; `workspaceClasses(leftVisible: boolean, rightVisible: boolean): string`; `StudyGridProps.tileLayout?: boolean`; `StudyViewportProps.tileLayout?: boolean`.

- [ ] **Step 1: Write failing tests**

In `patientTree.test.ts`, assert that `buildPatientTree(studies, [], true).map(group => group.key)` reverses the default order. In `layoutClasses.test.ts`, assert `workspaceClasses(true, true)` contains `lg:grid-cols-[15rem_minmax(0,1fr)_18rem]`, `(false, true)` contains `lg:grid-cols-[minmax(0,1fr)_18rem]`, `(true, false)` contains `lg:grid-cols-[15rem_minmax(0,1fr)]`, `(false, false)` contains `lg:grid-cols-[minmax(0,1fr)]`, and every variant contains `lg:flex-1` and `lg:min-h-0`.

- [ ] **Step 2: Verify they fail**

Run `node --test src/components/cockpit/patientTree.test.ts src/components/cockpit/layoutClasses.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the pure changes**

Add the optional `reverseOrder` argument to `buildPatientTree` (negate both group and study comparators); thread `reverseOrder` through `PatientStudyTree`. Add four literal `workspaceClasses` strings to `layoutClasses.ts` (Tailwind needs full literals). Add `tileLayout` to `StudyGrid` (grid `gap-2` and tile `aspect-square` when true, otherwise existing `gap-3`/`aspect-[4/3]`) and pass it through `StudyViewport`.

- [ ] **Step 4: Wire cockpit state**

In `Cockpit`, add `leftVisible`, `rightVisible`, `odontogramVisible`, `reverseOrder`, `tiled` (all default true/true/true/false/false). Handle the six action IDs; `reset-view` restores defaults, closes drawers and stops the slideshow. Apply `workspaceClasses(...)` to the grid, conditionally render the left/right panes and odontogram, pass `reverseOrder` to `PatientStudyTree` and `tileLayout` to `StudyViewport`. Keep drawer behaviour unchanged.

- [ ] **Step 5: Verify and commit**

Run `npm test`, `npx tsc --noEmit`; commit.

---

### Task 4: Browser import/export and read-only preview

**Files:**
- Create: `web/src/components/cockpit/importExport.ts`
- Create: `web/src/components/cockpit/importExport.test.ts`
- Modify: `web/src/components/cockpit/Cockpit.tsx`
- Modify: `web/src/components/cockpit/EditorDrawer.tsx`
- Modify: `web/package.json`

**Interfaces:**
- Consumes: `ClinicImage` from `../../lib/ds-viewer/types.ts`; `ToolbarAction` IDs `import`, `export` from Task 1; `EditorDrawer` from existing code.
- Produces: `exportFileName(image: ClinicImage): string`; `canExport(image: ClinicImage | null): boolean`; `downloadRadiograph(image: ClinicImage): boolean`; `EditorDrawerProps.readOnly?: boolean`.

- [ ] **Step 1: Write failing tests**

In `importExport.test.ts`, assert `exportFileName` returns `10-311-2561.jpg` for storagePath `10/311/10-311-2561.jpg`, `radiograph-image-7.jpg` when storagePath is empty and `imageId` is `image-7`, and `canExport(null)` / `canExport({ ...image, publicUrl: null })` are false. Build the image fixture inline with the existing `ClinicImage` shape.

- [ ] **Step 2: Verify it fails**

Run `node --test src/components/cockpit/importExport.test.ts`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement the pure/file helpers**

`exportFileName` uses the storage path basename with a fallback; `canExport` requires a non-null URL; `downloadRadiograph` creates an `<a download>` with the URL/filename and clicks it, returning `false` when DOM APIs are unavailable or the image cannot be exported.

- [ ] **Step 4: Wire the cockpit**

Cockpit handles `export` via `downloadRadiograph(activeImage)` plus status banner on failure; handles `import` by opening a hidden `<input type="file" accept="image/*">` (focused search is unaffected). On file selection with an active image, create a blob URL and open `EditorDrawer` with a shallow image override (`publicUrl` = blob URL), `readOnly=true`, and revoke the previous blob URL on replace/close. Without a selection, show the status banner.

- [ ] **Step 5: Make the editor preview read-only**

Add `readOnly?: boolean` to `EditorDrawerProps`; when true, `persist()` is never called, `onChange` is a no-op, and the footer reads `Preview only — not saved`. Normal editor behaviour is unchanged.

- [ ] **Step 6: Verify, add the test to `package.json`, and commit**

Run `npm test`, `npx tsc --noEmit`; commit.

---

### Task 5: Compact three-part odontogram

**Files:**
- Create: `web/src/components/cockpit/odontogramGrid.ts`
- Create: `web/src/components/cockpit/odontogramGrid.test.ts`
- Modify: `web/src/components/cockpit/OdontogramBar.tsx`
- Modify: `web/src/components/cockpit/layoutClasses.ts`
- Modify: `web/src/components/cockpit/layoutClasses.test.ts`
- Modify: `web/package.json`

**Interfaces:**
- Consumes: `formatTooth`, `ToothNotation` from `../../lib/ds-viewer/notation.ts`; `ODONTOGRAM_QUADRANTS` from `odontogramQuadrants.ts`; `decodeTLocation`/`encodeTLocation` from `tlocation.ts`.
- Produces: `quadrantLabels(notation: ToothNotation): { ur: string[]; ul: string[]; lr: string[]; ll: string[] }` (screen order: right quadrants reversed, left quadrants forward); `toothShape(universal: number): 'incisor' | 'canine' | 'premolar' | 'molar'`; `ODONTOGRAM_BAR_CLASSES` and `ODONTOGRAM_PARTS_CLASSES` in `layoutClasses.ts`.

- [ ] **Step 1: Write failing tests**

In `odontogramGrid.test.ts`, assert CH rows are `ur: 8..1`, `ul: 1..8`, `lr: 8..1`, `ll: 1..8`; assert FDI `ur` starts `18` and ends `11`, `ul` starts `21` and ends `28`; assert Universal `ur` starts `8` and ends `1`; assert `toothShape(1/3/4/6)` is `incisor/canine/premolar/molar`. In `layoutClasses.test.ts`, assert `ODONTOGRAM_BAR_CLASSES` includes `shrink-0`, `p-2`, `sm:p-3`, and `ODONTOGRAM_PARTS_CLASSES` includes `lg:grid-cols-[minmax(0,1fr)_auto_auto]`.

- [ ] **Step 2: Verify they fail**

Run `node --test src/components/cockpit/odontogramGrid.test.ts src/components/cockpit/layoutClasses.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the pure modules**

`quadrantLabels` maps each quadrant's Universal teeth through `formatTooth`, reversing right-side arrays; `toothShape` derives from the within-quadrant index (1–2 incisor, 3 canine, 4–5 premolar, 6–8 molar). Add the two class constants.

- [ ] **Step 4: Rebuild `OdontogramBar`**

Render three parts inside `ODONTOGRAM_PARTS_CLASSES`: (1) one inline SVG with 32 `<g role="button" tabIndex={0}>` tooth silhouettes (upper/lower arches mirrored), click/Enter/Space calls the existing `toggle(tooth)`, selected teeth get accent fill and glow; (2) `R`/`L` side markers, centre crosshair and four label rows from `quadrantLabels(notation)` with clickable slot pills that call `toggle` using the underlying Universal tooth; (3) two real radio inputs for Permanent/Deciduous. Keep the read-only raw-value banner for `legacy-deciduous` and never invent deciduous teeth.

- [ ] **Step 5: Verify, add the test to `package.json`, and commit**

Run `npm test`, `npx tsc --noEmit`; commit.

---

### Task 6: Full empty template slots in StudyGrid

**Files:**
- Modify: `web/src/components/fmx/StudyGrid.slots.ts`
- Modify: `web/src/components/fmx/StudyGrid.test.ts`
- Modify: `web/src/components/fmx/StudyGrid.tsx`
- Modify: `web/package.json` only if a new test file is created (reuse `StudyGrid.test.ts` here)

**Interfaces:**
- Consumes: `LayoutDefinition`, `groupBySlot` from `layouts.ts`; `ImageSlotGroup` from `StudyGrid.slots.ts`.
- Produces: `templateSlots(layout: LayoutDefinition): number[]`; `mergeTemplateSlots(layout: LayoutDefinition, grouped: readonly ImageSlotGroup[]): ImageSlotGroup[]`.

- [ ] **Step 1: Write failing tests**

In `StudyGrid.test.ts`, assert `templateSlots(resolveLayout(18))` is `[0..17]`, `templateSlots(resolveLayout(20))` is `[0..19]`, and `templateSlots(resolveLayout(7))` is `[]`; assert `mergeTemplateSlots(resolveLayout(18), getSlotImages([image({ iArrayPos: 27 })], 18))` has 19 entries with the extra slot last, and that a merged 18-slot layout with only two images still has 18 entries whose first has `images.length === 0`.

- [ ] **Step 2: Verify they fail**

Run `node --test src/components/fmx/StudyGrid.test.ts`. Expected: FAIL (missing exports).

- [ ] **Step 3: Implement the merge helpers**

`templateSlots` returns indices for exact layouts only; `mergeTemplateSlots` starts with template indices, overlays grouped image slots (including out-of-template indices appended in ascending order), and returns stable ascending entries with empty `images` for gaps.

- [ ] **Step 4: Render placeholders**

In `StudyGrid`, replace `slots` with `mergeTemplateSlots(layout, getSlotImages(...))`; the header count uses the merged length; empty slots render a numbered tile labelled `slot + 1` with caption `Empty slot` and no selection button. Preserve retake badges and image selection for non-empty slots, and the `tileLayout` prop from Task 3.

- [ ] **Step 5: Verify and commit**

Run `npm test`, `npx tsc --noEmit`; commit.

---

### Task 7: Browser verification and push

**Files:**
- None required beyond fixes found during verification.

- [ ] **Step 1: Browser check**

At a desktop viewport, confirm the six menus open and all items are visible, a capture command shows the `not available in web viewer` banner, view toggles hide/show panes, Reset View restores them, the toolbar buttons are 40–44 px with 34×34 icons, the odontogram arch/grid/radios render in one short row, an 18-slot study shows numbered empty tiles, Export downloads the active JPEG, and Import opens a file picker. At a narrow viewport, confirm document flow and drawers still work.

- [ ] **Step 2: Final verification**

Run `npm test`, `npx tsc --noEmit`, and `npm run build` from `web/`; fix any failures before continuing.

- [ ] **Step 3: Push**

Run `git push origin main`, then `git fetch origin` and verify `git rev-parse HEAD` equals `git rev-parse origin/main`. Report the pushed commit hash.
