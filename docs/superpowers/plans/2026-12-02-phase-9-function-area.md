# Phase 9 — Legacy `DSViewerImage` Editor Parity & Full Function Area

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix center canvas bottom gap, add full Legacy DSViewerImage Function Area (RGB Color Adjust, Bright/Contrast, 8 Image Process filters, 5 Simulation Diagnosis stamps), add top toolbar with Undo/Redo/Pan/Ruler/Calibrate/Rotate/Flip/Reset/Save, remove XrayCanvas internal header+footer, verify with tsc/test/build, commit & push.

**Tech Stack:** React (Next.js client component), Tailwind CSS, Canvas 2D API, Dexie IndexedDB, Supabase outbox, TypeScript.

**Spec:** `docs/UI_AND_MENU_PHASE_PLAN.md` Phase 9 section.

**Global Constraints:**
- Zero writes to Supabase `patients` table.
- Zero `SUPABASE_SERVICE_ROLE_KEY` in `web/`.
- TDD & clean build: `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build` all pass.
- Glassmorphism retained (`ds-glass`, `ds-rim`, `backdrop-blur`, `ring-white`, clinical color tokens).

**Review Focus:**
- Center canvas bottom gap: `w-full h-full flex-1 min-h-0 flex items-center justify-center bg-black rounded-xl overflow-hidden` must eliminate gap between canvas bottom edge and Function Area.
- Right pane Function Area: all 4 sections (RGB Color Adjust, Bright/Contrast/Gamma/F34-F38, 8 Image Process filters, 5 Simulation Diagnosis stamps).
- Top toolbar: Undo/Redo, Pan/Ruler/Calibrate, Rotate 90°, Flip Horizontal, Reset View, Save.
- Filters/annotations persistence: every slider/toggle/pin placement calls `onChange` → `persist` → Dexie + outbox.
- No remaining diagnostic `console.error`/`console.log` in `captureSync.ts`.

---
### Task 1: Strip `XrayCanvas.tsx` internal UI chrome

**Files:**
- Modify: `web/src/components/editor/XrayCanvas.tsx`

**Interfaces:**
- Consumes: `XrayCanvasProps` (brightness, contrast, gamma, clahe, sharpen, invert, zoom, pan, turns, mode, f34, f38, onModeChange, etc.)
- Produces: pure canvas component — `<section>` with `<canvas>` + measurement/annotation overlay only; no internal header/footer buttons.

- [ ] **Step 1: Write the failing test** — source-level assertion in `StudyGrid.test.ts` that `XrayCanvas.tsx` does not contain `Radiograph editor` header text, `Reset view`, `Clear rulers`, or bottom-bar controls inside the XrayCanvas component itself.

- [ ] **Step 2: Run test to verify it fails** — `npx.cmd test --filter=StudyGrid`
  Expected: FAIL because XrayCanvas.tsx still contains internal header/footer controls.

- [ ] **Step 3: Implement XrayCanvas.tsx pure canvas component** — remove internal header `<div className="flex flex-wrap...">`, remove bottom control bar (`<div className="mt-4 flex flex-wrap items-center gap-3">`), keep only canvas + overlay + image loading + filter application + pointer interaction.

- [ ] **Step 4: Run test to verify it passes** — `npm.cmd test --filter=StudyGrid`
  Expected: PASS

- [ ] **Step 5: Commit** `git add web/src/components/editor/XrayCanvas.tsx && git commit -m "feat: Phase 9 — XrayCanvas pure canvas, stripped internal UI chrome"`

---

### Task 2: Rewrite `EditorDrawer.tsx` as full 3-pane workstation

**Files:**
- Modify: `web/src/components/cockpit/EditorDrawer.tsx`

**Interfaces:**
- Consumes: `EditorDrawerProps` (image, studyImages, mode, onClose, onSaved, readOnly)
- Produces: 3-pane layout — left Photo List, center `w-full h-full flex-1 min-h-0 flex items-center justify-center bg-black rounded-xl overflow-hidden` canvas viewport filling bottom to top edge, right `w-80 min-w-80 min-h-0 h-full overflow-y-auto overflow-x-hidden pr-1 space-y-2.5` Function Area with 4 sections

- [ ] **Step 1: Add failing test** — source-level assertion in `StudyGrid.test.ts` that `EditorDrawer.tsx` contains:
  - `w-[95vw] max-w-[1440px] h-[90vh] max-h-[90vh] flex flex-col overflow-hidden`
  - `w-80 min-w-80 min-h-0 h-full overflow-y-auto overflow-x-hidden pr-1 space-y-2.5` right pane
  - Center canvas `w-full h-full flex-1 min-h-0 flex items-center justify-center bg-black rounded-xl overflow-hidden`
  - Top toolbar buttons: `Undo`, `Redo`, `Rotate 90°`, `Flip H`, `Reset view`, `Save`
  - Right pane sections: `Color Adjust` (Red/Green/Blue sliders), `Bright/Contrast` sliders, `F34/F38 Sensor Window`, `Image Process` with all 8 filter labels (`Smart contrast`, `Smart Sharpen`, `Negative`, `Colorize`, `Embossment`, `Normalize`, `Denoise`, `Soft`), `Simulation diagnosis` stamps (`Saprodontia`, `Root canal`, `Periodontal`, `Crown`, `Diagnosis`)
  - No bottom footer strip (`Preview only — not saved` / `Filters are transient`)

- [ ] **Step 2: Run test to verify it fails** — `npm.cmd test --filter=StudyGrid`
  Expected: FAIL because EditorDrawer.tsx still has bottom footer strip, old top toolbar (missing Undo/Redo/Flip/Save), right pane missing sections

- [ ] **Step 3: Implement EditorDrawer.tsx full workstation** — restructure JSX:
  - Top toolbar: Undo/Redo + View & Geometry (- 100% +, Rotate 90°, Flip Horizontal, Reset View) + Annotation & Measurement (Pan, Ruler, Angle, Calibrate, Clear Annotations) + Save
  - Left pane: Photo List thumbnails (existing)
  - Center pane: `w-full h-full flex-1 min-h-0 flex items-center justify-center bg-black rounded-xl overflow-hidden` wrapping XrayCanvas
  - Right pane: 4 sections — Color Adjust (Red/Green/Blue sliders with color dot badges + numeric readouts), Bright/Contrast/Gamma sliders, Image Process (8 filters grid), Simulation Diagnosis (5 stamp buttons)
  - Each control calls `onChange` → `persist` → Dexie + outbox

- [ ] **Step 4: Run test to verify it passes** — `npm.cmd test --filter=StudyGrid`
  Expected: PASS

- [ ] **Step 5: Commit** `git add web/src/components/cockpit/EditorDrawer.tsx && git commit -m "feat: Phase 9 — EditorDrawer 3-pane workstation with full Function Area"`

---

### Task 3: Add `node:test` assertions to `StudyGrid.test.ts`

**Files:**
- Modify: `web/src/components/fmx/StudyGrid.test.ts`

**Interfaces:**
- Consumes: existing test file (uses `test`, `assert`, `readFileSync`, `source()` helper)
- Produces: new test assertions in existing test file

- [ ] **Step 1: Add test assertions** — add to existing test file:
  ```ts
  test('radiograph tiles are centered with dark mount background', () => {
    const text = source('../../components/fmx/StudyGrid.tsx');
    assert.ok(text.includes('flex items-center justify-center w-full h-full outline-none'), 'tile button centers image');
    assert.ok(text.includes('max-h-full max-w-full w-auto h-auto object-contain'), 'image is centered in tile');
    assert.ok(text.includes('bg-neutral-950/90'), 'tile has dark background');
  });
  
  test('X-ray editor modal is wide three-pane workstation', () => {
    const text = source('../../components/cockpit/EditorDrawer.tsx');
    assert.ok(text.includes('w-[95vw] max-w-[1440px] h-[90vh] max-h-[90vh]'), 'modal is wide');
    assert.ok(text.includes('w-80 min-w-80 min-h-0 h-full overflow-y-auto overflow-x-hidden pr-1 space-y-2.5'), 'right pane Function Area');
    assert.ok(text.includes('w-full h-full flex-1 min-h-0 flex items-center justify-center bg-black rounded-xl overflow-hidden'), 'center canvas fills full height');
    assert.ok(text.includes('Red'), 'Color Adjust red slider present');
    assert.ok(text.includes('Green'), 'Color Adjust green slider present');
    assert.ok(text.includes('Blue'), 'Color Adjust blue slider present');
    assert.ok(text.includes('Contrast'), 'Bright/Contrast slider present');
    assert.ok(text.includes('Gamma'), 'Gamma slider present');
    assert.ok(text.includes('Smart contrast'), 'Smart contrast filter present');
    assert.ok(text.includes('Smart Sharpen'), 'Smart Sharpen filter present');
    assert.ok(text.includes('Negative'), 'Negative filter present');
    assert.ok(text.includes('Colorize'), 'Colorize filter present');
    assert.ok(text.includes('Embossment'), 'Embossment filter present');
    assert.ok(text.includes('Normalize'), 'Normalize filter present');
    assert.ok(text.includes('Denoise'), 'Denoise filter present');
    assert.ok(text.includes('Soft'), 'Soft filter present');
    assert.ok(text.includes('Saprodontia'), 'Saprodontia diagnosis stamp present');
    assert.ok(text.includes('Root canal'), 'Root canal diagnosis stamp present');
    assert.ok(text.includes('Periodontal'), 'Periodontal diagnosis stamp present');
    assert.ok(text.includes('Crown'), 'Crown diagnosis stamp present');
    assert.ok(text.includes('Diagnosis'), 'Diagnosis stamp present');
    assert.ok(text.includes('Pan'), 'Pan tool button present');
    assert.ok(text.includes('Ruler'), 'Ruler tool button present');
    assert.ok(text.includes('Calibrate'), 'Calibrate tool button present');
    assert.ok(text.includes('Save'), 'Save button present');
    assert.ok(text.includes('Reset Filters'), 'Reset filters button present');
    assert.ok(text.includes('overflow-y-auto overflow-x-hidden pr-1 space-y-2.5'), 'right pane is scrollable');
    assert.ok(!text.includes('Preview only — not saved'), 'no bottom footer strip');
  });
  ```

- [ ] **Step 2: Run test to verify it fails** — `npm.cmd test --filter=StudyGrid`
  Expected: FAIL because EditorDrawer.tsx/StudyGrid.tsx don't yet have all assertions satisfied

- [ ] **Step 3: Implement code changes** (Tasks 1-2 already implement)

- [ ] **Step 4: Run test to verify it passes** — `npm.cmd test --filter=StudyGrid`
  Expected: PASS

- [ ] **Step 5: Commit** `git add web/src/components/fmx/StudyGrid.test.ts && git commit -m "test: Phase 8/9 assertions for centered tiles, dark bg, 3-pane editor"`

---

### Task 4: `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build`

- [ ] **Step 1: Run `npx.cmd tsc --noEmit`**
  Expected: exit 0, no type errors

- [ ] **Step 2: Run `npm.cmd test`**
  Expected: all tests pass (282+ tests)

- [ ] **Step 3: Run `npm.cmd run build`**
  Expected: build succeeds, no errors

---

### Task 5: Commit and push to `origin/main`

- [ ] **Step 1: Commit** all changed files
- [ ] **Step 2: Push** `git push origin main`
- [ ] **Step 3: Update docs phase plan** — mark Phase 9 complete at `[██████████] 100%` in `docs/UI_AND_MENU_PHASE_PLAN.md`

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-12-02-phase-9-function-area.md`. Ready to execute Task 1.

**Next step:** Execute Task 1 — Strip `XrayCanvas.tsx` internal UI chrome.