# Draggable Floating Tool Cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Consolidate Magnifier card into EditorDrawer and make all four floating tool cards (Magnifier, Draw, Text, Length) freely draggable inside the center canvas stage via a shared `DraggableFloatingCard` wrapper.

**Architecture:** Move Magnifier card JSX from XrayCanvas → EditorDrawer; create internal `DraggableFloatingCard` component with pointer-capture drag, stage-bounds clamping, header grab handle with grip indicator, close-button stopPropagation, and auto-reset to `{x:12,y:12}` on close/reopen or header double-click. Wrap all four cards. Keep loupe lens rendering in XrayCanvas. All XrayCanvas magnifier props unchanged for read-only study page compatibility.

**Tech Stack:** React 19 / TypeScript / Tailwind, node:test with source-assert tests.

**Spec:** `docs/superpowers/specs/2026-12-04-draggable-floating-cards-design.md`

## Global Constraints
- Retain dark-mode glassmorphism (`ds-glass ds-rim backdrop-blur bg-black/60 border-white/20`).
- `0` writes/subscriptions to Supabase `patients`; `0` usable `SUPABASE_SERVICE_ROLE_KEY` refs.
- XrayCanvas shared with read-only study page — all magnifier props remain optional with defaults.
- Tests are source-assert style: `readFileSync` component and assert exact substrings.
- Gate runs sequentially in `web/`: `npm.cmd test` → `npx.cmd tsc --noEmit` → `npm.cmd run build`.
- Never commit `web/tsconfig.json`.
- PowerShell: no `&&`/`grep` — use `;` / `Select-String`. Baseline: 344 tests passing.

## Review Focus
- **Stage container ref** must point to the active pane's wrapper (not the whole document) so clamping uses correct bounds in split views — pinned by Task 2 clamping asserts.
- **Close button `stopPropagation`** on all four cards must prevent drag initiation — pinned by Task 2 close-button asserts.
- **Header double-click reset** to `{x:12,y:12}` works even after drag — pinned by Task 2 double-click assert.
- **Loupe lens in XrayCanvas** still renders correctly after Magnifier card removal — pinned by Task 1 `tsc` and existing loupe tests.
- **Read-only study page** compiles and runs without Magnifier card in XrayCanvas — pinned by `tsc --noEmit` and study page props unchanged.

---

### Task 1: Remove Magnifier card from XrayCanvas, keep loupe lens

**Files:**
- Modify: `web/src/components/editor/XrayCanvas.tsx` (remove Magnifier card JSX ~1427-1465, keep `magnifierPos` tracking + loupe compositing)
- Test: `web/src/lib/ds-viewer/imageFilters.test.ts`

**Interfaces:**
- Consumes: none (removal only)
- Produces: XrayCanvas no longer renders Magnifier card; still receives `magnifierActive`, `magnifierRate`, `magnifierArea`, `onMagnifierToggle`, `onMagnifierRateChange`, `onMagnifierAreaChange` props for loupe lens.

- [ ] **Step 1: Write the failing test** — append to `imageFilters.test.ts`:
```ts
test('XrayCanvas no longer renders Magnifier settings card', () => {
  const src = readFileSync(new URL('../../components/editor/XrayCanvas.tsx', import.meta.url), 'utf8');
  assert.ok(!src.includes('aria-label="Magnifier settings"'), 'Magnifier card removed from XrayCanvas');
  assert.ok(!src.includes('aria-label="Close Magnifier"'), 'Close button removed from XrayCanvas');
  // Loupe lens rendering remains
  assert.ok(src.includes('magnifierPos'), 'Loupe lens position state retained');
  assert.ok(src.includes('loupeCanvasRef'), 'Loupe canvas ref retained');
  assert.ok(src.includes('magnifierActive'), 'magnifierActive prop still used for lens');
});
```

- [ ] **Step 2: Run and confirm FAIL** — `node --test src/lib/ds-viewer/imageFilters.test.ts` → Magnifier card still present.

- [ ] **Step 3: Implement** — in `XrayCanvas.tsx`:
  1. Remove the `{magnifierActive && ( ... )}` JSX block (lines ~1427-1465) that renders the Magnifier settings card.
  2. Keep all loupe lens logic: `magnifierPos` state, `loupeCanvasRef`, `locateStage` in `handlePointerMove`, the effect that composites the loupe lens onto `loupeCanvasRef` (the `useEffect` with deps `[magnifierActive, magnifierPos, magnifierRate, lensPx, ...]`).
  3. Keep all magnifier props in `XrayCanvasProps` (they're used by the loupe lens and passed from EditorDrawer/study page).

- [ ] **Step 4: Run and confirm PASS** — same command; then `npx.cmd tsc --noEmit` → 0.

- [ ] **Step 5: Commit** — `git add web/src/components/editor/XrayCanvas.tsx web/src/lib/ds-viewer/imageFilters.test.ts; git commit -m "XrayCanvas: remove Magnifier settings card (moved to EditorDrawer), keep loupe lens"`

### Task 2: DraggableFloatingCard wrapper in EditorDrawer

**Files:**
- Modify: `web/src/components/cockpit/EditorDrawer.tsx` (add `DraggableFloatingCard` component, stage container ref, card position state)
- Test: `web/src/components/fmx/StudyGrid.test.ts`

**Interfaces:**
- Consumes: `DraggableFloatingCard` signature (see below).
- Produces: `DraggableFloatingCard` component with props:
```ts
interface DraggableFloatingCardProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  id: string; // unique key for position state
  initialPos?: { x: number; y: number };
}
```
  State: `cardPositions: Record<string, { x: number; y: number }>` (default `{x:12,y:12}` per card).
  Ref: `stageContainerRef: RefObject<HTMLDivElement | null>` (points to active pane wrapper).

- [ ] **Step 1: Write the failing test** — append to `StudyGrid.test.ts`:
```ts
test('DraggableFloatingCard wrapper exists with drag handle, clamp, close stopPropagation, reset', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  const has = (s: string) => assert.ok(drawer.includes(s), `should contain: ${s}`);
  has('function DraggableFloatingCard(');
  has('cardPositions');
  has('stageContainerRef');
  has('cursor-grab');
  has('active:cursor-grabbing');
  has('select-none');
  has('⋮⋮'); // grip indicator
  has('setPointerCapture');
  has('onPointerDown={e => e.stopPropagation()}'); // on card container
  has('onPointerDown={e => { e.stopPropagation();'); // on close button
  has('getBoundingClientRect'); // stage rect for clamping
  has('Math.max(0, stageRect.width - cardRect.width)'); // x clamp
  has('Math.max(0, stageRect.height - cardRect.height)'); // y clamp
  has('initialPos={{ x: 12, y: 12 }}'); // default position
  has('ondblclick'); // header double-click reset
  // Used by all four cards
  has('<DraggableFloatingCard'); // at least 4 usages
});
```

- [ ] **Step 2: Run and confirm FAIL** — `node --test src/components/fmx/StudyGrid.test.ts` → wrapper not found.

- [ ] **Step 3: Implement** — in `EditorDrawer.tsx`:
  1. Add `const [cardPositions, setCardPositions] = useState<Record<string, {x:number,y:number}>>({});`
  2. Add `const stageContainerRef = useRef<HTMLDivElement>(null);` (attach to the active pane's wrapper div).
  3. Create `DraggableFloatingCard` component inside `EditorDrawer` (or just above it):
     - Props: `isOpen`, `onClose`, `title`, `children`, `id`, `initialPos={{x:12,y:12}}`
     - Internal: `const pos = cardPositions[id] ?? initialPos;`
     - Header bar: `onPointerDown` handler:
       - `e.stopPropagation()`
       - `e.currentTarget.setPointerCapture(e.pointerId)`
       - Record `dragStart = { x: e.clientX - pos.x, y: e.clientY - pos.y }`
       - Set `draggingId = id`
     - `onPointerMove` on document (or use `useEffect` with `pointermove` listener on `stageContainerRef.current`):
       - If `draggingId === id`, compute new `x = e.clientX - dragStart.x`, `y = e.clientY - dragStart.y`
       - Get `stageRect = stageContainerRef.current?.getBoundingClientRect()`, `cardRect = cardRef.current?.getBoundingClientRect()`
       - Clamp: `x = Math.max(0, Math.min(x, Math.max(0, stageRect.width - cardRect.width)))`, same for `y`
       - `setCardPositions(prev => ({...prev, [id]: {x,y}}))`
     - `onPointerUp` / `onPointerCancel`: clear `draggingId`, release pointer capture.
     - Card container: `onPointerDown={e => e.stopPropagation()}` (prevents canvas tools).
     - Close button: `onPointerDown={e => e.stopPropagation()}` then `onClose()`.
     - Header double-click: `onDoubleClick={() => setCardPositions(prev => ({...prev, [id]: initialPos}))}`
     - Grip indicator: `<span className="select-none text-clinical-muted">⋮⋮</span>` next to title.
     - Render: `absolute` at `left: ${pos.x}px`, `top: ${pos.y}px`, `z-[60]`, with `ref` for card rect.
  4. Reset position when card closes: in `onClose` handler passed to each card, also `setCardPositions(prev => ({...prev, [id]: initialPos}))`.
  5. Wrap all four cards:
     - Magnifier: `isOpen={magnifierActive}`, `onClose={() => { setMagnifierActive(false); setCardPositions(...) }}`
     - Draw: `isOpen={editorMode === 'draw'}`, `onClose={() => setEditorMode('pan')}`
     - Text: `isOpen={editorMode === 'text'}`, `onClose={() => setEditorMode('pan')}`
     - Length: `isOpen={editorMode === 'ruler' || editorMode === 'calibrate'}`, `onClose={() => setEditorMode('pan')}`
  6. Attach `stageContainerRef` to the active pane's wrapper (the div that contains XrayCanvas).

- [ ] **Step 4: Run and confirm PASS** — `node --test src/components/fmx/StudyGrid.test.ts`; `npx.cmd tsc --noEmit` → 0.

- [ ] **Step 5: Commit** — `git add web/src/components/cockpit/EditorDrawer.tsx web/src/components/fmx/StudyGrid.test.ts; git commit -m "EditorDrawer: DraggableFloatingCard wrapper for Magnifier, Draw, Text, Length cards"`

### Task 3: Add Magnifier card to EditorDrawer (using DraggableFloatingCard)

**Files:**
- Modify: `web/src/components/cockpit/EditorDrawer.tsx` (add Magnifier card JSX inside DraggableFloatingCard)
- Test: `web/src/components/fmx/StudyGrid.test.ts` (assert Magnifier card rendered in EditorDrawer)

**Interfaces:**
- Consumes: Task 2's `DraggableFloatingCard`, `magnifierActive`, `magnifierRate`, `magnifierArea`, `setMagnifierActive`, `setMagnifierRate`, `setMagnifierArea`.

- [ ] **Step 1: Write the failing test** — append to `StudyGrid.test.ts`:
```ts
test('Magnifier card rendered in EditorDrawer via DraggableFloatingCard', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  assert.ok(drawer.includes('Magnifier'), 'Magnifier title present');
  assert.ok(drawer.includes('magnifierRate'), 'Rate select present');
  assert.ok(drawer.includes('magnifierArea'), 'Area select present');
  assert.ok(drawer.includes('onMagnifierToggle'), 'Toggle prop passed');
  assert.ok(drawer.includes('DraggableFloatingCard'), 'Wrapped in draggable card');
  assert.ok(drawer.includes('isOpen={magnifierActive}'), 'Controlled by magnifierActive');
});
```

- [ ] **Step 2: Run and confirm FAIL** — Magnifier card not in EditorDrawer.

- [ ] **Step 3: Implement** — in `EditorDrawer.tsx`, add Magnifier card JSX (moved from XrayCanvas) wrapped in `<DraggableFloatingCard>`:
```tsx
<DraggableFloatingCard
  id="magnifier"
  isOpen={magnifierActive}
  onClose={() => {
    setMagnifierActive(false);
    setCardPositions(prev => ({ ...prev, magnifier: { x: 12, y: 12 } }));
  }}
  title="Magnifier"
  initialPos={{ x: 12, y: 12 }}
>
  <div className="flex items-center gap-1">
    <select value={String(magnifierRate)} onChange={e => setMagnifierRate(e.target.value === '3' ? 3 : 2)} ...>
      <option value={2}>2.0×</option>
      <option value={3}>3.0×</option>
    </select>
    <select value={magnifierArea} onChange={e => setMagnifierArea(e.target.value as 'small'|'medium'|'large')} ...>
      <option value="small">Small</option>
      <option value="medium">Medium</option>
      <option value="large">Large</option>
    </select>
  </div>
</DraggableFloatingCard>
```
  Place it in the JSX where the other floating cards render (near Draw/Text/Length cards).

- [ ] **Step 4: Run and confirm PASS** — `node --test src/components/fmx/StudyGrid.test.ts`; `npx.cmd tsc --noEmit` → 0.

- [ ] **Step 5: Commit** — `git add web/src/components/cockpit/EditorDrawer.tsx web/src/components/fmx/StudyGrid.test.ts; git commit -m "EditorDrawer: Magnifier card now rendered via DraggableFloatingCard"`

### Task 4: Wrap Draw, Text, Length cards with DraggableFloatingCard

**Files:**
- Modify: `web/src/components/cockpit/EditorDrawer.tsx` (replace absolute-positioned divs with DraggableFloatingCard)
- Test: `web/src/components/fmx/StudyGrid.test.ts` (assert all three wrapped)

**Interfaces:**
- Consumes: Task 2's `DraggableFloatingCard`.

- [ ] **Step 1: Write the failing test** — append to `StudyGrid.test.ts`:
```ts
test('Draw, Text, Length cards wrapped in DraggableFloatingCard', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  // Draw card
  assert.ok(drawer.includes('id="draw"'), 'Draw card has id');
  assert.ok(drawer.includes('isOpen={editorMode === \'draw\'}'), 'Draw controlled by mode');
  assert.ok(drawer.includes('onClose={() => setEditorMode(\'pan\')}'), 'Draw close returns to pan');
  // Text card
  assert.ok(drawer.includes('id="text"'), 'Text card has id');
  assert.ok(drawer.includes('isOpen={editorMode === \'text\'}'), 'Text controlled by mode');
  assert.ok(drawer.includes('onClose={() => setEditorMode(\'pan\')}'), 'Text close returns to pan');
  // Length card
  assert.ok(drawer.includes('id="length"'), 'Length card has id');
  assert.ok(drawer.includes('isOpen={editorMode === \'ruler\' || editorMode === \'calibrate\'}'), 'Length controlled by mode');
  assert.ok(drawer.includes('onClose={() => setEditorMode(\'pan\')}'), 'Length close returns to pan');
});
```

- [ ] **Step 2: Run and confirm FAIL** — cards still use absolute positioning.

- [ ] **Step 3: Implement** — replace each card's outer `div`:
  1. **Draw card** (lines ~1132-1227): replace the `absolute ...` div with `<DraggableFloatingCard id="draw" isOpen={editorMode === 'draw'} onClose={() => { setEditorMode('pan'); setCardPositions(prev => ({...prev, draw: {x:12,y:12}})); }} title="Draw" initialPos={{x:12,y:12}}>` ... content ... `</DraggableFloatingCard>`
  2. **Text card** (lines ~1234-1350): same pattern with `id="text"`, `isOpen={editorMode === 'text'}`.
  3. **Length card** (lines ~1477-1650): same pattern with `id="length"`, `isOpen={editorMode === 'ruler' || editorMode === 'calibrate'}`.
  4. Remove the `absolute`/`top-3`/`left-3`/`top-14` class logic from each card — `DraggableFloatingCard` handles positioning.

- [ ] **Step 4: Run and confirm PASS** — `node --test src/components/fmx/StudyGrid.test.ts`; `npx.cmd tsc --noEmit` → 0.

- [ ] **Step 5: Commit** — `git add web/src/components/cockpit/EditorDrawer.tsx web/src/components/fmx/StudyGrid.test.ts; git commit -m "EditorDrawer: Draw, Text, Length cards now draggable via DraggableFloatingCard"`

### Task 5: Stage container ref for clamping + cleanup

**Files:**
- Modify: `web/src/components/cockpit/EditorDrawer.tsx` (attach `stageContainerRef` to active pane wrapper)
- Test: `web/src/components/fmx/StudyGrid.test.ts` (assert ref attached)

**Interfaces:**
- Consumes: Task 2's `stageContainerRef`.

- [ ] **Step 1: Write the failing test** — append to `StudyGrid.test.ts`:
```ts
test('Stage container ref attached to active pane for drag clamping', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  assert.ok(drawer.includes('stageContainerRef'), 'Ref declared');
  assert.ok(drawer.includes('ref={stageContainerRef}'), 'Ref attached to pane wrapper');
});
```

- [ ] **Step 2: Run and confirm FAIL**.

- [ ] **Step 3: Implement** — find the active pane's wrapper div (the one that contains `<XrayCanvas>` in the partition grid) and add `ref={stageContainerRef}`. This is the element whose `getBoundingClientRect()` gives the stage bounds for clamping.

- [ ] **Step 4: Run and confirm PASS** — `node --test src/components/fmx/StudyGrid.test.ts`; `npx.cmd tsc --noEmit` → 0.

- [ ] **Step 5: Commit** — `git add web/src/components/cockpit/EditorDrawer.tsx web/src/components/fmx/StudyGrid.test.ts; git commit -m "EditorDrawer: stageContainerRef attached for drag clamping bounds"`

### Task 6: Full gate, docs, commit, push

**Files:**
- Modify: `docs/UI_AND_MENU_PHASE_PLAN.md` (Phase 10 row)
- Test: none new

- [ ] **Step 1: Audits** — in `web/`:
  ```powershell
  $p = (Get-ChildItem -Path src -Recurse -Include *.ts,*.tsx | Select-String -Pattern "\.from\('patients'\)").Count
  $s = (Get-ChildItem -Path src -Recurse -Include *.ts,*.tsx | Select-String -Pattern 'SUPABASE_SERVICE_ROLE_KEY').Count
  ```
  Expect `patients_writes=0`, `service_role_hits=2` (both `assert.doesNotMatch` guards).

- [ ] **Step 2: Sequential gate** — run one after another, each must exit 0:
  1. `npm.cmd test` (expect 344+ new = all pass)
  2. `npx.cmd tsc --noEmit` (0)
  3. `npm.cmd run build` (0)

- [ ] **Step 3: Docs row** — add Phase 10 row `10.19` (or next available):
  | 10.19 | Draggable floating tool cards: Magnifier card moved from XrayCanvas into EditorDrawer; all four cards (Magnifier, Draw, Text, Length) wrapped in shared `DraggableFloatingCard` component with header grab handle (`cursor-grab` + `⋮⋮` grip), pointer-capture drag (`setPointerCapture`), stage-bounds clamping (`x∈[0,stageW-cardW]`, `y∈[0,stageH-cardH]`), close-button `stopPropagation`, full-card `stopPropagation` (prevents canvas tool activation), default position `{x:12,y:12}` with reset on close/reopen and header double-click. Loupe lens rendering unchanged in XrayCanvas. Read-only study page compiles unchanged (XrayCanvas magnifier props preserved). | `web/src/components/cockpit/EditorDrawer.tsx`, `web/src/components/editor/XrayCanvas.tsx` | `0` writes to Supabase | New source asserts in `StudyGrid.test.ts` (DraggableFloatingCard wrapper, Magnifier in EditorDrawer, all four wrapped, stageContainerRef) + `imageFilters.test.ts` (Magnifier removed from XrayCanvas); gate: `npm.cmd test` 344+/344+, `npx.cmd tsc --noEmit` 0, `npm.cmd run build` 0, audits clean | [x] |

- [ ] **Step 4: Commit in-scope files only** —
  ```bash
  git add docs/UI_AND_MENU_PHASE_PLAN.md web/src/components/cockpit/EditorDrawer.tsx web/src/components/editor/XrayCanvas.tsx web/src/components/fmx/StudyGrid.test.ts web/src/lib/ds-viewer/imageFilters.test.ts
  git commit -m "X-ray editor: draggable floating tool cards (Magnifier, Draw, Text, Length) via shared DraggableFloatingCard wrapper"
  git push origin main
  ```
  (**NOT** `web/tsconfig.json`)
