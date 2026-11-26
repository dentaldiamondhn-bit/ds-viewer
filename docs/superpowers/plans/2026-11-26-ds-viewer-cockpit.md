# DS Viewer Clinical Cockpit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `/` a four-pane DS Viewer workstation that boots from checked-in fixtures without Supabase/Clerk in local dev and still syncs through Clerk/Supabase in configured deployments.

**Architecture:** Two mode-specific client shells share one cockpit component. Dev-only route handlers read `HData.db` with the existing `node:sqlite` reader and stream vetted fixture JPEGs; an idempotent seeder fills Dexie before the cockpit reads it. The tested StudyGrid, XrayCanvas, Odontogram, filters and glass tokens are reused; new code supplies the tree, inspector, toolbar, notation bar and drawers.

**Tech Stack:** Next 15 App Router, React 19, TypeScript, Tailwind 3, Dexie 4, Node 24 built-ins (`node:sqlite`, `node:fs`, `node:test`). No new npm dependencies.

**Spec:** `docs/superpowers/specs/2026-11-26-ds-viewer-cockpit-design.md`

## Global Constraints

- Source tree `C:\opencode\DS Viewer` is read-only; only repo `C:\opencode\DS-Viewer` is edited.
- Never print or commit secrets. `web/.env.local.example` must contain only empty placeholders.
- Tests use Node built-ins only, `.ts` files (not `.tsx`), no third-party test packages.
- Keep all 71 existing web tests and 15 root script tests passing; add new tests to the web suite.
- No new npm dependency; no change to the hand-rolled service worker or RLS policies.
- Storage bucket remains the shared `diamond_xrays` constant; local fixture paths are dev-only.
- Local mode auto-enables only in non-production when `NEXT_PUBLIC_SUPABASE_URL` is empty; `NEXT_PUBLIC_LOCAL_FIXTURES=1` forces it in dev only.
- Use explicit `git add <paths>`; never `git add -A`.

## Review Focus

- **Credential leak in tracked example file:** restored empty placeholders, verified by `git diff --exit-code -- web/.env.local.example` (Task 1).
- **Path traversal in image route:** `resolveFixtureImagePath` rejects `..`, absolute paths and paths outside `fixtures/images` (Task 2).
- **Rows with no copied JPEG:** `publicUrl` is null, `StudyGrid` renders `Image unavailable`, and nine fixture-backed studies are pinned (Tasks 2, 6).
- **Annotation/clinical data loss:** seeder skips a non-empty Dexie; comment/annotation edits only update Dexie and never wipe pending sync (Task 3).
- **Clerk crash in local mode:** middleware bypass, `ClerkProvider`/bridge omitted, and no `useAuth` call on the local render path (Task 5).

---

### Task 1: Security reset and local-mode predicate

**Files:**
- Restore: `web/.env.local.example`
- Create: `web/src/lib/ds-viewer/localMode.ts`, `web/src/lib/ds-viewer/localMode.test.ts`
- Modify: `web/package.json`

**Interfaces:**
- Consumes: nothing.
- Produces: `isLocalFixtureMode(env: NodeJS.ProcessEnv = process.env): boolean`.

- [ ] **Step 1: Restore the tracked example file**

Run `git restore -- web/.env.local.example`. Then run `git diff --exit-code -- web/.env.local.example`; expected: no output, exit 0. Do not print file contents.

- [ ] **Step 2: Write the failing local-mode tests**

Create `web/src/lib/ds-viewer/localMode.test.ts` with four assertions: dev + no Supabase URL → true; dev + Supabase URL → false; production + no URL → false; production + `NEXT_PUBLIC_LOCAL_FIXTURES=1` → false.

- [ ] **Step 3: Run tests to verify failure**

Run from `web/`: `node --test src/lib/ds-viewer/localMode.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 4: Implement `isLocalFixtureMode`**

Return true only when `env.NODE_ENV !== 'production'` and either `env.NEXT_PUBLIC_LOCAL_FIXTURES === '1'` or `env.NEXT_PUBLIC_SUPABASE_URL` is empty. Add the new test file to `web/package.json` test script.

- [ ] **Step 5: Run tests and commit**

Run `npm test`; expected 75 passing (71 existing + 4 new). Commit only `web/.env.local.example`, `web/src/lib/ds-viewer/localMode.ts`, `web/src/lib/ds-viewer/localMode.test.ts`, `web/package.json`.

### Task 2: Fixture mapping, path safety and API routes

**Files:**
- Create: `web/src/lib/ds-viewer/fixtureRows.ts`, `web/src/lib/ds-viewer/fixturePaths.ts`, `web/src/app/api/local-fixtures/route.ts`, `web/src/app/api/local-fixtures/image/route.ts`, `web/src/lib/ds-viewer/fixtureRows.test.ts`
- Modify: `web/src/lib/ds-viewer/hdata.ts`, `web/package.json`

**Interfaces:**
- Consumes: `StudyRow`, `PatientRow`, `ResolvedImage`, `openHData`, `listStudies`, `listImages`, `imageRelativePath` from `hdata.ts`; `ClinicStudy`, `ClinicImage`, `ClinicPatient`; `emptyAnnotations`, `decodeTLocation`.
- Produces:
  - `listPatients(db: DatabaseSync): PatientRow[]` in `hdata.ts`
  - `mapFixtureStudy(row: StudyRow): ClinicStudy`
  - `mapFixturePatient(row: PatientRow): ClinicPatient`
  - `mapFixtureImage(row: ResolvedImage, study: ClinicStudy): ClinicImage`
  - `buildLocalFixturePayload(studies: readonly StudyRow[], images: readonly ResolvedImage[], patients: readonly PatientRow[]): LocalFixturePayload` where `LocalFixturePayload = { patients: ClinicPatient[]; studies: ClinicStudy[]; images: ClinicImage[]; fixtureStudyIds: string[] }`
  - `fixtureImageUrl(relativePath: string): string` and `resolveFixtureImagePath(relativePath: string, fixturesRoot: string): string | null`
  - GET handlers for both routes.

- [ ] **Step 1: Write the failing fixture tests**

In `fixtureRows.test.ts` assert: a real `PatientRow`/`StudyRow` maps to stable IDs `legacy-<P>-<S>` and `patientName = 'Last, First'`; a real `ResolvedImage` with `fileExists: true` gets `publicUrl` beginning `/api/local-fixtures/image?path=`; `fileExists: false` gets `publicUrl: null`; a 21-char `TLocation` stays verbatim with no teeth; `buildLocalFixturePayload` pins exactly the nine fixture-backed study IDs; `resolveFixtureImagePath('../HData.db', root)` returns null; `resolveFixtureImagePath('14/21/14-21-133.jpg', root)` returns a path under `root/images`; `/etc/passwd` returns null.

- [ ] **Step 2: Run tests to verify failure**

Run `node --test src/lib/ds-viewer/fixtureRows.test.ts`. Expected: FAIL, modules not found.

- [ ] **Step 3: Implement pure mapping and path validation**

Use `legacy-<PatientID>-<StudyID>` / `legacy-<PatientID>-<StudyID>-<ImageID>` IDs, empty `clinicId`, `sAlignment = SAlignment ?? 0`, `studyDate = StudyDate ?? ''`, `patientNo = PatientNo || String(PatientID)`, `storagePath = '<P>/<S>/<fileName>'`, `publicUrl` from `fixtureImageUrl(storagePath)` only when `fileExists && !deleted`, `annotations = emptyAnnotations()`, and `dentition`/`teethUniversal` from `decodeTLocation`. `fixtureStudyIds` is unique study IDs with at least one viewable image. Resolver accepts only `^\d+/\d+/[\w.-]+\.jpg(\.del)?$`, joins with `<root>/images/`, and verifies `path.resolve` stays inside that directory.

- [ ] **Step 4: Implement the two route handlers**

`local-fixtures/route.ts`: `export const runtime = 'nodejs'`, `dynamic = 'force-dynamic'`; open `path.resolve(process.cwd(), '../fixtures/HData.db')`, call `listStudies`, `listImages` and `listPatients`, build payload, return `Response.json`. `image/route.ts`: validate `path` param, `readFile`, return JPEG bytes with `Content-Type: image/jpeg`; 400 for invalid path, 404 for missing file.

- [ ] **Step 5: Run tests and commit**

Run `npm test`; expected 82 passing. Commit explicit new files plus modified `hdata.ts` and `web/package.json`.

### Task 3: Idempotent Dexie seed and write helpers

**Files:**
- Create: `web/src/lib/ds-viewer/localFixtures.ts`, `web/src/lib/ds-viewer/localFixtures.test.ts`
- Modify: `web/package.json`

**Interfaces:**
- Consumes: `LocalFixturePayload`, `ViewerDatabase`, `ImageAnnotations`.
- Produces: `seedLocalFixtures(db, payload): Promise<{ studies: number; images: number; fixtureStudyIds: string[]; skipped: boolean }>`, `saveImageComments(db, imageId, comments): Promise<void>`, `saveImageAnnotations(db, imageId, annotations): Promise<void>`.

- [ ] **Step 1: Write the failing seeder tests**

Use a minimal in-memory fake `ViewerDatabase` with `patients/studies/images` tables exposing `count`, `bulkPut` and `update`, and a `transaction` that runs its callback. Assert first seed inserts all payload rows, second seed is skipped with existing counts unchanged, `saveImageComments` changes only the target image, and `saveImageAnnotations` does not clear `pendingSync`.

- [ ] **Step 2: Run tests to verify failure**

Run `node --test src/lib/ds-viewer/localFixtures.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement seeder and helpers**

Skip when either `studies.count()` or `images.count()` is non-zero; otherwise bulk-put patients, studies and images in one `db.transaction('rw', ...)`. Write helpers only update the corresponding image row; never clear `jpegs` or `pendingSync`.

- [ ] **Step 4: Run tests and commit**

Run `npm test`; expected 86 passing. Commit explicit files.

### Task 4: Cockpit shell, toolbar and responsive drawers

**Files:**
- Create: `web/src/components/cockpit/Cockpit.tsx`, `Toolbar.tsx`, `Toolbar.actions.ts`, `Drawer.tsx`, `Toolbar.actions.test.ts`
- Modify: `web/package.json`

**Interfaces:**
- Consumes: `ClinicStudy`, `ClinicImage`, `filterVisibleStudies`, `filterVisibleImages`, `ThemeToggle`.
- Produces: `CockpitProps { mode: 'local' | 'remote'; studies: ClinicStudy[]; images: ClinicImage[]; fixtureStudyIds?: string[]; syncMessage?: string; onRefresh: () => void }`, `ToolbarAction { id: string; label: string; title: string; glyph: string; disabled: boolean }`, `toolbarActions(mode: CockpitProps['mode'], hasImage: boolean): ToolbarAction[]`, `Drawer`.

- [ ] **Step 1: Write the failing toolbar test**

Assert the action list contains all 12 requested IDs (`new-study`, `search`, `edit-patient`, `delete`, `tile-grid`, `slideshow`, `edit-image`, `delete-image`, `import`, `export`, `refresh`, `print`), that mutation actions are disabled in local mode, and that `edit-image` is disabled when no image is selected.

- [ ] **Step 2: Run tests to verify failure**

Run `node --test src/components/cockpit/Toolbar.actions.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement toolbar, drawer and shell**

Toolbar renders glyph buttons with `title` tooltips, capture badges (`X-Ray Sensor`, `Camera`, `Panorama`) and a theme toggle. `Drawer` is a `lg:hidden` fixed overlay with glass styling. `Cockpit` owns selected study/image, search query, notation, dentition, drawer state, slideshow and editor state, and lays out four panes at `lg` with `lg:grid-cols-[15rem_minmax(0,1fr)_18rem]`.

- [ ] **Step 4: Run tests and commit**

Run `npm test`; expected 92 passing. Commit explicit files.

### Task 5: Local/offline mode switch without Clerk

**Files:**
- Modify: `web/src/middleware.ts`, `web/src/app/layout.tsx`, `web/src/app/page.tsx`, `web/src/app/sign-in/page.tsx`, `web/src/lib/ds-viewer/pages.test.ts`
- Create: `web/src/components/cockpit/LocalCockpit.tsx`, `web/src/components/cockpit/AuthenticatedCockpit.tsx`

**Interfaces:**
- Consumes: `isLocalFixtureMode`, `seedLocalFixtures`, `pullMetadata`, `Cockpit`.
- Produces: two zero-prop client shells that render `<Cockpit />`.

- [ ] **Step 1: Write the failing mode tests**

Update `pages.test.ts`: point the two Clerk sync assertions at `../../components/cockpit/AuthenticatedCockpit.tsx` with the same exact token-before-`pullMetadata` checks; add assertions that `../../app/page.tsx` calls `isLocalFixtureMode()` and does not contain `useAuth(`, and that `../../app/sign-in/page.tsx` calls `isLocalFixtureMode()`.

- [ ] **Step 2: Run tests to verify failure**

Run `node --test src/lib/ds-viewer/pages.test.ts`. Expected: FAIL because the cockpit shells do not exist yet.

- [ ] **Step 3: Implement the shells and mode switch**

`LocalCockpit`: effect fetches `/api/local-fixtures`, calls `seedLocalFixtures(openViewerDb(), payload)`, then renders `Cockpit mode="local"`. `AuthenticatedCockpit`: keep the existing `useAuth`, `createDentalClient`, token check and `pullMetadata(client, openViewerDb())` sequence verbatim, then render `Cockpit mode="remote"`. `page.tsx` becomes a server component selecting between them via `isLocalFixtureMode()`.

- [ ] **Step 4: Bypass Clerk in middleware and layout**

In `middleware.ts`, return `NextResponse.next()` immediately in local mode (except `/sign-in`, which redirects to `/`) and add `/api/local-fixtures(.*)` to public routes. In `layout.tsx`, compute local mode and omit both `ClerkProvider` and `ClerkSupabaseBridge` in that case; keep theme tokens and `ServiceWorkerRegistrar` in both. In `sign-in/page.tsx`, return a local-mode link to `/` before rendering the Clerk `SignIn` component.

- [ ] **Step 5: Run tests and commit**

Run `npm test`; expected 96 passing. Commit explicit files.

### Task 6: Recent History patient/study tree

**Files:**
- Create: `web/src/components/cockpit/PatientStudyTree.tsx`, `web/src/components/cockpit/patientTree.ts`, `web/src/components/cockpit/patientTree.test.ts`
- Modify: `web/package.json`

**Interfaces:**
- Consumes: `ClinicStudy`, `LocalFixturePayload['fixtureStudyIds']`.
- Produces: `buildPatientTree(studies: readonly ClinicStudy[], fixtureStudyIds: readonly string[]): PatientGroup[]`, `formatStudyTimestamp(value: string): string`, `PatientStudyTree`.

- [ ] **Step 1: Write the failing tree tests**

With three fixture studies (two same patient, one other), assert groups are ordered by pinned count then patient name; pinned studies sort first within a group; `formatStudyTimestamp('2026-01-02T03:04:05')` yields `2026-01-02 03:04:05`; a search query matches patient ID, last name or first name case-insensitively.

- [ ] **Step 2: Run tests to verify failure**

Run `node --test src/components/cockpit/patientTree.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement tree and component**

Group by `legacyPatientId`, label `Patient Data` / `LastName, FirstName`, expandable rows, exact search placeholder `Search Patient ID, Last Name, First Name...`, `Fixture ready` badge for pinned studies, layout badge from `resolveLayout(study.sAlignment).label`, and `onSelectStudy(studyId)` on click. Wire it into `Cockpit` as the left pane.

- [ ] **Step 4: Run tests and commit**

Run `npm test`; expected 100 passing. Commit explicit files.

### Task 7: Odontogram bar with CH/FDI/Universal

**Files:**
- Modify: `web/src/lib/ds-viewer/notation.ts`, `web/src/components/teeth/Odontogram.tsx`, `web/src/components/teeth/Odontogram.teeth.ts`, `web/src/lib/ds-viewer/notation.test.ts`, `web/src/components/teeth/Odontogram.test.ts`
- Create: `web/src/components/cockpit/OdontogramBar.tsx`

**Interfaces:**
- Consumes: `ToothNotation`, `decodeTLocation`, `encodeTLocation`, `displayTeeth`, `Odontogram`.
- Produces: `ToothNotation = 'ch' | 'fdi' | 'universal'`; `formatTooth(tooth, 'ch')` returns Palmer digits (`1`–`8` per quadrant); `OdontogramBar({ tLocationRaw, dentition, notation, onNotationChange, onCommit })`.

- [ ] **Step 1: Write the failing notation tests**

Add assertions: `formatTooth(1, 'ch') === '1'`, `formatTooth(8, 'ch') === '8'`, `formatTooth(9, 'ch') === '1'`, `formatTooth(16, 'ch') === '8'`, and `displayTeeth(raw, 'ch')` preserves Universal tooth numbers with Palmer labels.

- [ ] **Step 2: Run tests to verify failure**

Run `node --test src/lib/ds-viewer/notation.test.ts src/components/teeth/Odontogram.test.ts`. Expected: FAIL.

- [ ] **Step 3: Extend notation and Odontogram**

Add `'ch'` to `ToothNotation` and to `Odontogram`'s toggle; Palmer mapping is tooth modulo 8 within each screen quadrant. Keep raw `TLocation` untouched and deciduous read-only.

- [ ] **Step 4: Build the bar**

`OdontogramBar` renders a schematic upper/lower arch with selected-tooth highlighting, R/L markers, a 4-quadrant `8–1 | 1–8` grid, notation toggle buttons (`CH`, `FDI`, `Universal`), and a `Permanent / Deciduous` selector. Selecting deciduous on a permanent image shows the raw string read-only without inventing teeth. Wire it into `Cockpit` above the viewport.

- [ ] **Step 5: Run tests and commit**

Run `npm test`; expected 105 passing. Commit explicit files.

### Task 8: Center viewport and canvas editor

**Files:**
- Create: `web/src/components/cockpit/StudyViewport.tsx`, `web/src/components/cockpit/EditorDrawer.tsx`

**Interfaces:**
- Consumes: `StudyGrid`, `XrayCanvas`, `saveImageAnnotations`, `ClinicStudy`, `ClinicImage`.
- Produces: `StudyViewport({ study, images, selectedImageId, onSelect, onEdit, onOpenStudy })`, `EditorDrawer({ image, mode, onClose })` where `mode` is `CockpitProps['mode']`.

- [ ] **Step 1: Implement viewport**

Call `StudyGrid` with the active study's visible images; selection updates the inspector/odontogram; double-click calls `onEdit`. Empty state shows a clinical emblem and quick-open buttons for pinned recent studies. Wire it into `Cockpit` as the center pane.

- [ ] **Step 2: Implement editor wrapper**

`EditorDrawer` is a full-screen glass modal containing `XrayCanvas`; `onChange` calls `saveImageAnnotations(openViewerDb(), image.imageId, annotations)` in local mode and `queueAnnotationSave(openViewerDb(), image.imageId, annotations)` in remote mode; neither path clears pending sync. Close returns to the viewport. Existing `filters.ts`, `calibration.ts` and `CalibrationDialog` remain untouched.

- [ ] **Step 3: Verify and commit**

Run `npx tsc --noEmit` and `npm test`; expected no type errors and 105 passing. Commit explicit files.

### Task 9: ImageInfo inspector and comment templates

**Files:**
- Create: `web/src/components/cockpit/ImageInspector.tsx`, `web/src/components/cockpit/commentTemplates.ts`, `web/src/components/cockpit/commentTemplates.test.ts`
- Modify: `web/package.json`

**Interfaces:**
- Consumes: `ClinicImage`, `ClinicStudy`, `saveImageComments`.
- Produces: `COMMENT_TEMPLATES`, `insertTemplate(comments: string, key: string): string`, `ImageInspector`.

- [ ] **Step 1: Write the failing template tests**

Assert the four keys are `TP_CARIES`, `TP_ABSCESS`, `TP_ROOTCANAL`, `TP_FILLING`; labels are `Caries`, `Abscess`, `Root Canal`, `Filling`; `insertTemplate('Existing', 'TP_CARIES')` appends the Caries snippet on a new line and preserves existing text.

- [ ] **Step 2: Run tests to verify failure**

Run `node --test src/components/cockpit/commentTemplates.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement inspector**

Collapsible right pane with `Patient ID`, `Description`, `Comments` textarea, `-- Insert` select bound to templates, `Image Type`, `Image Date` and `Edit`. Save calls `saveImageComments`; no direct Supabase write. Wire it into `Cockpit` as the right pane.

- [ ] **Step 4: Run tests and commit**

Run `npm test`; expected 109 passing. Commit explicit files.

### Task 10: Integration verification and dev restart

**Files:** none (verification only).

- [ ] **Step 1: Stop the existing dev server**

Identify the listener on port 3000 with `Get-NetTCPConnection -LocalPort 3000 -State Listen`; verify its process is a Node/Next dev process; `Stop-Process -Id <pid>`; confirm the port is free before starting another server.

- [ ] **Step 2: Run all suites and typecheck**

From `web/`: `npm test` (expected 109/109) and `npx tsc --noEmit` (exit 0). From repo root: `node --test scripts/supabase/migrate.test.ts scripts/import-hdata.test.ts scripts/supabase/reset-dental.test.ts` (expected 15/15).

- [ ] **Step 3: Build**

From `web/`: `npm run build`; expected exit 0 with `/api/local-fixtures` and `/api/local-fixtures/image` listed.

- [ ] **Step 4: Restart and verify the browser**

Start `npm run dev` from `web/` in the background with a long timeout. Confirm a clean browser opens `/` without redirecting to `/sign-in`, and that the rendered DOM contains `Recent History`, `ImageInfo`, `Odontogram`, `Fixture ready`, and at least one fixture radiograph URL. Confirm nine fixture-backed studies are listed and missing-file rows show `Image unavailable`.

- [ ] **Step 5: Final status**

Run `git status --short --branch`; confirm only intended files are changed and `web/.env.local.example` is clean. Report test counts, build result and browser evidence.
