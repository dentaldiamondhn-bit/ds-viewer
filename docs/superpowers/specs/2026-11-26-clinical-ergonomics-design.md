# DS Viewer clinical ergonomics design

## Intent

The desktop cockpit should read and behave like the clinical DS Viewer workstation: a real application menu at the top, a grouped full-height action toolbar beneath it, a compact odontogram that gives the radiograph matrix more room, and a study grid whose empty template slots are visible rather than silently collapsed. The existing viewport-locked, offline-first PWA behaviour must survive unchanged.

## Goals

1. Add a top menu bar above the toolbar with exactly these menus and visible items:
   - Operation: New Patient / Study, Search Patient, Edit Patient, Delete Patient
   - Image Operation: Tile Grid, Play Slideshow, Edit Image, Delete Image, Import, Export, Pretreatment, Filter Presets
   - Image Source: Intraoral X-Ray Sensor, Video Camera, SCAN, Panorama
   - View: Toggle Left Tree, Toggle ImageInfo, Toggle Odontogram, Reset View
   - Tools: Options (Calibration, Notation Default, Theme)
   - Help: Shortcuts & Info, About DS Viewer
2. Rebuild the toolbar as a 40–44 px tall grouped bar with 34×34 px icon buttons, vertical dividers, hover tooltips, and correct disabled states. Groups: Patient/Study, Viewing & Editor, Capture & Output.
3. Rebuild `OdontogramBar` as a shorter horizontal three-part bar: 32-tooth upper/lower SVG arch with clickable highlighted teeth, an `R`/`L` crosshair quadrant grid whose labels follow CH/FDI/Universal, and a Permanent/Deciduous radio pair.
4. Render every exact-layout template slot in `StudyGrid`, numbered 1..20 for 4×5 and 1..18 for FMX (and 1..N for the other exact layouts), with crisp numbered placeholders for empty slots.
5. Verify with Node built-in tests, `npm test`, `npx tsc --noEmit`, commit and push.

## Non-goals

- No hardware capture integration, TWAIN driver, or patient CRUD backend.
- No Radix/shadcn or any other new dependency.
- No change to authentication, storage keys, RLS, tooth bitstring format, or deciduous read-only handling.
- No change to mobile/tablet drawers or document flow below `lg`.
- No persistent import into the local database; import is a transient browser preview.

## Constraints

- `Toolbar.actions.ts` remains the single command registry shared by menu and toolbar; tests use Node built-ins, `.ts` files only.
- Local fixture mode stays read-only for backend/destructive actions. Browser-only Export/Import work in both modes.
- The cockpit shell is `lg:h-dvh` + `lg:overflow-hidden`; every new fixed region must keep the `min-h-0` flex chain intact.
- Tooth storage remains the 33-char Universal `TLocation`; CH/FDI are display-only; the 21-char deciduous string stays verbatim/read-only.
- Tailwind content scanning covers `src/components/**/*.{ts,tsx}`, so full class strings in `.ts` constants are generated.

## Approaches considered

1. **Hand-rolled accessible Tailwind menus + pure command registry (chosen).** Buttons with `aria-haspopup`/`aria-expanded`, `role="menu"`/`menuitem`, Escape/outside-click close, and literal Tailwind classes. No dependencies; all command structure and status text is pure and Node-testable. Matches the project's existing style.
2. **shadcn/ui + Radix dropdown menus.** Better free keyboard semantics, but adds dependencies and a generated component layer to a deliberately dependency-light offline PWA.
3. **Native `<details>`/`<summary>` menus.** Zero JavaScript but poor focus management and no consistent dismissal; weaker for clinical keyboard use.

## Decisions

### Command model

- Extend `ToolbarAction` with a `group` (`patient`, `viewing`, `capture`, or `menu-only`) and keep one ordered registry.
- Toolbar IDs, in order: `new-study`, `delete`, `search`, `edit-patient`, `flip-order`; `tile-grid`, `slideshow`, `edit-image`, `delete-image`, `import`, `export`, `refresh`; `capture-camera`, `capture-sensor`, `capture-twain`, `capture-panorama`, `print`.
- Menu-only IDs: `pretreatment`, `filter-presets`, `capture-scan`, `toggle-left`, `toggle-right`, `toggle-odontogram`, `reset-view`, `options-calibration`, `options-notation`, `options-theme`, `help-shortcuts`, `help-about`. `New Patient / Study` is one item with that exact label mapped to `new-study`; `Delete Patient` keeps that exact label mapped to `delete`. `Tools → Options` is a flat, labelled group inside the Tools dropdown — not a nested submenu — containing Calibration, Notation Default and Theme.
- Menu items stay visible even when their command is unavailable. Toolbar buttons use real `disabled`; menu items remain clickable so the status banner explains why, with `aria-disabled` and a title for local-mode restrictions.
- `statusMessageFor(id, mode, hasImage)` in `Toolbar.actions.ts` returns the banner text. Capture, patient CRUD, pretreatment/filter presets and help commands end with the exact phrase `not available in web viewer`; local-read-only commands also mention `local fixture mode`.
- Implemented commands: `search` focuses search; `slideshow`, `edit-image`, `print`, `refresh` use existing cockpit state; `tile-grid` toggles a denser radiograph grid (smaller aspect and tighter gap) and `Reset View` turns it off; `flip-order` reverses the Recent History patient/study order via an optional `reverseOrder` argument to `buildPatientTree`, with no persistence; `toggle-*` and `reset-view` change pane visibility; `options-notation` cycles the notation; `options-theme` toggles the stored theme through a shared helper used by `ThemeToggle`; `options-calibration` opens the editor; `import`/`export` are browser-only file operations.

### Import and export

- Export: `<a download>` on the active image's URL, with a filename derived from the storage path basename (fallback `radiograph-<imageId>.jpg`); status banner when nothing is selected or the row has no JPEG.
- Import: `<input type="file" accept="image/*">`. With an active study/image, the chosen file becomes a blob URL preview in the existing `EditorDrawer` (by passing a shallow image override with `publicUrl` set); without a selection, show the status banner. `EditorDrawer` gains a `readOnly` preview mode that suppresses every `persist()` call and shows a “Preview only — not saved” footer. Revoke the previous blob URL when replaced or closed. No database write.

### Odontogram

- New pure module `odontogramGrid.ts` builds quadrant label rows from `formatTooth` so CH renders `8 7 6 5 4 3 2 1 | 1 2 3 4 5 6 7 8` per arch, while FDI/Universal derive their own sequences from the same Universal teeth (UR, UL, LR, LL via `ODONTOGRAM_QUADRANTS`).
- SVG arch: 32 simplified tooth silhouettes (incisor, canine, premolar, molar shapes, mirrored per side and arch) inside one `<svg>` with one `<g>` per tooth; each is a focusable button-like `<g role="button" tabIndex={0}>` that calls the existing `toggle(tooth)` on click and Enter/Space. Selected teeth use the accent fill and glow.
- Right section uses two real radio inputs (`Permanent`, `Deciduous`) bound to the existing `Dentition` choice; deciduous remains read-only with the raw-value banner and no invented teeth.
- The bar is `shrink-0` with reduced padding and a three-column desktop grid (`arch | grid | radios`); below `lg` the sections wrap.

### Study grid slots

- Pure helper in `StudyGrid.slots.ts` returns template slot indices `0..layout.slots-1` for exact layouts and nothing for responsive layouts.
- Merge template slots with grouped image slots; images whose `iArrayPos` lies outside the template are appended after it so legacy rows stay visible. Empty slots render a numbered placeholder tile (`1`..`N`, caption `Empty slot`). The header count reflects the merged slot count.

### View toggles

- `layoutClasses.ts` exports literal class strings for the four left/right visibility combinations so Tailwind sees them; `COCKPIT_WORKSPACE_CLASSES` remains the default two-pane form.
- Left/right wrappers and the odontogram render conditionally; drawers keep their own behaviour. Reset View restores both panes plus the odontogram, closes drawers and stops the slideshow.

## Visual sketch

```
┌ Operation ─ Image Operation ─ Image Source ─ View ─ Tools ─ Help ───────────┐
│ DS [+ - ⌕ ✎ ⇅] │ [▦ ▶ ◈ ⊖ ⇧ ⇩ ↻] │ [◉ ▣ TW ▤ ⎙]   [search] [theme]        │ 40–44px
└──────────────────────────────────────────────────────────────────────────────┘
┌ Odontogram ──────────────────────────────────────────────────────────────────┐
│  upper arch 🦷🦷🦷…        R 8 7 6 5 4 3 2 1 │ 1 2 3 4 5 6 7 8 L    ● Permanent │
│  lower arch 🦷🦷🦷…        ─────────── crosshair ──────────          ○ Deciduous │
└──────────────────────────────────────────────────────────────────────────────┘
┌ Radiographs ─────────────────────────────────────────────────────────────────┐
│ [1 image] [2] [3 …]      empty numbered slots keep the 4×5 / 18-slot template │
└──────────────────────────────────────────────────────────────────────────────┘
```

## Left to the builder

- Exact tooltip strings, glyph choices, and pixel-level spacing follow the existing clinical token system; no further product decisions are open.
- Test placement follows the current convention: pure logic tests beside the module, added to the `web/package.json` test script.
