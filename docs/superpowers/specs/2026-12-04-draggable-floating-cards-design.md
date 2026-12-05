# Draggable Floating Tool Cards Design

## Intent
Make all four floating glassmorphic tool cards (Magnifier, Draw, Text, Length) freely draggable inside the center canvas stage, sharing a single reusable draggable wrapper.

## Current State
- **Magnifier card**: renders inside `XrayCanvas.tsx` at `top-3 left-3`
- **Draw card**: renders in `EditorDrawer.tsx` at `top-3 left-3` (or `top-14` when loupe active), only when `editorMode === 'draw'`
- **Text card**: renders in `EditorDrawer.tsx` at `top-3 left-3`, only when `editorMode === 'text'`
- **Length card**: renders in `EditorDrawer.tsx` at `top-3 left-3` (or `top-14` when loupe active), only when `editorMode === 'ruler' || 'calibrate'`

All cards use `absolute` positioning with fixed `left-3 top-3` (or `top-14`).

## Approach
**Consolidate Magnifier into EditorDrawer** (user-approved):
1. Move Magnifier card JSX from `XrayCanvas.tsx` → `EditorDrawer.tsx`
2. Keep `magnifierActive`, `magnifierRate`, `magnifierArea` state in `EditorDrawer` (already there)
4. Pass these as props to `XrayCanvas` (already done — study page also passes them)
5. Remove Magnifier card from `XrayCanvas` but **keep the loupe lens rendering** (the `magnifierPos` tracking and canvas compositing)
6. Create `DraggableFloatingCard` wrapper component in `EditorDrawer.tsx`
7. Wrap all four cards with it

## DraggableFloatingCard Wrapper
```tsx
interface DraggableFloatingCardProps {
  children: React.ReactNode;
  title: string;
  onClose: () => void;
  initialPos?: { x: number; y: number }; // default { x: 12, y: 12 }
  id: string; // for ref map
}
```

**Behavior:**
- Default position: `{ x: 12, y: 12 }` inside the stage container
- Reset to default when card closes/reopens, or on header double-click
- Drag handle = header bar (`cursor-grab active:cursor-grabbing select-none`)
- Grip indicator `⋮⋮` next to title
- Close button `×` has `onPointerDown={e => e.stopPropagation()}` — never starts drag
- Smooth pointer capture: `onPointerDown` → `setPointerCapture`, record offset + stage rect
- `onPointerMove` → update position, clamp to stage bounds: `x ∈ [0, max(0, stageW - cardW)]`, `y ∈ [0, max(0, stageH - cardH)]`
- Entire card container has `onPointerDown={e => e.stopPropagation()}` so interactions inside never trigger canvas tools underneath

## Stage Container Reference
The cards render inside the center pane's stage container (the `div` that holds `XrayCanvas`). We need a ref to this container for clamping. The EditorDrawer already renders the partition grid; the active pane contains XrayCanvas. We'll add a `stageContainerRef` to the active pane's wrapper.

## Read-Only Study Page Compatibility
- `XrayCanvas` props `magnifierActive`, `magnifierRate`, `magnifierArea`, `onMagnifierToggle`, `onMagnifierRateChange`, `onMagnifierAreaChange` remain unchanged
- Study page continues passing its own state — no breaking change
- Loupe lens rendering stays in `XrayCanvas` (uses `magnifierPos`, `magnifierRate`, `magnifierArea`)

## Files to Modify
1. `web/src/components/editor/XrayCanvas.tsx` — remove Magnifier card JSX, keep loupe lens
2. `web/src/components/cockpit/EditorDrawer.tsx` — add `DraggableFloatingCard`, Magnifier card JSX, stage container ref, wrap all four cards
3. `web/src/components/fmx/StudyGrid.test.ts` — assertions for draggable wrapper
4. `docs/UI_AND_MENU_PHASE_PLAN.md` — Phase 10 row

## Non-Goals
- Persist card positions across sessions (not requested)
- Multi-monitor / split-pane awareness beyond stage clamping
- Keyboard-only drag (pointer only per spec)

## Anti-Goals
- Don't break read-only study page
- Don't add external dependencies
- Don't touch `web/tsconfig.json`
- Keep `0` Supabase `patients` writes, `0` usable `SUPABASE_SERVICE_ROLE_KEY` refs