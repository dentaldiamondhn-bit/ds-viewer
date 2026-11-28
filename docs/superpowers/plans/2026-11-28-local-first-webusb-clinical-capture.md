# Local-First WebUSB Clinical Capture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Promote the verified WebUSB bench pipeline into the clinical cockpit with consecutive calibrated captures, live window controls, and Dexie-only study-save persistence that survives sync/seeding.

**Architecture:** Reuse the existing `CaptureController`, `decodeWire`, tone mapper, and preview renderers. Add a dev-only calibration fixture route plus browser loader, a high-level `acquireClinicalRadiograph` helper in the web adapter, and a local capture store that writes image metadata, a JPEG blob, and the raw corrected frame into Dexie. The cockpit opens a sensor capture panel from the existing `capture-sensor` command; the editor reads stored raw frames to offer true F34/F38 re-windowing.

**Tech Stack:** TypeScript, React/Next.js App Router, Dexie 4, node:test, `handy-sensor` package, WebUSB, canvas JPEG encoding.

**Spec:** `DS_VIEWER_SPEC.md` §§2, 10, 12; `IMPLEMENTATION_PLAN.md`; approved local-first approach and user-added specifics in the current conversation.

## Global Constraints

- Work in place on `main`; do not create a worktree, commit, push, or execute any shipped binary.
- Keep `web/src/app/sensor-test/page.tsx` intact as the engineering diagnostic route.
- Do not modify source fixtures, vendor files, protected calibration files, or `DS_VIEWER_SPEC.md`.
- Do not reproduce the redacted identifier or any secret in code, tests, docs, manifests, logs, or UI.
- Track decisions and completion in `artifacts/sdd/IMPLEMENTATION_PLAN/progress.md`.
- Required verification from the user: `npm test` in `packages/handy-sensor/`; `npm test`, `npx tsc --noEmit`, `npm run build` in `web/`.
- Also run `git diff --check`, protected baseline SHA-256 recheck, redacted-token scan, and `git status --short` review before completion.

## Review Focus

- Second capture without reconnect: `armXrayTrigger()` must work from `ready`; test adds an arm→capture→arm→capture cycle and asserts bulk counts `[22528, WIRE_BYTES, 22528, WIRE_BYTES]`.
- Calibration byte order: `offset.u16`/`gain.u16` are big-endian; loader test asserts a known `[0x0102, 0x0304]` byte pair becomes `[258, 772]`.
- Sync/seeding overwrite: tests seed local-capture rows and assert `pullMetadata` and `seedLocalFixtures` preserve them and their cached blob.
- Armed capture race: UI must abort a pending trigger poll before issuing `Capture Now`; capture panel step wires the abort-before-immediate sequence.
- Protected fixture exposure: calibration route allow-lists exactly four generic filenames and 404s outside local fixture mode; route test asserts both.

---

### Task 1: Allow consecutive X-ray arming

**Files:**
- Modify: `packages/handy-sensor/src/state/CaptureController.ts:236-241`
- Test: `packages/handy-sensor/test/capture-controller.test.ts`

**Interfaces:**
- Consumes: existing `CaptureController.armXrayTrigger(signal)` and `captureFullFrame(signal?)`.
- Produces: `armXrayTrigger()` accepts `initialized`, `ready`, and `armed`; success and abort still return to `initialized`.

- [ ] **Step 1: Write the failing consecutive-capture test**

Add `test('armXrayTrigger can re-arm from ready for consecutive radiographs', ...)` after `captureFullFrame follows the exact preamble/read/tail sequence`. Queue two trigger payloads and two `WIRE_BYTES` responses, then call `armXrayTrigger`, `captureFullFrame`, `armXrayTrigger`, `captureFullFrame`. Assert no rejection, final state `ready`, and `primitive.bulkCalls` equals `[22528, WIRE_BYTES, 22528, WIRE_BYTES]`.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `cd packages/handy-sensor && node --test test/capture-controller.test.ts --test-name-pattern="re-arm from ready"`
Expected: FAIL with `/cannot arm from ready/`.

- [ ] **Step 3: Widen the arm guard**

Change the guard in `CaptureController.armXrayTrigger()` so `initialized`, `armed`, and `ready` are reusable. Keep all other state transitions, abort semantics, and command bytes unchanged.

- [ ] **Step 4: Run the focused test and package suite**

Run: `cd packages/handy-sensor && node --test test/capture-controller.test.ts --test-name-pattern="re-arm from ready"`
Expected: PASS.
Run: `cd packages/handy-sensor && npm test`
Expected: PASS, all package tests green.

- [ ] **Step 5: Record the ruling in the ledger**

Append a short Task C1 entry to `artifacts/sdd/IMPLEMENTATION_PLAN/progress.md` noting the widened guard and the bulk-call assertion. No commit.

---

### Task 2: Dev-only calibration fixture route and browser loader

**Files:**
- Create: `web/src/lib/ds-viewer/calibrationPaths.ts`
- Create: `web/src/lib/ds-viewer/calibrationPaths.test.ts`
- Create: `web/src/app/api/local-fixtures/calibration/route.ts`
- Create: `web/src/lib/ds-viewer/sensorCalibration.ts`
- Create: `web/src/lib/ds-viewer/sensorCalibration.test.ts`
- Modify: `web/package.json:9`

**Interfaces:**
- Consumes: `parsePixmap` and `PixmapConfig` from `packages/handy-sensor/src/index.ts`; `isLocalFixtureMode()`.
- Produces: `resolveCalibrationPath(name, fixturesRoot): string | null`; `loadClinicalCalibration(fetchImpl?): Promise<DecodeOptions>`; `decodeBigEndianU16(buffer): Uint16Array`.

- [ ] **Step 1: Write failing path allow-list tests**

In `calibrationPaths.test.ts`, assert that `resolveCalibrationPath('offset.u16', root)` ends with `calibration/offset.u16`, that all four allowed names (`offset.u16`, `gain.u16`, `pixmap.bin`, `pixmap_format.json`) resolve, and that `../fixture`, absolute paths, `secret.bin`, and empty input return `null`.

- [ ] **Step 2: Write failing BE/loader tests**

In `sensorCalibration.test.ts`, assert `decodeBigEndianU16` maps bytes `[0x01,0x02,0x03,0x04]` to `[258,772]`. With an injected fake fetch that returns the descriptor JSON, two 8-byte BE arrays sized to `1200*1600`, and a minimal pixmap body using the descriptor header/separator, assert the returned `DecodeOptions` has `offset`/`gain` `Uint16Array`s of length `1_920_000`, the expected first words, and one parsed pixmap record. Assert a non-OK response rejects with a named filename.

- [ ] **Step 3: Run the new tests to verify they fail**

Run: `cd web && node --test src/lib/ds-viewer/calibrationPaths.test.ts src/lib/ds-viewer/sensorCalibration.test.ts`
Expected: FAIL because modules do not exist.

- [ ] **Step 4: Implement the pure path resolver**

Create `calibrationPaths.ts` with an allow-list `Set` of the four generic filenames. Reject non-strings, `..`, absolute paths, and anything not in the set; resolve to `<fixturesRoot>/calibration/<name>`.

- [ ] **Step 5: Implement the dev-only route**

Create `web/src/app/api/local-fixtures/calibration/route.ts` with `runtime='nodejs'`, `dynamic='force-dynamic'`, and a GET that 404s unless `isLocalFixtureMode()`. Read the `file` query parameter, call `resolveCalibrationPath(file, path.resolve(process.cwd(), '../fixtures'))`, return 400 for invalid names, `application/octet-stream` for `.u16`/`.bin`, `application/json` for `pixmap_format.json`, and 404 on `ENOENT`. Use `new Response(new Uint8Array(bytes), ...)` like the existing image route.

- [ ] **Step 6: Implement the browser loader**

Create `sensorCalibration.ts`. Default fetch URL: `/api/local-fixtures/calibration?file=...`. Parse the descriptor as `PixmapConfig`, parse pixmap bytes with `parsePixmap`, convert BE u16 buffers with a `DataView`, and return `{ offset, gain, pixmap, mode: 2, gamma: 0.8 }`. Cache the successful promise in a module-level variable; expose a reset function for tests if needed.

- [ ] **Step 7: Register and run the tests**

Add both new test files to the explicit `node --test` list in `web/package.json:9`.
Run: `cd web && node --test src/lib/ds-viewer/calibrationPaths.test.ts src/lib/ds-viewer/sensorCalibration.test.ts`
Expected: PASS.

- [ ] **Step 8: Record the ruling in the ledger**

Append a short Task C2 entry noting the dev-only route, BE conversion, and no fixture mutation. No commit.

---

### Task 3: Clinical acquire helper with status callbacks

**Files:**
- Modify: `web/src/lib/ds-viewer/sensorAdapter.ts`
- Modify: `web/src/lib/ds-viewer/sensorAdapter.test.ts`

**Interfaces:**
- Consumes: `BenchSession`, `DecodeOptions`, `loadClinicalCalibration()`, `retoneMapFrame()`.
- Produces: `ClinicalCaptureMode = 'auto-trigger' | 'immediate'`; `ClinicalCaptureStatus = 'connecting' | 'armed' | 'capturing' | 'ready'`; `ClinicalCaptureResult`; `acquireClinicalRadiograph(options: ClinicalCaptureOptions): Promise<ClinicalCaptureResult>`.

- [ ] **Step 1: Write failing adapter tests**

Add tests that use `createBenchSession({controller})` with the mocked primitive and call a new exported `acquireClinicalRadiograph` with an injected session. Cover:
1. `auto-trigger` from `initialized`: status sequence `['connecting','armed','capturing','ready']`; supplied `calibration` reaches decode; result has `wire`, `decoded`, `luma8`, and `sliders` from `decoded.window` plus gamma `0.8`.
2. `immediate` from `ready` after a first capture: no second arm `CMD_B8` call, status sequence `['capturing','ready']`, and final controller state `ready`.
3. Abort during arm rejects and leaves controller `initialized`.

- [ ] **Step 2: Run the focused tests to verify they fail**

Run: `cd web && node --test src/lib/ds-viewer/sensorAdapter.test.ts --test-name-pattern="acquireClinicalRadiograph"`
Expected: FAIL because the helper is not exported.

- [ ] **Step 3: Extend bench session decode options**

Change `BenchSession.armAndCapture` and `captureAndDecode` option objects to also accept `decodeOptions?: DecodeOptions`. Merge per-call `decodeOptions` over the session default before calling `decodeWire`. Keep existing signal-only calls valid.

- [ ] **Step 4: Implement the helper**

Add the exported types and `acquireClinicalRadiograph`. It must:
- Accept `mode`, optional `calibration`, optional `signal`, optional `onStatus`, and optional injected `session` for tests.
- Use `loadClinicalCalibration()` when `calibration` is omitted.
- Call `session.connectWebUsb()` only when `controller.state === 'disconnected'`; emit `connecting` before that call.
- For `auto-trigger`, emit `armed`, call `armAndCapture({ signal, decodeOptions })`, then emit `capturing` while decoding, and final `ready`.
- For `immediate`, emit `capturing`, call `captureAndDecode({ signal, decodeOptions })`, then `ready`.
- Return `{ ...captureResult, mode, sliders: { f34: decoded.window.f34, f38: decoded.window.f38, gamma: 0.8 }, calibrationApplied: calibration !== undefined }`.

- [ ] **Step 5: Run adapter and package tests**

Run: `cd web && node --test src/lib/ds-viewer/sensorAdapter.test.ts`
Expected: PASS including new helper tests and existing bench tests.
Run: `cd packages/handy-sensor && npm test`
Expected: PASS.

- [ ] **Step 6: Record the ruling in the ledger**

Append a short Task C3 entry noting that the helper reuses `BenchSession` and that status callbacks are UI-facing only. No commit.

---

### Task 4: Local capture persistence and sync/seed protection

**Files:**
- Create: `web/src/lib/ds-viewer/localCapture.ts`
- Create: `web/src/lib/ds-viewer/localCapture.test.ts`
- Modify: `web/src/lib/ds-viewer/db.ts`
- Modify: `web/src/lib/ds-viewer/types.ts`
- Modify: `web/src/lib/ds-viewer/sync.ts`
- Modify: `web/src/lib/ds-viewer/sync.test.ts`
- Modify: `web/src/lib/ds-viewer/localFixtures.ts`
- Modify: `web/src/lib/ds-viewer/localFixtures.test.ts`

**Interfaces:**
- Consumes: `ClinicImage`, `ClinicStudy`, `DecodeOptions`/`DecodedFrame`, `putImageBlob()`.
- Produces: `StoredSensorFrame`, `getSensorFrame(db, imageId)`, `buildCapturedImage(input): ClinicImage`, `saveCapturedRadiograph(db, input, deps?): Promise<ClinicImage>`.

- [ ] **Step 1: Write failing persistence tests**

In `localCapture.test.ts`, using a fake Dexie-like db with `images`, `jpegs`, and `sensorFrames` tables:
- `buildCapturedImage` uses study legacy IDs `78/56`, existing max `legacyImageId=7`, and max `iArrayPos=1`; assert `imageId === 'legacy-78-56-8'`, `legacyImageId === 8`, `iArrayPos === 2`, `storagePath === '78/56/78-56-8.jpg'`, `publicUrl === null`, `isDeleted === false`, `localCapture === true`, `pendingSync === true`, and `annotations` empty.
- `saveCapturedRadiograph` with an injected `encodeJpeg` returns a `Blob`, writes one image row, one cached JPEG, and one sensor frame with the correct `autoWindow` and `gamma`, and protects existing local-capture JPEGs from cache pruning.

- [ ] **Step 2: Write failing sync/seed protection tests**

In `sync.test.ts`, seed a local-capture image row and assert `pullMetadata` keeps it after the server swap, alongside the mapped server row.
In `localFixtures.test.ts`, seed a local-capture row absent from the fixture payload and assert `seedLocalFixtures` neither deletes nor overwrites it, and that `result.removed` excludes it.

- [ ] **Step 3: Run the new tests to verify they fail**

Run: `cd web && node --test src/lib/ds-viewer/localCapture.test.ts src/lib/ds-viewer/sync.test.ts src/lib/ds-viewer/localFixtures.test.ts`
Expected: FAIL because the flag/table/helpers do not exist.

- [ ] **Step 4: Add the data model and Dexie table**

Add optional `localCapture?: boolean` and `pendingSync?: boolean` to `ClinicImage`. Add `StoredSensorFrame` to `db.ts` with fields `imageId`, `width`, `height`, `corrected: Uint16Array`, `autoWindow`, `gamma`, `updatedAt`. Add `sensorFrames!: Table<StoredSensorFrame,string>` and a `version(2)` store declaration `sensorFrames: 'imageId, updatedAt'` while preserving the v1 schema. Export `getSensorFrame(db, imageId)`.

- [ ] **Step 5: Implement the captured-image builder and saver**

Create `localCapture.ts`. `buildCapturedImage` takes `{ study, existingImages, result, sliders, invert }` and computes next legacy image ID and slot from all rows in that study (including soft-deleted rows). `saveCapturedRadiograph` encodes final luma with an injected encoder defaulting to the browser canvas helper, then writes image row, cached JPEG via `putImageBlob(db, id, blob, protectedIds)`, and `sensorFrames` row. Never write a `.del` suffix; soft deletes remain an `isDeleted` flag.

- [ ] **Step 6: Protect local captures during sync and seeding**

In `pullMetadata`, read existing images before the transaction, filter rows with `localCapture === true && pendingSync === true && !isDeleted`, and append them to the mapped server images before `bulkPut`. In `seedLocalFixtures`, exclude those rows from `staleImageIds`, never merge payload fields over them, and include them unchanged in `mergedImages`.

- [ ] **Step 7: Register and run tests**

Add `localCapture.test.ts` to `web/package.json:9`.
Run: `cd web && node --test src/lib/ds-viewer/localCapture.test.ts src/lib/ds-viewer/sync.test.ts src/lib/ds-viewer/localFixtures.test.ts`
Expected: PASS.

- [ ] **Step 8: Record the ruling in the ledger**

Append a short Task C4 entry noting that captures are Dexie-only but tagged for future upload. No commit.

---

### Task 5: Cockpit toolbar action and sensor capture panel

**Files:**
- Modify: `web/src/components/cockpit/Toolbar.actions.ts`
- Modify: `web/src/components/cockpit/Toolbar.actions.test.ts`
- Create: `web/src/components/cockpit/SensorCapturePanel.tsx`
- Modify: `web/src/components/cockpit/Cockpit.tsx`

**Interfaces:**
- Consumes: `acquireClinicalRadiograph`, `retoneMapFrame`, `createPreviewRenderer`, `saveCapturedRadiograph`, active `ClinicStudy`.
- Produces: `capture-sensor` opens the sensor capture panel; panel can arm, immediate-capture, cancel, retone, invert, reset, save, and close.

- [ ] **Step 1: Write failing action-registry tests**

Update `Toolbar.actions.test.ts`: remove `capture-sensor` from `LOCAL_DISABLED` and from the unavailable-capture list; add a test asserting `statusMessageFor('capture-sensor', 'local', false) === ''` and that the action is enabled in local and remote modes. Keep the exact toolbar id and menu order assertions unchanged.

- [ ] **Step 2: Run the focused tests to verify they fail**

Run: `cd web && node --test src/components/cockpit/Toolbar.actions.test.ts`
Expected: FAIL because the command is still disabled/unimplemented.

- [ ] **Step 3: Enable the command**

In `Toolbar.actions.ts`, remove `capture-sensor` from `LOCAL_DISABLED` and add it to `IMPLEMENTED`. Do not add it to `SELECTION_REQUIRED` because capture needs an active study, not an active image.

- [ ] **Step 4: Build the capture panel component**

Create `SensorCapturePanel.tsx` with props `{ study: ClinicStudy | null; images: readonly ClinicImage[]; mode: CockpitMode; onSaved(image: ClinicImage): void; onClose(): void }`. Requirements:
- Canvas rendered through `createPreviewRenderer` at `1200x1600`.
- Status badge maps callback statuses: `connecting` → `Connecting…`, `armed` → `Armed / Waiting for X-Ray`, `capturing` → `Capturing…`, `ready` → `Ready`.
- Buttons: `Arm X-Ray`, `Capture Now`, `Cancel`, `Save to Study`, `Close`.
- `Arm X-Ray` calls `acquireClinicalRadiograph({ mode: 'auto-trigger', onStatus })` with a stored `AbortController`.
- `Capture Now` aborts a pending arm, awaits that promise to settle, then calls `acquireClinicalRadiograph({ mode: 'immediate', onStatus })`.
- `Cancel` aborts the current controller.
- Sliders F34/F38 (0..4095), gamma (0.1..3.0 step 0.05), `Invert` checkbox, `Reset Auto Window`.
- Slider changes call `retoneMapFrame` on the retained decoded frame and render `tonemapped`, applying invert locally when checked.
- `Save to Study` is disabled without an active study or frame; it calls `saveCapturedRadiograph` with current sliders/invert, then `onSaved`.
- On unmount, abort the controller and call `sensorAdapter.disconnect().catch(() => {})`.

- [ ] **Step 5: Wire the cockpit action**

In `Cockpit.tsx`, add `captureOpen` state and a `capture-sensor` branch in `handleAction` that opens the panel. Render `SensorCapturePanel` near `EditorDrawer`. On `onSaved`, re-read `images` from Dexie via `onRefresh()` and close the panel. Pass `activeStudy` and `visibleImages`.

- [ ] **Step 6: Run cockpit action tests and project checks**

Run: `cd web && node --test src/components/cockpit/Toolbar.actions.test.ts src/components/cockpit/MenuBar.commands.test.ts src/lib/ds-viewer/pages.test.ts`
Expected: PASS.
Run: `cd web && npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 7: Record the ruling in the ledger**

Append a short Task C5 entry noting the local-first toolbar enablement and abort-before-immediate behavior. No commit.

---

### Task 6: Sensor-aware F34/F38 controls in the active image editor

**Files:**
- Modify: `web/src/components/editor/XrayCanvas.tsx`
- Modify: `web/src/components/cockpit/EditorDrawer.tsx`

**Interfaces:**
- Consumes: `getSensorFrame()` from `localCapture.ts`; `toneMap()` from `handy-sensor`.
- Produces: When a Dexie sensor frame exists for the active image, the editor shows F34/F38 sliders and uses raw frame tone mapping instead of the JPEG source. Non-captured images keep the existing JPEG filter path unchanged.

- [ ] **Step 1: Load the stored raw frame in XrayCanvas**

In the existing image-load effect, after opening Dexie, call `getSensorFrame(db, image.imageId)`. When present, set sensor state and build the grayscale source from `toneMap(frame.corrected, { gamma: frame.gamma, window: { ...frame.autoWindow, f34: frame.autoWindow.f34, f38: frame.autoWindow.f38 } }).tonemapped`; set `status='ready'` and return before fetching the JPEG.

- [ ] **Step 2: Add true window controls**

Add state `sensorFrame`, `f34`, and `f38`. Add F34/F38 sliders (0..4095) to the existing control grid, visible only for sensor frames. A separate effect re-tonemaps the stored corrected frame whenever `f34`, `f38`, or `gamma` changes without touching `decoded.corrected`. `Reset filters` and `Reset Auto Window` restore `autoWindow.f34/f38` and `autoWindow.gamma` (fallback `0.8`). Existing invert continues to work after tone mapping; JPEG images keep the current `applyGamma` path.

- [ ] **Step 3: Keep annotation persistence unchanged**

Do not add window fields to `ImageAnnotations` or server sync; window controls are transient preview state. `EditorDrawer.tsx` needs no functional change unless typecheck requires passing a prop; prefer no change.

- [ ] **Step 4: Verify editor source and project checks**

Run: `cd web && node --test src/components/editor/filters.test.ts src/lib/ds-viewer/localCapture.test.ts`
Expected: PASS.
Run: `cd web && npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 5: Record the ruling in the ledger**

Append a short Task C6 entry noting that raw frame re-windowing is transient and local-only. No commit.

---

### Task 7: Full verification and handoff

**Files:**
- Modify: `artifacts/sdd/IMPLEMENTATION_PLAN/progress.md`

**Interfaces:**
- Consumes: all prior tasks.
- Produces: a verified working tree and final ledger entries; no commits.

- [ ] **Step 1: Run package tests**

Run: `cd packages/handy-sensor && npm test`
Expected: PASS, all tests green.

- [ ] **Step 2: Run web tests, typecheck, and build**

Run: `cd web && npm test`
Expected: PASS, all tests green.
Run: `cd web && npx tsc --noEmit`
Expected: exit 0.
Run: `cd web && npm run build`
Expected: successful Next build including `/sensor-test`.

- [ ] **Step 3: Run Python and hygiene checks**

Run: `python -m pytest python/tests -q`
Expected: PASS.
Run: `git diff --check`
Expected: exit 0 (benign LF/CRLF notes are acceptable if no whitespace errors).
Recheck protected baseline SHA-256 manifest and scan all newly authored text files for the redacted identifier/secret patterns; expected 0 findings.

- [ ] **Step 4: Review the working tree**

Run: `git status --short`
Expected: only intended source/docs/test changes plus the pre-existing untracked plan/ledger/artifact files; no fixture or protected-file modification, no commit/push.

- [ ] **Step 5: Final ledger entry**

Append a final verification block to `artifacts/sdd/IMPLEMENTATION_PLAN/progress.md` with exact command outcomes and any honestly reported unproven constraints. No commit.
