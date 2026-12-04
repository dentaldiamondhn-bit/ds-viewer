# UI & Menu Phase Plan — DS Viewer web cockpit

**Target repo:** `C:\opencode\DS-Viewer` (`web/`)
**Read-only reference for original desktop behavior/presets:** `C:\DS Viewer`
**Auth + sync:** `createDentalClient()` + Clerk auth (anon key). Browser writes never touch `patients` and never use `SUPABASE_SERVICE_ROLE_KEY`.
**Aesthetic:** tinted glassmorphism retained everywhere (`ds-glass`, `ds-rim`, `backdrop-blur`, `border-white/10`, `ring-white`, clinical color tokens). No flat opaque boxes.

---

## 1. Overall & per-phase progress

| Phase | Name | Tasks | Progress bar | Status | Gate |
|---|---|---|---|---|---|
| 1 | Top Bar & Action Bar Polish | 6 | `[██████████] 100%` | done | gate passed |
| 2 | Operation Menu (New / Edit / Soft-Delete Study) | 5 | `[██████████] 100%` | done | gate passed |
| 3 | Image Operation Menu (Pretreatment & Filter Presets) | 4 | `[██████████] 100%` | done | gate passed |
| 4 | Image Source Menu (Video Camera & SCAN / Panorama) | 4 | `[██████████] 100%` | done | gate passed |
| 5 | Help Menu & Final Verification | 4 | `[██████████] 100%` | done | gate passed |
| 6 | Legacy Cockpit & Viewport Parity | 5 | `[██████████] 100%` | done | gate passed |
| 7 | Cockpit Viewport, FDI Default & Sensor Slot Parity | 6 | `[██████████] 100%` | done | gate passed |
| 8 | Radiograph Tile Centering & 3-Pane X-Ray Editor Layout | 6 | `[██████████] 100%` | done | gate passed |
| 9 | New Patient / Study Creation Pipeline Fix | 3 | `[██████████] 100%` | done | gate passed |
| 10 | Legacy `DSViewerImage` Editor Parity & Full Function Area | 10 | `[██████████] 100%` | done | gate passed |

Gate per phase: `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build` all pass in `web/`, plus `0` references to `SUPABASE_SERVICE_ROLE_KEY` and `0` `.from('patients')` writes in `web/src/**`.

---

## 2. Traceability matrices

### Phase 1 — Top Bar & Action Bar Polish

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 1.1 | Remove floating outbox overlay covering Recent History top-left | `web/src/components/cockpit/AuthenticatedCockpit.tsx` | — | remove `data-testid="capture-outbox-status"` float from top-left of history panel | [x] |
| 1.2 | Dock outbox badge into top-right status cluster next to sync pill + Light mode toggle | `web/src/components/cockpit/AuthenticatedCockpit.tsx` | — | badge renders in top-right; never overlaps panel/dropdown | [x] |
| 1.3 | `0 queued · 0 failed` renders compactly when no queue; highlight count + show **Retry sync** when `queued > 0` or `failed > 0` | `web/src/components/cockpit/AuthenticatedCockpit.tsx` | `syncOutbox` (Dexie) | counts derived from `useCaptureOutbox`; `Retry sync` disabled at zero | [x] |
| 1.4 | Resize toolbar icon buttons to compact `h-8 w-8` geometry with balanced padding | `web/src/components/cockpit/layoutClasses.ts` (`TOOLBAR_BUTTON_CLASSES`) | — | test asserts `h-8 w-8` present, no oversized classes | [x] |
| 1.5 | Remove duplicate magnifying glass button between `-` and pencil/annotation | `web/src/components/cockpit/Toolbar.actions.ts` (+ `Cockpit.tsx` handler) | — | `search` action no longer rendered as a toolbar icon button | [x] |
| 1.6 | Glassmorphism retained: badge + buttons keep `ds-glass`/`ds-rim`/`ring-white` tokens | `web/src/components/cockpit/AuthenticatedCockpit.tsx`, `layoutClasses.ts` | — | layout class test asserts glass tokens present | [x] |

### Phase 2 — Operation Menu (`New Patient / Study`, `Edit Patient / Study`, `Delete Study`)

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 2.1 | Add `new-study` command to toolbar + Operation menu; opens New Patient/Study modal | `web/src/components/cockpit/Toolbar.actions.ts`, `MenuBar.commands.ts`, `Cockpit.tsx` | writes only to `dental_studies` (via `legacy_patient_id`, `patient_no`, `patient_name`, `s_alignment`, `s_description`, `s_comments`, `is_deleted`) | modal opens; `remoteId` pending; zero `.from('patients')` | [x] |
| 2.2 | New Patient/Study modal: pick existing local patient OR enter `PatientNo`, `FirstName`, `LastName`, `SDescription`, `SAlignment` template; creates Dexie study (`remoteId` pending) + upserts `dental_studies` | new modal component + `db.ts` helper | `dental_studies` insert/upsert only; `patients` untouched | assert no `patients` write path invoked; study appears in Dexie | [x] |
| 2.3 | Edit Patient/Study modal: update `patientNo`, `patientName`, `sDescription`, `sComments`, `sAlignment` locally + `dental_studies` | new modal component + `db.ts`/`sync.ts` | `dental_studies` UPDATE only; `patients` untouched | assert updated fields persist in Dexie and Supabase table | [x] |
| 2.4 | Delete Study soft-delete: confirm dialog soft-deletes active study + images (`is_deleted = true`) locally + `dental_studies`/`dental_images` | `Cockpit.tsx` handler + `db.ts` helper | `dental_studies.is_deleted`, `dental_images.is_deleted`; never `patients` | assert soft-delete flag set; no delete from `patients` | [x] |
| 2.5 | Glassmorphism retained across all new modals | new modal components | — | test asserts `ds-glass`/`ds-rim` present on modal panels | [x] |
| 2.6 | `DentalSeriesSelector` split-pane picker replaces the `SAlignment` `<select>` in New/Edit Patient/Study; shows legacy series (`18`, `15`, `2 * 2`, `1 * 2`, `4 * 5`, `4 + 1`, `Edo-FMX`, `4-BWW`) with mount-diagram preview, keyboard `Up`/`Down` selection, and description auto-fill | `web/src/components/cockpit/DentalSeriesSelector.tsx`, `web/src/lib/ds-viewer/dentalSeries.ts`, `NewPatientStudyModal.tsx`, `EditPatientStudyModal.tsx` | `dental_studies.s_alignment` write only; `patients` untouched | selector exposes all 8 series; `findSeries` resolves each `SAlignment`; selection updates `SAlignment` + auto-fills description; zero `patients` writes | [x] |

### Phase 3 — Image Operation Menu (`Pretreatment` & `Filter Presets`)

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 3.1 | Map original `C:\DS Viewer` presets to viewport canvas filters: Original, Endo High-Contrast, Perio Bone Detail, Dentin/Caries, Invert, Sharpen | `web/src/components/editor/XrayCanvas.tsx` + `filters.ts` | `annotations_json` (`presets` array) on `dental_images` | each preset produces deterministic brightness/contrast/gamma/clahe/sharpen/invert values | [x] |
| 3.2 | Non-destructive real-time filter application on radiograph viewport; raw `sensorFrames` / uploaded JPEGs unaltered | `web/src/components/editor/XrayCanvas.tsx` | — | filters chain is non-mutating on input; source bytes unchanged | [x] |
| 3.3 | Persist active preset + slider state in image `annotations_json` (`EnhancementPreset[]`) | `web/src/components/editor/XrayCanvas.tsx` + `db.ts`/`syncAnnotations.ts` | `dental_images.annotations_json` UPDATE only | preset round-trips through `annotations_json` | [x] |
| 3.4 | Glassmorphism retained in editor + preset controls | `web/src/components/editor/XrayCanvas.tsx` | — | test asserts glass tokens on editor panels | [x] |

### Phase 4 — Image Source Menu (`Video Camera`, `SCAN`, `Panorama`)

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 4.1 | Video Camera: `getUserMedia` intraoral camera capture modal with device selector + snapshot button | new modal component | `saveCapturedRadiograph()` writes to Dexie `images`/`captureBlobs`/`sensorFrames`/`syncOutbox` | snapshot saves into active study; outbox `queued` increments | [x] |
| 4.2 | SCAN / Panorama: multi-file / panoramic radiograph import dialog (JPEG/PNG/BMP/TIFF/DICOM-converted) with `sAlignment` / tooth-location tagging | new modal component | local-first outbox into active study via `saveCapturedRadiograph()` | multiple files ingest; `storagePath`/`patientNo` tagged | [x] |
| 4.3 | Local-first outbox: queued capture persists until sync; no Supabase Storage write in browser | `web/src/lib/ds-viewer/localCapture.ts`, `captureSync.ts` | `syncOutbox` (Dexie); `diamond_xrays` bucket never written from `web/` | outbox record `kind='capture'`; `queued > 0` after capture | [x] |
| 4.4 | Glassmorphism retained across capture/import modals | new modal components | — | test asserts `ds-glass`/`ds-rim` present | [x] |

### Phase 5 — Help Menu & Final Verification

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 5.1 | Shortcuts & Info modal: keyboard shortcut reference + live diagnostics (WebUSB/Dexie/outbox/Supabase sync) | new modal component | Dexie counts (read-only); `syncOutbox` (Dexie) | diagnostics modal renders counts; shortcuts listed | [x] |
| 5.2 | About DS Viewer modal: version, Clínica Dental Diamond workstation info, Handy(UK) VID 0x04b4 / PID 0x0042, local-first architecture summary | new modal component | — | modal renders version + hardware info | [x] |
| 5.3 | Final: `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build` pass; `0` `SUPABASE_SERVICE_ROLE_KEY` refs; `0` `.from('patients')` writes | `web/` all files | — | all three commands exit 0; grep audits return zero | [x] |
| 5.4 | Update all progress bars & matrices in this doc to `[██████████] 100%` | `docs/UI_AND_MENU_PHASE_PLAN.md` | — | doc reflects 100% for all phases | [x] |

### Phase 6 — Legacy Cockpit & Viewport Parity

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 6.1 | Remove left toolbar branding (`DS` icon block + `DS Viewer` / `Clinical workstation` title) so action buttons start at the left edge | `web/src/components/cockpit/Toolbar.tsx` | — | source test asserts no "Clinical workstation"/icon block; action groups still render | [x] |
| 6.2 | Resize action bar buttons to `h-10 w-10` (40×40) with `text-lg` (~18px) glyphs, balanced `gap-1.5`, clean group dividers | `web/src/components/cockpit/layoutClasses.ts` (`TOOLBAR_BUTTON_CLASSES`) | — | layout class test asserts `h-10 w-10`, forbids `h-[34px]`/`w-[34px]`/`text-sm` | [x] |
| 6.3A | Remove `Radiographs` header label from radiograph viewport card | `web/src/components/fmx/StudyGrid.tsx` | — | source test asserts no "Radiographs" header | [x] |
| 6.3B | Remove layout/slot count label (`Unknown layout · 2 slots`) from viewport card | `web/src/components/fmx/StudyGrid.tsx` | — | source test asserts header div removed | [x] |
| 6.3C | Remove `Position 1` / `Position 2` / … labels underneath each radiograph tile | `web/src/components/fmx/StudyGrid.tsx` | — | source test asserts no per-tile `ds-floating-label mt-1.5 truncate` label | [x] |
| 6.3D | Remove footer `Double-click a radiograph to edit · Unknown layout` below viewport | `web/src/components/cockpit/StudyViewport.tsx` | — | source test asserts no "Double-click a radiograph to edit" | [x] |
| 6.4 | Sort Recent History patient list by latest study date descending (newest first), falling back to `legacyStudyId`/`studyId` desc; `reverseOrder` flips to ascending | `web/src/components/cockpit/patientTree.ts` (`compareGroups`/`compareStudies`) | — | patientTree tests assert date-desc group/study order and reverse flip | [x] |
| 6.5 | Remove `Search Patient ID, Last Name, First Name` input from Recent History sidebar; header shows total count `Recent History (N)` | `web/src/components/cockpit/PatientStudyTree.tsx` | — | source test asserts no search input; header shows `Recent History (` | [x] |
| 6.6 | Glassmorphism retained across all modified chrome (toolbar, viewport, history) | `Toolbar.tsx`, `StudyGrid.tsx`, `StudyViewport.tsx`, `PatientStudyTree.tsx`, `layoutClasses.ts` | — | layout class test asserts glass tokens present | [x] |

### Phase 7 — Cockpit Viewport, FDI Default & Sensor Slot Parity

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 7.1 | Remove unwanted vertical scroll in radiograph cockpit: 4×5 / multi-slot mount grid fits inside main viewport height using `h-full min-h-0`, `grid-rows-[repeat(var(--rows),minmax(0,1fr))]` and flex-fill tiles so all 20 slots are visible at once | `web/src/components/fmx/StudyGrid.tsx`, `web/src/components/cockpit/StudyViewport.tsx`, `web/src/components/cockpit/layoutClasses.ts` | `dental_images` read only; `0` writes to `patients` | `RADIOGRAPH_CARD_CLASSES` uses `lg:overflow-hidden` not `lg:overflow-y-auto`; StudyGrid grid uses `minmax(0, 1fr)` rows; grid div has `h-full min-h-0`; tiles use `h-full w-full min-h-0` with `object-contain` images (no `aspect-square`/`aspect-[4/3]`) | [x] |
| 7.2 | Default odontogram chart notation to `FDI`: state initialized to `'fdi'` instead of `'universal'` so FDI is selected on initial load while manual switching to `CH` or `UNIVERSAL` still works | `web/src/components/cockpit/Cockpit.tsx` | `0` writes to Supabase; read-only display toggle | source asserts `useState<ToothNotation>('fdi')` | [x] |
| 7.3 | Default Recent History patient list to collapsed: all patient group cards start collapsed on load, matching legacy Recent History behavior | `web/src/components/cockpit/PatientStudyTree.tsx` | `0` writes to Supabase; local UI state only | `expandedIds` state initialized as empty `Set()` so all groups start collapsed until clicked | [x] |
| 7.4 | Sensor capture slot parity: 1-based slot numbers `1` through `N` (`1` to `20` for `4 * 5`) instead of `0..19`; slot occupancy computed from actual placed slot numbers (`iArrayPos`) matching `StudyGrid.tsx` slot assignment; active target slot defaults to first empty slot | `web/src/components/cockpit/SensorCapturePanel.tsx` | `dental_images` read/write via `saveCapturedRadiograph`; `0` writes to `patients` | slot buttons render `1..N` (1-based); pill shows `Slot {selectedSlot + 1}`; `selectedSlot` initializes to first open slot from `resolveCaptureSlot` | [x] |
| 7.5 | New Patient/Study modal defaults to `4 * 5` layout: `sAlignment` initialized to `20` on open | `web/src/components/cockpit/NewPatientStudyModal.tsx` | `dental_studies` write only via outbox drain; `0` writes to `patients` table | source asserts `useState(20)` for `sAlignment`; both initial state and `useEffect` reset use `20` | [x] |
| 7.6 | Glassmorphism retained across all modified chrome (viewport, history, odontogram, sensor capture, new study modal) | `StudyGrid.tsx`, `StudyViewport.tsx`, `PatientStudyTree.tsx`, `layoutClasses.ts`, `SensorCapturePanel.tsx`, `NewPatientStudyModal.tsx` | — | layout class test asserts glass tokens present | [x] |
| 7.7 | `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build` pass; `0` `SUPABASE_SERVICE_ROLE_KEY` refs; `0` `.from('patients')` writes | `web/` all files | — | all three commands exit 0; grep audits return zero | [x] |
| 7.8 | Update all progress bars & matrices in this doc to `[██████████] 100%` | `docs/UI_AND_MENU_PHASE_PLAN.md` | — | doc reflects 100% for all phases | [x] |

### Phase 8 — Radiograph Tile Centering & 3-Pane X-Ray Editor Layout

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 8.1 | Center radiograph images inside mount tiles: `flex items-center justify-center w-full h-full` on tile button + `max-h-full max-w-full w-auto h-auto object-contain` on `` so portrait/narrow radiographs stay centered in their cell | `web/src/components/fmx/StudyGrid.tsx` | `dental_images` read only; `0` writes to `patients` | source asserts `flex items-center justify-center w-full h-full` on tile button; `max-h-full max-w-full w-auto h-auto object-contain` on `` element | [x] |
| 8.2 | Dark inner tile background: `bg-neutral-950/90` with subtle border for crisp radiographic mount box | `web/src/components/fmx/StudyGrid.tsx` | `0` writes to Supabase | source asserts `bg-neutral-950/90` on tile container | [x] |
| 8.3 | Eliminate unwanted vertical scroll in X-ray editor: `w-[95vw] max-w-[1440px] h-[90vh] max-h-[90vh]` outer container; zero outer scrollbar | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase; local UI state only | source asserts `w-[95vw] max-w-[1440px] h-[90vh] max-h-[90vh]` on editor shell; no `overflow-y-auto` | [x] |
| 8.4 | Three-pane layout: Photo List (left, `w-40`), canvas viewport (center, `w-full h-full flex-1 min-h-0 flex items-center justify-center`), Function Area (right, `w-80` / `320px`) | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts `w-[95vw] max-w-[1440px] h-[90vh]` modal; `w-40` left pane; `w-full h-full flex-1 min-h-0 flex items-center justify-center bg-black` center canvas; `w-80 min-w-80 min-h-0 h-full overflow-y-auto overflow-x-hidden` right pane | [x] |
| 8.5 | Photo List sidebar: actual radiograph image thumbnails (not UUID text) with slot badges, click to switch active radiograph | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts `` elements with `aspect-square w-full rounded-lg bg-black object-contain` and slot badges in left pane | [x] |
| 8.6 | Function Area right pane: filter sliders (Brightness/Contrast/Gamma/F34/F38), CLAHE/Sharpen/Invert toggles, clinical presets, enhancement presets — compact `space-y-2.5` spacing, scrollable with `overflow-y-auto overflow-x-hidden` | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts filter controls, preset chips, `w-80 min-w-80 min-h-0 h-full overflow-y-auto overflow-x-hidden pr-1 space-y-2.5` on right pane | [x] |
| 8.7 | Top action bar above center canvas: Zoom out/in, Pan/Ruler/Calibrate modes, Rotate 90°, Reset view, Clear rulers | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts Pan/Ruler/Calibrate buttons present in top toolbar | [x] |
| 8.8 | Remove bottom footer strip under X-ray editor preview so Photo List / canvas / Function Area extend to bottom | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts no footer `<p>` below 3-column grid | [x] |
| 8.9 | `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build` pass; `0` `SUPABASE_SERVICE_ROLE_KEY` refs; `0` `.from('patients')` writes | `web/` all files | — | all three commands exit 0; grep audits return zero | [x] |
| 8.10 | Update all progress bars & matrices in this doc to `[██████████] 100%` | `docs/UI_AND_MENU_PHASE_PLAN.md` | — | doc reflects 100% for all phases | [x] |

### Phase 9 — New Patient / Study Creation Pipeline Fix

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 9.1 | `createLocalStudy()` writes new patient to local Dexie `patients` table (`firstName`, `lastName`, `patientNo`, `legacyPatientId`) alongside `db.studies`, with ISO `studyDate` so it sorts first in Recent History | `web/src/lib/ds-viewer/db.ts` | `db.patients` (local Dexie mirror only); `db.studies` | test asserts patient row exists in Dexie `patients` with correct fields | [x] |
| 9.2 | `pullMetadata()` preserves local-only studies that have no Supabase counterpart (no `legacy_study_id` match in server rows); never wipes un-synced local studies | `web/src/lib/ds-viewer/sync.ts` | `db.studies` (Dexie mirror only); never Supabase `patients` | test asserts local-only study survives `pullMetadata` with server rows present | [x] |
| 9.3 | `upsertStudyToSupabase()` sends only valid `dental_studies` columns (removed `paciente_id`, `study_number`, `directory_name`); stores returned UUID in `study.remoteId`; throws on Supabase error (loud surfacing, no silent swallow) | `web/src/lib/ds-viewer/db.ts` | `dental_studies` INSERT/UPSERT only (RLS: `live_studies_insert`); `0` writes to `patients` | test asserts payload has only valid columns; test asserts throws on Supabase error | [x] |
| 9.4 | `NewPatientStudyModal.createStudy()` passes `firstName`/`lastName` to `createLocalStudy()`; surfaces Supabase error message visibly instead of false success toast; auto-selects new study after creation | `web/src/components/cockpit/NewPatientStudyModal.tsx` | `db.patients` (local Dexie), `db.studies` (local Dexie), `dental_studies` (Supabase upsert); `0` writes to `patients` table | test asserts error surfaces on Supabase rejection; test asserts new patient/study appears in Recent History | [x] |
| 9.5 | Glassmorphism retained across New/Edit Patient/Study modals | `NewPatientStudyModal.tsx`, `EditPatientStudyModal.tsx` | — | layout/visual inspection via source test | [x] |

### Phase 10 — Legacy `DSViewerImage` Editor Parity & Full Function Area

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 10.1 | Remove internal header/footer from XrayCanvas — renders pure canvas + overlay only | `web/src/components/editor/XrayCanvas.tsx` | `0` writes to Supabase | source asserts no internal header/footer in XrayCanvas | [x] |
| 10.2 | Center canvas fills full height: `w-full h-full flex-1 min-h-0 flex items-center justify-center bg-black rounded-xl overflow-hidden` | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts center canvas fills center pane with no bottom gap | [x] |
| 10.3 | Remove bottom footer strip under X-ray editor preview | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts no footer `<p>` below 3-column grid | [x] |
| 10.4 | Photo List sidebar: actual radiograph image thumbnails with slot badges | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts `` elements with `aspect-square w-full rounded-lg bg-black object-contain` | [x] |
| 10.5 | Right pane Function Area: Color Adjust RGB sliders, Bright/Contrast/Gamma sliders | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts `Red`/`Green`/`Blue` sliders and `Brightness`/`Contrast`/`Gamma` sliders | [x] |
| 10.6 | Image Process: 8 legacy filter buttons (Smart contrast, Smart Sharpen, Negative, Colorize, Embossment, Normalize, Denoise, Soft) | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts all 8 filter labels present | [x] |
| 10.7 | Simulation Diagnosis: 5 stamp buttons (Saprodontia, Root canal, Periodontal, Crown, Diagnosis) | `web/src/components/cockpit/EditorDrawer.tsx` | `0` writes to Supabase | source asserts all 5 diagnosis stamp labels present | [x] |
| 10.8 | Top center action bar is a single fixed-height row (`flex flex-nowrap h-9 shrink-0`) with compact icon + dropdown groups and zero clipping: Reload, Undo/Redo, Partition ▾ (`1×1` Single, `2×1` Side-by-side, `2×2` Quad), Relocation ▾ (`Mirror`, `Flip`, `Rotate Left`, `Rotate Right`), Magnifier toggle + `- 100% +` zoom readout, Pan / Draw / Ruler / Calibrate toggles, Clear, Save. Rate (`2.0×` / `3.0×`) and Area (`Small` / `Medium` / `Large`) controls moved to a floating glassmorphic pill (`top-3 left-3 z-[60]`) inside the canvas stage so toggling Loupe never alters toolbar height or button positions; `Relocation ▾` label shown once | `web/src/components/cockpit/EditorDrawer.tsx`, `web/src/components/editor/XrayCanvas.tsx` | `0` writes to Supabase | source asserts `flex-nowrap`/`h-9` toolbar, no magnifier selects in the row, floating pill at `top-3 left-3` | [x] |
| 10.9 | Magnifier loupe activates on pointer hover over the radiograph (no click/drag, works in every `editorMode`), hides on `pointerleave`, and its overlay carries `pointer-events-none` so Pan / Ruler / Draw / Calibrate / Diagnosis clicks and drags pass through unimpeded | `web/src/components/editor/XrayCanvas.tsx` | `0` writes to Supabase | source asserts `setMagnifierPos` on hover outside the drag guard, `onPointerLeave` clearing the loupe, `pointer-events-none` overlay | [x] |
| 10.10 | All pointer coordinates map 1:1 to the radiograph `<canvas>`: `locate()` reads `canvasRef.current.getBoundingClientRect()`, normalizes to `[0,1]`, multiplies by `canvas.width`/`canvas.height`, then applies rotation via `fromDisplay`; the overlay canvas is synced to the canvas rect and bitmap size on load/rotate so rulers, freehand strokes, diagnosis pins and the loupe land exactly on the tooth | `web/src/components/editor/XrayCanvas.tsx` | `0` writes to Supabase | source asserts `getBoundingClientRect()` + `canvas.width`/`canvas.height` + `[0,1]` normalization | [x] |
| 10.11 | Strict tool isolation: switching `editorMode` (`'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis'`) resets in-progress drag/preview via a mode-watch effect, so no tool carries half-drawn state into another | `web/src/components/editor/XrayCanvas.tsx` | `0` writes to Supabase | source asserts mode-reset effect and mutually exclusive mode union | [x] |
| 10.12 | Out-of-the-box `mm` ruler: `annotations.mmPerPixel ?? 0.020` (20 µm sensor default), no `"not calibrated"`; freehand `Draw` strokes; 5 `Simulation Diagnosis` markers persisted in `annotations_json`; floating glassmorphic **Draw Tool Settings** pill rendered only while `editorMode === 'draw'` (`top-3 left-3 z-[60]`, or `top-14 left-3` beneath the Loupe pill when `magnifierActive`; `ds-glass ds-rim backdrop-blur bg-black/60 border-white/20`) with Stroke Width (`1px`/`2px`/`4px`/`6px`, default 2), 5 clinical colour swatches (Sky Blue/Amber/Red/Emerald/White), `Highlighter` toggle (alpha 0.35, 3× width, `source-over`) and Shape picker (`Freehand`, `Circle`, `Square`, `Squircle` via `roundRect` 25% radius, `Triangle`, `Arrow` shaft + head); `DrawingStroke` extended with optional `shape`/`strokeWidth`/`highlighter` — legacy `{ id, points, color }` strokes still validate, settings apply to new strokes only, shape drags commit `points: [start, current]`; floating glassmorphic **Length (Ruler Measurements)** panel rendered whenever `editorMode === 'ruler'` or `'calibrate'` (`flex flex-col gap-2 w-44 p-2.5`, same `left-3 z-[60]` / `top-3` vs `top-14` left-margin anchoring) with header + close (→ `'pan'`), live `Rate: {mmPerPixel} mm/px` readout, mode-aware tip, ruler Width (`1px`/`2px`/`4px`/`6px`, default 2) + 5 colour swatches for new measurements, scrollable measurement log (`max-h-48`) rows labelled `{2*i}--{2*i+1}: {mm} mm` with `Total Length`, per-row `×` delete, `No measurements yet` empty state and `Clear Rulers`; `RulerLine` extended with optional `color`/`strokeWidth` — legacy `{ id, x1..y2, mm }` rulers still validate, on-canvas `mm` labels plus crisp endpoint index tags (`0`,`1`,…) map each panel row to its exact radiograph line, live preview uses the selected style | `web/src/components/cockpit/EditorDrawer.tsx`, `web/src/components/editor/XrayCanvas.tsx`, `web/src/lib/ds-viewer/types.ts`, `web/src/lib/ds-viewer/annotations.ts` | `0` writes to Supabase | imageFilters unit tests (annotations_json round-trip for all 6 shapes + rejection of malformed `shape`/`strokeWidth`/`highlighter`, ruler `color`/`strokeWidth` round-trip + single-entry deletion, mm-label/endpoint-tag wiring asserts, pill + panel source asserts) + StudyGrid layout test (vertical Length panel in left margin) + ruler mm math tests pass | [x] |
| 10.13 | `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build` pass; `0` `SUPABASE_SERVICE_ROLE_KEY` refs; `0` `.from('patients')` writes | `web/` all files | — | all three commands exit 0; grep audits return zero | [x] |
| 10.14 | Update all progress bars & matrices in this doc to `[██████████] 100%` | `docs/UI_AND_MENU_PHASE_PLAN.md` | — | doc reflects 100% for all phases | [x] |
| 10.15 | Tool-card polish & exclusive pointer tools: Length panel rows recompute `mm` with the exact on-canvas formula `Math.hypot(x2 - x1, y2 - y1) * (annotations.mmPerPixel ?? 0.020)` (the `line.mm ?? 0` → `0.00 mm` fallback is gone, panel and canvas label agree exactly); the loupe lens composites the matching `overlayRef` crop after the radiograph crop so it magnifies rulers, mm labels, endpoint index tags and draw strokes; `×` close buttons on the upper-right of the Draw card (→ `editorMode 'pan'`) and the Magnifier card (`Magnifier` header + × → `magnifierActive false` + `'pan'`); strict one-tool-at-a-time — re-clicking Loupe/Draw/Ruler/Calibrate deselects back to `'pan'` (`const deselecting`), Loupe forces `'pan'` and clears `activeDiagnosisTool` (`const turningOn`), every non-pan tool and all 5 Simulation Diagnosis stamps drop the loupe (`selectDiagnosisTool`), XrayCanvas refuses to draw/measure while magnifying (pointer only pans), so at most one floating card ever shows at `top-3 left-3`; toolbar regrouped as `Pan │ Loupe │ Draw │ Ruler │ Calibrate │ Clear` pointer tools with a zoom-only group (`−` −25% / `100%` preset dropdown `50/75/100/150/200%` / `+` +25%) and XrayCanvas applies `scale(${zoom})` to the radiograph while `getBoundingClientRect()` keeps Ruler/Draw/Loupe mapping 1:1 at any zoom | `web/src/components/cockpit/EditorDrawer.tsx`, `web/src/components/editor/XrayCanvas.tsx` | `0` writes to Supabase | 5 new source tests (Length real-mm formula, loupe overlay compositing + close buttons + exclusivity, toolbar group order + zoom wiring) in `StudyGrid.test.ts` + `imageFilters.test.ts` pass alongside all existing asserts | [x] |
