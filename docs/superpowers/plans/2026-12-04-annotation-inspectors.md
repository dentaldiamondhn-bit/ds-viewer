# Bidirectional Text & Length Annotation Inspectors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the floating Text and Length cards into full bidirectional annotation inspectors — scrollable label list with inline edit/delete, per-ruler Highlighter, and selection sync between radiograph and cards.

**Architecture:** `selectedTextId` / `selectedRulerId` lift from `XrayCanvas` internal state into `EditorDrawer` as controlled props (optional, with local-state fallback so the read-only study page compiles unchanged). All annotation mutations flow through the existing `onChange` → `pushHistory()` so Undo/Redo works for free; selection is UI state never snapshotted.

**Tech Stack:** Next.js / React 19 / TypeScript / Tailwind, node:test with source-assert tests.

**Spec:** `docs/superpowers/plans/2026-12-04-annotation-inspectors.md` design section (this file) — decisions from brainstorming: (Q1) Highlighter toggle flips the *selected* ruler live and doubles as the default for new rulers; (Q2) inline edit reuses the card's existing Size/Color rows instead of duplicating controls; (Q3) canvas hit-testing only in the annotation's own tool mode (Text labels → text mode; rulers → ruler/calibrate mode).

## Global Constraints
- Retain dark-mode glassmorphism styling (`ds-glass ds-rim backdrop-blur bg-black/60 border-white/20`).
- `0` writes/subscriptions to Supabase `patients`; `0` usable `SUPABASE_SERVICE_ROLE_KEY` references.
- `XrayCanvas` is shared with the read-only study page — every new prop optional with sensible fallback.
- Tests are source-assert style: `readFileSync` the component and assert exact substrings.
- Gate runs sequentially in `web/`: `npm.cmd test` → `npx.cmd tsc --noEmit` → `npm.cmd run build`.
- Never commit `web/tsconfig.json`.
- PowerShell: no `&&`/`grep` — use `;` / `Select-String`. Baseline: 339 tests passing.

## Review Focus
- **Legacy persisted rulers** (no `highlighter` key) must render as non-highlighted and survive `parseAnnotations` — pinned by Task 1's `annotations.ts` assert (`value.highlighter === undefined ||`).
- **Read-only study page** (`studies/[studyId]/page.tsx`) mounts `XrayCanvas` without the new props — must keep compiling and behaving as today (local fallback selection) — pinned by Task 2's `tsc --noEmit` gate and fallback-state assert.
- **Ruler click must not start a measurement** when within 8px of an existing line (and a click *far* from lines must still measure) — pinned by Task 2 asserts on the hit-test-before-measure ordering.
- **mm readout / endpoint tags stay crisp on highlighter rulers** (`globalAlpha` restored to 1 before labels) — pinned by Task 2's restore assert.
- **Deps-array drift:** the overlay effect gains `selectedRulerId`; two existing asserts pin the deps tail (`StudyGrid.test.ts:382`, `imageFilters.test.ts:430`) and must be updated in the same step, not weakened.

---

### Task 1: `RulerLine.highlighter` schema

**Files:**
- Modify: `web/src/lib/ds-viewer/types.ts:36-47`
- Modify: `web/src/lib/ds-viewer/annotations.ts:20-34`
- Test: `web/src/lib/ds-viewer/imageFilters.test.ts`

**Interfaces:**
- Produces: `RulerLine.highlighter?: boolean` (absent on legacy; readers default `false`); `isRulerLine` accepts `undefined | boolean`.

- [ ] **Step 1: Write the failing test** — append to `imageFilters.test.ts`:
```ts
test('RulerLine schema carries an optional highlighter flag', () => {
  const types = readFileSync(new URL('./types.ts', import.meta.url), 'utf8');
  const annotations = readFileSync(new URL('./annotations.ts', import.meta.url), 'utf8');
  assert.ok(types.includes('highlighter?: boolean'), 'RulerLine has optional highlighter');
  assert.ok(
    annotations.includes('value.highlighter === undefined || typeof value.highlighter === \'boolean\''),
    'isRulerLine accepts absent or boolean highlighter',
  );
});
```
- [ ] **Step 2: Run and confirm FAIL** — `node --test src/lib/ds-viewer/imageFilters.test.ts` → `highlighter?: boolean` missing.
- [ ] **Step 3: Implement** — in `types.ts` `RulerLine`, after `strokeWidth?`, add the doc-commented `highlighter?: boolean` copied from `DrawingStroke` (types.ts:68-70). In `annotations.ts` `isRulerLine`, extend the optional-fields chain with `(value.highlighter === undefined || typeof value.highlighter === 'boolean')`.
- [ ] **Step 4: Run and confirm PASS** — same command.
- [ ] **Step 5: Commit** — `git add web/src/lib/ds-viewer/types.ts web/src/lib/ds-viewer/annotations.ts web/src/lib/ds-viewer/imageFilters.test.ts; git commit -m "RulerLine: optional highlighter flag in schema and validator"`

### Task 2: XrayCanvas — controlled selection, ruler hit-test, highlighter render

**Files:**
- Modify: `web/src/components/editor/XrayCanvas.tsx` (props 28-118, state ~262, overlay effect 545-767, pointer handlers 900-1060, root div ~1090)
- Test: `web/src/lib/ds-viewer/imageFilters.test.ts`, `web/src/components/fmx/StudyGrid.test.ts:382`

**Interfaces:**
- Consumes: `RulerLine.highlighter` (Task 1).
- Produces (all optional props): `selectedTextId?: string | null`, `selectedRulerId?: string | null`, `onSelectText?: (id: string | null) => void`, `onSelectRuler?: (id: string | null) => void`, `onRequestTextEdit?: (id: string) => void`, `rulerHighlighter?: boolean`. Helper `hitTestRuler(clientX, clientY): string | null` (point-to-segment ≤ 8 stage px, returns ruler id). Double-click handler `handleDoubleClick`.

- [ ] **Step 1: Write the failing tests** — append to `imageFilters.test.ts`:
```ts
test('XrayCanvas: bidirectional selection, ruler hit-test and highlighter rendering', () => {
  const src = readFileSync(new URL('../../components/editor/XrayCanvas.tsx', import.meta.url), 'utf8');
  const has = (s: string) => assert.ok(src.includes(s), `should contain: ${s}`);
  has('selectedTextId?: string | null');
  has('selectedRulerId?: string | null');
  has('onSelectText?:');
  has('onSelectRuler?:');
  has('onRequestTextEdit?:');
  has('rulerHighlighter?: boolean');
  has('function hitTestRuler(');
  has('onRequestTextEdit?.(');
  has('line.highlighter');
  has('rulerHighlighter');            // committed onto new rulers
  has('onDoubleClick');
  // highlighter segment keeps labels crisp: alpha restored before mm/tags
  has('context2d.globalAlpha = 1;');
  // local fallback so the read-only page keeps working
  has('selectedTextIdProp ??');
  has('selectedRulerIdProp ??');
});
```
Also update the two pinned deps-array asserts (same step):
- `StudyGrid.test.ts:382` and `imageFilters.test.ts:430`: `'annotations.mmPerPixel, zoom, selectedTextId, textDragPos]'` → `'annotations.mmPerPixel, zoom, selectedTextId, textDragPos, selectedRulerId]'`.

- [ ] **Step 2: Run and confirm FAIL** — targeted `node --test` → new asserts missing; leave old asserts failing only if the deps edit is done in Step 3 together.
- [ ] **Step 3: Implement**
  1. Props: add the six optional props above to `XrayCanvasProps` (grouped, doc-commented: "controlled selection from EditorDrawer; local fallback for the read-only study page").
  2. State: destructure the new props with a rename — `selectedTextId: selectedTextIdProp`, `selectedRulerId: selectedRulerIdProp` — so the existing local state keeps its name; effective values `const selectedTextId = selectedTextIdProp ?? selectedTextIdState;` / `const selectedRulerId = selectedRulerIdProp ?? selectedRulerIdState;` (rename the two existing state vars to `...State`, setters unchanged: `setSelectedTextId`, `setSelectedRulerId`). Wrappers `function selectText(id: string | null) { setSelectedTextId(id); onSelectText?.(id); }` and `function selectRuler(id: string | null) { setSelectedRulerId(id); onSelectRuler?.(id); }` — replace internal `setSelectedTextId(` call sites (~954, 966, 1194) with `selectText(`.
  3. `hitTestRuler(event: { clientX: number; clientY: number }): string | null` — locate stage point, map each `annotations.rulerLines` endpoint through `stageOf`, point-to-segment distance ≤ 8, return the nearest hit id.
  4. `handlePointerDown` ruler/calibrate branch (before `dragRef.current = { kind: 'measure', start }` at line ~1002): `const rulerHit = hitTestRuler(event); if (rulerHit) { selectRuler(rulerHit); return; } selectRuler(null);` then fall through to measurement.
  5. `handleDoubleClick` on the root stage div: only when `mode === 'text'` and ready — `hitTestText` (retype its param to `{ clientX: number; clientY: number }`), on hit `selectText(hit.id); onRequestTextEdit?.(hit.id);`.
  6. Ruler commit (~line 1039 `const line: RulerLine = {...}`): add `highlighter: rulerHighlighter ?? false`.
  7. Overlay ruler loop (~569): when `line.highlighter`, stroke the segment via `strokeInk(line.strokeWidth ?? 2, true)` **before** the crisp pass, then `context2d.globalAlpha = 1; context2d.lineWidth = line.strokeWidth ?? 2;` before `drawStage`'s labels — simplest: split `drawStage` so the segment stroke honors highlighter and the mm/tag text always draws at alpha 1. Add dashed selection: after the segment, if `selectedRulerId === line.id`, `save(); setLineDash([4, 3]); strokeStyle = '#38bdf8'; lineWidth = (line.strokeWidth ?? 2) + 2; stroke(); restore();` drawn before labels.
  8. Mode-watch effect: additionally call `selectRuler(null)` when leaving ruler/calibrate (text path already resets via `selectText(null)` — change existing `setSelectedTextId(null)` there to `selectText(null)`).
  9. Deps: append `, selectedRulerId` to the overlay effect deps; update both pinned asserts from Step 1.
- [ ] **Step 4: Run and confirm PASS** — `node --test src/lib/ds-viewer/imageFilters.test.ts src/components/fmx/StudyGrid.test.ts` → all pass; then `npx.cmd tsc --noEmit` → 0 (read-only page untouched).
- [ ] **Step 5: Commit** — `git add web/src/components/editor/XrayCanvas.tsx web/src/lib/ds-viewer/imageFilters.test.ts web/src/components/fmx/StudyGrid.test.ts; git commit -m "XrayCanvas: controlled text/ruler selection, ruler hit-test select, highlighter segment rendering"`

### Task 3: EditorDrawer — lifted selection wiring, cleanup, scroll-into-view

**Files:**
- Modify: `web/src/components/cockpit/EditorDrawer.tsx` (state ~183-190, `<XrayCanvas>` 968-1030)
- Test: `web/src/components/fmx/StudyGrid.test.ts`

**Interfaces:**
- Consumes: Task 2's six props.
- Produces: drawer state `selectedTextId`, `selectedRulerId`, `editingTextId`, `rulerHighlighter`; row-ref maps `textRowRefs` / `rulerRowRefs` (`useRef<Map<string, HTMLDivElement>>(new Map())`) consumed by Tasks 4-5; `selectTextFromCard(id)` helper.

- [ ] **Step 1: Write the failing test** — append to `StudyGrid.test.ts`:
```ts
test('EditorDrawer lifts text/ruler selection into XrayCanvas', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(drawer.includes('const [selectedTextId, setSelectedTextId] = useState<string | null>(null);'));
  assert.ok(drawer.includes('const [selectedRulerId, setSelectedRulerId] = useState<string | null>(null);'));
  assert.ok(drawer.includes('const [editingTextId, setEditingTextId] = useState<string | null>(null);'));
  assert.ok(drawer.includes('const [rulerHighlighter, setRulerHighlighter] = useState(false);'));
  assert.ok(drawer.includes('selectedTextId={selectedTextId}'));
  assert.ok(drawer.includes('selectedRulerId={selectedRulerId}'));
  assert.ok(drawer.includes('onSelectText={setSelectedTextId}'));
  assert.ok(drawer.includes('onSelectRuler={setSelectedRulerId}'));
  assert.ok(drawer.includes('onRequestTextEdit={'));
  assert.ok(drawer.includes('rulerHighlighter={rulerHighlighter}'));
  assert.ok(drawer.includes("editorMode !== 'text'"), 'clears text selection/editing off text mode');
  assert.ok(drawer.includes('.scrollIntoView({ block: \'nearest\' })'));
});
```
- [ ] **Step 2: Run and confirm FAIL.**
- [ ] **Step 3: Implement** — add the four state hooks; add a `useEffect` on `editorMode` clearing `editingTextId` + `selectedTextId` when mode ≠ `'text'` and `selectedRulerId` when mode ∉ `{'ruler','calibrate'}`; add scroll effects for both ids via the ref maps; pass the six props at `<XrayCanvas>` (line 968 block).
- [ ] **Step 4: Run and confirm PASS** — targeted StudyGrid run.
- [ ] **Step 5: Commit** — `...; git commit -m "EditorDrawer: lift text/ruler selection state and wire into XrayCanvas"`

### Task 4: Text card — Placed Labels list, inline edit, live Size/Color

**Files:**
- Modify: `web/src/components/cockpit/EditorDrawer.tsx` (Text card 1180-1278, Size 1234-1254, Color 1256-1276, state ~185-190, `addCenteredText` 499)
- Test: `web/src/components/fmx/StudyGrid.test.ts`

**Interfaces:**
- Consumes: Task 3 state/refs/`selectTextFromCard`.
- Produces: `activeTextId = editingTextId ?? selectedTextId` (drives dual-purpose Size/Color); row-ref registration `ref={el => { if (el) textRowRefs.current.set(item.id, el); else textRowRefs.current.delete(item.id); }}`.

- [ ] **Step 1: Write the failing test** — append:
```ts
test('Text card renders a Placed Labels list with inline edit and delete', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(drawer.includes('Placed Labels'));
  assert.ok(drawer.includes('max-h-48 overflow-y-auto space-y-1.5'));
  assert.ok(drawer.includes('No labels yet'));
  assert.ok(drawer.includes('style={{ backgroundColor: item.color }}'), 'color dot');
  assert.ok(drawer.includes('{item.fontSize}px'), 'font-size badge');
  assert.ok(drawer.includes('aria-label={`Edit label ${item.text}`}'));
  assert.ok(drawer.includes('aria-label={`Delete label ${item.text}`}'));
  assert.ok(drawer.includes('ring-1 ring-sky-400 bg-sky-500/15'), 'selected row highlight');
  assert.ok(drawer.includes('setEditingTextId(item.id)'));
  assert.ok(drawer.includes('setEditingTextId(null)'), 'Save clears editing');
  assert.ok(drawer.includes("event.key === 'Escape'"), 'Escape cancels inline edit');
  // dual-purpose Size/Color: active label updated through onChange
  assert.ok(drawer.includes('activeTextId'));
  assert.ok(drawer.includes('texts: annotations.texts.map('));
});
```
- [ ] **Step 2: Run and confirm FAIL.**
- [ ] **Step 3: Implement** — after the Color swatches block (line ~1276, before the card's closing `</div>`):
  - `Placed Labels` section: header span, `max-h-48 overflow-y-auto space-y-1.5` list; empty → `No labels yet`; each row = clickable div (row click → `selectTextFromCard(item.id)` + `setTextFontSize(item.fontSize)` + `setTextColor(item.color)`) with ref registration, selected class `ring-1 ring-sky-400 bg-sky-500/15` when `selectedTextId === item.id`, containing color dot, truncated text, `{item.fontSize}px` badge, `✎` (`setEditingTextId(item.id)`), `×` (`onChange` filtering that id; clear `editingTextId`/selection if it matched).
  - When `editingTextId === item.id`: replace row body with `<input value={item.text} …>` + Save button (`onChange` updating `text`, then `setEditingTextId(null)`); input `onKeyDown`: Enter → same save; Escape → `setEditingTextId(null)`.
  - Dual-purpose Size/Color: `const activeTextId = editingTextId ?? selectedTextId;` — Size button onClick: `setTextFontSize(size); if (activeTextId) onChange({...annotations, texts: annotations.texts.map(t => t.id === activeTextId ? {...t, fontSize: size} : t)});` — Color swatch onClick: same pattern with `color: swatch.value`. `aria-pressed` reads `activeTextId ? label.fontSize === size : textFontSize === size` (mirror for color).
- [ ] **Step 4: Run and confirm PASS** — targeted StudyGrid run; `npx.cmd tsc --noEmit` → 0.
- [ ] **Step 5: Commit** — `...; git commit -m "Text card: Placed Labels list with inline edit, delete and live Size/Color sync"`

### Task 5: Length card — Highlighter toggle + measurement-row selection

**Files:**
- Modify: `web/src/components/cockpit/EditorDrawer.tsx` (Length card 1280-1396)
- Test: `web/src/components/fmx/StudyGrid.test.ts`

**Interfaces:**
- Consumes: Task 3 `selectedRulerId`/`setSelectedRulerId`/`rulerRowRefs`; Task 1 `RulerLine.highlighter`.

- [ ] **Step 1: Write the failing test** — append:
```ts
test('Length card has Highlighter toggle and selectable measurement rows', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(drawer.includes('Highlighter: {'), 'full-width toggle label');
  assert.ok(drawer.includes('setRulerHighlighter(on => !on)'));
  assert.ok(drawer.includes('aria-pressed={'), 'toggle exposes pressed state');
  // selected-ruler branch: flipping updates that ruler via onChange
  assert.ok(drawer.includes('highlighter: next'));
  assert.ok(drawer.includes('rulerRowRefs'));
  assert.ok(drawer.includes('setSelectedRulerId(line.id)'), 'row click selects');
  assert.ok(drawer.includes('ring-1 ring-sky-400 bg-sky-500/15'), 'selected row highlight');
});
```
- [ ] **Step 2: Run and confirm FAIL.**
- [ ] **Step 3: Implement** — between the Color swatches and the measurement log:
  - `const activeRuler = annotations.rulerLines.find(l => l.id === selectedRulerId) ?? null;`
  - Full-width toggle button styled exactly like the Draw card's (EditorDrawer:1151-1161): `aria-pressed={activeRuler ? (activeRuler.highlighter ?? false) : rulerHighlighter}`, label `Highlighter: {…? 'On' : 'Off'}`; onClick computes `const next = !(activeRuler ? (activeRuler.highlighter ?? false) : rulerHighlighter); setRulerHighlighter(next); if (activeRuler) onChange({...annotations, rulerLines: annotations.rulerLines.map(l => l.id === activeRuler.id ? {...l, highlighter: next} : l)});`
  - Measurement row: make the row div clickable → `setSelectedRulerId(line.id)` + ref registration into `rulerRowRefs`, selected class `ring-1 ring-sky-400 bg-sky-500/15`; existing `×` delete additionally clears `selectedRulerId` when it deleting the selected line.
- [ ] **Step 4: Run and confirm PASS** — targeted StudyGrid run; `npx.cmd tsc --noEmit` → 0.
- [ ] **Step 5: Commit** — `...; git commit -m "Length card: Highlighter toggle bound to selected ruler plus measurement-row selection"`

### Task 6: Docs, full gate, commit, push

**Files:**
- Modify: `docs/UI_AND_MENU_PHASE_PLAN.md` (Phase 10 table, new row `10.19`)

- [ ] **Step 1: Audits** — in `web/`: count `.from('patients')` (expect 0) and `SUPABASE_SERVICE_ROLE_KEY` (expect 2, both inside `assert.doesNotMatch` guards).
- [ ] **Step 2: Sequential gate** — `npm.cmd test` (expect 339+ new = all pass), `npx.cmd tsc --noEmit` (0), `npm.cmd run build` (0), run one after another, each must exit 0 before the next.
- [ ] **Step 3: Docs row `10.19`** — one table row summarizing: Placed Labels list (dot/text/badge/Edit/Delete, inline edit via ✎ or canvas double-click, Enter/Save/Escape), dual-purpose Size/Color syncing to `editingTextId ?? selectedTextId`, `highlighter?: boolean` schema + Length toggle (selected ruler live + new-ruler default) + translucent `alpha 0.35 / 3× / round` segment with crisp labels, lifted `selectedTextId`/`selectedRulerId` with `scrollIntoView({block:'nearest'})`, ruler hit-test (≤8 stage px) selecting instead of measuring, dashed sky selection on both annotation kinds. Files column: `types.ts`, `annotations.ts`, `XrayCanvas.tsx`, `EditorDrawer.tsx`. Tests column: new asserts in `StudyGrid.test.ts` + `imageFilters.test.ts`, gate numbers, audit counts.
- [ ] **Step 4: Commit in-scope files only** — `git add docs/UI_AND_MENU_PHASE_PLAN.md web/src/lib/ds-viewer/types.ts web/src/lib/ds-viewer/annotations.ts web/src/lib/ds-viewer/imageFilters.test.ts web/src/components/editor/XrayCanvas.tsx web/src/components/cockpit/EditorDrawer.tsx web/src/components/fmx/StudyGrid.test.ts` (**NOT** `web/tsconfig.json`); `git commit -m "X-ray editor: bidirectional Text/Length annotation inspectors — Placed Labels list, inline edit, ruler highlighter, cross-panel selection sync"`; `git push origin main`.
