# Gate 6 — Web Capture Outbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make locally captured radiographs render instantly from protected IndexedDB bytes and sync in the background to Supabase without changing stable Dexie primary keys or ever writing to the clinical `patients` table.

**Architecture:** A lib-owned `captureSync.ts` worker processes a Dexie v3 `syncOutbox` with a module-level single-flight guard; a thin cockpit hook wires boot/online/visibility/manual triggers and shows queue status. `pullMetadata()` reconciles remote rows by `remoteId`/`legacy_image_id` onto stable local `imageId`/`studyId`, and remote UUIDs are stored only in `remoteId` so `sensorFrames`, `db.pendingSync`, and UI selections never orphan.

**Tech Stack:** Next.js 15 (pin stays `15.5.29`), React 19, Dexie 4 v3 schema, `@supabase/supabase-js`, Clerk access tokens, `node:test`.

**Spec:** `docs/SUPABASE_SYNC_PLAN.md` §3 (Part B), §3.3 rules 1–7, §3.4; gate acceptance at §4 Gate 6.

## Global Constraints

- Writable allow-list is exactly `dental_studies`, `dental_images`, and Storage bucket `diamond_xrays`; **zero** inserts/upserts/updates/deletes against `patients` or any other non-DS-Viewer table.
- `web/` uses only `createDentalClient()` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, Clerk token). `SUPABASE_SERVICE_ROLE_KEY` must have **0** occurrences in `web/src/**` and `.next/`.
- Stable Dexie keys: `imageId = legacy-<patient>-<study>-<seq>` and the provisional `studyId` never change; Supabase UUIDs go into `remoteId?: string` only.
- Existing v1/v2 Dexie stores stay intact; upgrade is additive at `version(3)`.
- Keep Next.js on `15.5.29`; do **not** upgrade `next` to v16 or run `npm audit fix --force`.
- Add `*.egg-info/` to `.gitignore`; also ignore `.superpowers/` ledger scratch.
- Every new production behavior gets a RED test first; run the whole `npm test` suite after each task's focused run.
- One fixed backoff schedule: `nextAttemptDelayMs(attempt) = Math.min(60_000 * 2 ** Math.min(Math.max(attempt - 1, 0), 5), 3_600_000)`.

## Review Focus

- A remote row for a locally pending capture arrives with a UUID `id`: `pullMetadata()` must match it by `legacy_image_id`/`remoteId`, keep the local row verbatim, and not create a second image → pinned in Task 5.
- A synced image is remotely soft-deleted while a pending annotation patch exists: remote `is_deleted = true` wins for synced rows, patch still overlays metadata, blobs of non-protected deleted rows are dropped → Task 5.
- A capture save, blob write, raw frame, and outbox row must commit atomically; a partial write would orphan the UI's only copy → Task 2.
- Network failure must leave the image renderable, keep `pendingSync: true`, and schedule retry without blocking the cockpit → Task 4.
- `flushPendingSync()` still filters by remote UUID for historical rows; a synced local capture must be found by `remoteId` or `legacy_image_id` and must include `metadataPatch` → Task 6.
- Browser bundle must not contain the service-role key name → Task 8.

---

### Task 1: v3 schema, types, protection guard, ignore rules, plan wording

**Files:**
- Modify: `web/src/lib/ds-viewer/types.ts`
- Modify: `web/src/lib/ds-viewer/db.ts`
- Modify: `web/src/lib/ds-viewer/localCaptureGuard.ts`
- Modify: `.gitignore`
- Modify: `docs/SUPABASE_SYNC_PLAN.md:352`
- Test: `web/src/lib/ds-viewer/schemaV3.test.ts` (create)

**Interfaces:**
- Consumes: current `ClinicImage`, `ClinicStudy`, `ViewerDatabase`.
- Produces: `SyncStatus = 'pending' | 'in-flight' | 'synced' | 'failed'`; `MetadataPatch` with optional `iComments`, `tLocationRaw`, `teethUniversal`, `dentition`; `CaptureBlobRecord { imageId, blob, updatedAt }`; `CaptureOutboxRecord { id, kind: 'capture' | 'soft-delete', imageId, study: ClinicStudy | null, status: 'queued' | 'in-flight' | 'failed', attempts, nextAttemptAt, lastError, createdAt, updatedAt }`; `PendingSyncRecord.metadataPatch?: MetadataPatch`; `getCaptureBlob(db, imageId)`, `getDisplayBlob(db, image)`, `canUsePublicUrl(image)`; `ViewerDatabase.verno === 3`.

- [ ] **Step 1: Write the failing test** in `schemaV3.test.ts`: construct `new ViewerDatabase()` and assert `db.verno === 3`, table names include `patients, studies, images, jpegs, pendingSync, sensorFrames, syncOutbox, captureBlobs`; assert `isProtectedLocalCapture` is true for non-deleted local captures with `pendingSync: true` or `syncStatus` of `undefined`/`'pending'`/`'in-flight'`/`'failed'`, false for `syncStatus: 'synced'` with `pendingSync !== true`, and false for deleted rows; assert `getDisplayBlob` returns the `captureBlobs` bytes before `jpegs` bytes with an in-memory table fake, and `canUsePublicUrl` is false for protected captures and true for synced rows.
- [ ] **Step 2: Run** `node --test src/lib/ds-viewer/schemaV3.test.ts` from `web/` and watch it fail (`verno` 2 / exports missing).
- [ ] **Step 3: Add the types, v3 stores, table declarations, helpers, guard, and ignore entries** exactly as named above; v3 `.stores()` repeats every v1/v2 store verbatim and appends `syncOutbox: 'id, imageId, status, createdAt, nextAttemptAt'` and `captureBlobs: 'imageId, updatedAt'`. `getDisplayBlob` checks `captureBlobs` then `jpegs`; `canUsePublicUrl = !isProtectedLocalCapture(image) && (image.syncStatus ?? 'synced') === 'synced'`.
- [ ] **Step 4: Update `docs/SUPABASE_SYNC_PLAN.md` §3.3 rule 3** to: "For any remote row, match a local row when `local.remoteId === remote.id` or `local.legacyImageId === Number(remote.legacy_image_id)` (studies by `remoteId` or `legacyPatientId`/`legacyStudyId`); keep the stable local `imageId`/`studyId`, store the remote UUID in `remoteId`, and skip the remote version entirely for protected local captures."
- [ ] **Step 5: Run focused test then whole suite**; expected both PASS except the known pre-existing `sensorCalibration.test.ts` CRLF fixture drift (recorded in the ledger).
- [ ] **Step 6: Commit** `git add .gitignore docs/SUPABASE_SYNC_PLAN.md web/src/lib/ds-viewer/{types.ts,db.ts,localCaptureGuard.ts,schemaV3.test.ts} && git commit -m "feat(gate6): Dexie v3 schema and local-capture protection"`.

### Task 2: atomic capture save and blob precedence in the editor

**Files:**
- Modify: `web/src/lib/ds-viewer/localCapture.ts`
- Modify: `web/src/components/editor/XrayCanvas.tsx`
- Test: `web/src/lib/ds-viewer/localCapture.test.ts`

**Interfaces:**
- Consumes: Task 1 `CaptureOutboxRecord`, `getDisplayBlob`, `canUsePublicUrl`.
- Produces: `saveCapturedRadiograph(db, input, deps: CaptureSaveDeps & { triggerDrain?: () => void; now?: () => number })`, `CaptureSaveDeps.triggerDrain` defaults to `requestCaptureOutboxDrain()` from Task 3; outbox rows use `id = 'capture:<imageId>'`, `kind: 'capture'`, `status: 'queued'`, `attempts: 0`, `nextAttemptAt: now()`, `lastError: null`.

- [ ] **Step 1: Add RED tests** to `localCapture.test.ts`: extend the fake db with `captureBlobs` and `syncOutbox` tables and record transaction table names; assert one `rw` transaction over `images, captureBlobs, sensorFrames, syncOutbox`, that `images` has `syncStatus: 'pending'`, `pendingSync: true`, `publicUrl: null`, that `captureBlobs` holds the encoded JPEG, that `jpegs` is NOT written, that `sensorFrames` is intact, that the outbox row fields match the contract, and that `triggerDrain` is invoked exactly once without being awaited.
- [ ] **Step 2: Run** `node --test src/lib/ds-viewer/localCapture.test.ts`; watch it fail on missing `syncStatus`/blob table/outbox row.
- [ ] **Step 3: Rewrite `saveCapturedRadiograph`** to encode first, then perform one `db.transaction('rw', db.images, db.captureBlobs, db.sensorFrames, db.syncOutbox, ...)`; after commit call `void triggerDrain()` (default dynamic import of `requestCaptureOutboxDrain`). `buildCapturedImage` adds `syncStatus: 'pending'`.
- [ ] **Step 4: Update `XrayCanvas.tsx`** to load via `getDisplayBlob(db, image)` and gate `image.publicUrl` behind `canUsePublicUrl(image)` for both display and cache warming.
- [ ] **Step 5: Run focused test + whole suite**; expected new tests PASS, existing localCapture tests PASS after their JPEG assertion is updated to `captureBlobs`.
- [ ] **Step 6: Commit** `git commit -m "feat(gate6): atomic local capture persistence and outbox enqueue"`.

### Task 3: capture outbox worker — happy path

**Files:**
- Create: `web/src/lib/ds-viewer/captureSync.ts`
- Test: `web/src/lib/ds-viewer/captureSync.test.ts` (create)

**Interfaces:**
- Consumes: Task 1 outbox/blob tables, Task 2 outbox rows, `createDentalClient()`, `STORAGE_BUCKET`.
- Produces: `DrainResult { pushed, failed, deferred }`; `nextAttemptDelayMs(attempt)`; `buildCaptureObjectPath(study, image)` returning `<patient>/<study>/<patient>-<study>-<image>.jpg`; `drainCaptureOutbox(client, db, deps?: { now?: () => number })`.

- [ ] **Step 1: Write RED tests** with an in-memory db fake (`syncOutbox`, `images`, `studies`, `captureBlobs`, `jpegs`, `transaction`) and a chainable fake Supabase client exposing `from('dental_studies').upsert(...).select('id').single()`, `storage.from(bucket).upload(path, blob, { upsert: true })`, `.getPublicUrl(path)`, and `from('dental_images').upsert(...).select('id').single()`. Assert: study upsert conflict key `legacy_patient_id,legacy_study_id`; storage path and `upsert: true`; image upsert conflict key `legacy_image_id` and payload contains `study_id` remote UUID, `image_path`, `public_url`, `file_size`, `mime_type`, mapped legacy fields, pending annotations/metadata patch; final commit keeps stable `imageId`, sets `remoteId`, `publicUrl`, `storagePath`, `syncStatus: 'synced'`, `pendingSync: false`, copies blob into `jpegs`, deletes `captureBlobs` and outbox row in one transaction; result `{ pushed: 1, failed: 0, deferred: 0 }`.
- [ ] **Step 2: Run** the new test file and watch it fail on missing module.
- [ ] **Step 3: Implement `drainCaptureOutbox`** with the fixed five-step sequence in §3.2; skip rows with `nextAttemptAt > now`; mark outbox `in-flight` before network work; omit `captured_by` so the Postgres default populates it; issue no request to any table other than `dental_studies`/`dental_images`.
- [ ] **Step 4: Run focused test + whole suite**; expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(gate6): capture outbox worker happy path"`.

### Task 4: failure handling, backoff, single-flight, triggers

**Files:**
- Modify: `web/src/lib/ds-viewer/captureSync.ts`
- Test: `web/src/lib/ds-viewer/captureSync.test.ts`

**Interfaces:**
- Consumes: Task 3 `drainCaptureOutbox`.
- Produces: `requestCaptureOutboxDrain(): Promise<DrainResult | null>`; `installCaptureSyncTriggers(): () => void`; `captureQueueCounts(db): Promise<{ pending: number; failed: number }>`; `soft-delete` jobs handled by the same worker.

- [ ] **Step 1: Add RED tests**: (a) storage upload rejects with `new TypeError('Failed to fetch')` → result `deferred: 1`, image still renderable with `pendingSync: true`, `syncStatus: 'failed'`, outbox attempts 1 and `nextAttemptAt === now + nextAttemptDelayMs(1)`; (b) non-network error → `failed: 1`; (c) `nextAttemptAt` in the future skips the row; (d) two concurrent `requestCaptureOutboxDrain()` calls produce one drain; (e) `installCaptureSyncTriggers()` reacts to `online` and visible `visibilitychange` and its cleanup removes listeners; (f) `soft-delete` job issues an update only to `dental_images.is_deleted`, then marks local `isDeleted: true`, `syncStatus: 'synced'`, removes outbox row.
- [ ] **Step 2: Run** the focused test file; watch the new tests fail.
- [ ] **Step 3: Implement** module-level `let inFlight: Promise<DrainResult> | null`, deferred/failed classification on `Failed to fetch`/`network`/`offline`/`AbortError`, attempts/backoff update in a Dexie transaction, `installCaptureSyncTriggers`, `captureQueueCounts`, and the `soft-delete` branch.
- [ ] **Step 4: Run focused test + whole suite**; expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(gate6): outbox retry, triggers and soft-delete handling"`.

### Task 5: conflict-safe `pullMetadata()` with stable-key reconciliation

**Files:**
- Modify: `web/src/lib/ds-viewer/sync.ts`
- Test: `web/src/lib/ds-viewer/sync.test.ts`

**Interfaces:**
- Consumes: Task 1 guard/`canUsePublicUrl`, Task 4 outbox records; existing `pullMetadata(client, db)`.
- Produces: `pullMetadata` return `{ studies, images }` unchanged in shape; protected images skip remote overwrites; synced rows adopt `remoteId` while keeping local PKs.

- [ ] **Step 1: Add RED tests for all seven §3.3 rules** to `sync.test.ts`: (1) empty server still throws/leaves Dexie untouched; (2) pending capture with comments/TLocation/annotations and a UUID remote row keeps all local values and `publicUrl: null`; (3) remote `is_deleted = true` propagates for synced rows and drops non-protected `jpegs`/`captureBlobs` but not for pending rows; (4) newest pending `metadataPatch` + annotations overlay older remote values on a synced row while `publicUrl` stays; (5) parent study/patient of a pending capture survive a pull that omits them; (6) one `rw` transaction swaps studies/images and leaves `patients`, `captureBlobs`, `pendingSync` untouched; (7) remote UUID adoption keeps the stable local `imageId`/`studyId`, `sensorFrames`, `db.pendingSync`, and an externally held selected id valid, with `remoteId` set from remote `id`.
- [ ] **Step 2: Run** `node --test src/lib/ds-viewer/sync.test.ts`; watch the new tests fail.
- [ ] **Step 3: Implement** the ordered rules: build maps `localByRemoteId` and `localByLegacyId`; partition protected with `isProtectedLocalCapture` plus `pendingSync === true || (syncStatus ?? 'pending') !== 'synced'`; for matched synced rows spread remote metadata onto the **local** row (preserving stable keys and blobs) and set `remoteId`; for unmatched remote rows keep current mapping and add `remoteId: row.id`; overlay latest pending annotations and `metadataPatch`; retain local parents; soft-delete blob cleanup only for newly deleted non-protected rows; one transaction.
- [ ] **Step 4: Run focused test + whole suite**; expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(gate6): conflict-safe metadata pull with remoteId reconciliation"`.

### Task 6: metadata patch queue and flush reconciliation

**Files:**
- Modify: `web/src/lib/ds-viewer/syncAnnotations.ts`
- Modify: `web/src/lib/ds-viewer/flushSync.ts`
- Modify: `web/src/lib/ds-viewer/localFixtures.ts`
- Test: `web/src/lib/ds-viewer/syncAnnotations.test.ts`, `web/src/lib/ds-viewer/flushSync.test.ts`

**Interfaces:**
- Consumes: Task 1 `MetadataPatch`, Task 5 pull overlay.
- Produces: `queueMetadataPatch(db, imageId, patch: MetadataPatch)`; `queueAnnotationSave(db, imageId, annotations, metadataPatch?: MetadataPatch)`; `flushPendingSync(client, db)` payload includes mapped patch columns and targets `remoteId` or `legacy_image_id`.

- [ ] **Step 1: Add RED tests**: queue a patch and assert `db.pendingSync` row has `metadataPatch`; flush a queued patch and assert the `dental_images.update` payload has `annotations_json`, `i_comments`, `t_location_raw`, `teeth_universal`, `dentition` and the `.eq` target is the image's `remoteId` (falling back to `legacy_image_id` when absent), and that the queue row is deleted only after success; a failing update keeps the queue row.
- [ ] **Step 2: Run** both focused test files; watch failures.
- [ ] **Step 3: Implement** `queueMetadataPatch`, extend `queueAnnotationSave`, map patch fields to snake_case in `flushPendingSync`, and wire `saveImageComments()` to queue `{ iComments: comments }`.
- [ ] **Step 4: Run focused tests + whole suite**; expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(gate6): flush local metadata patches with stable-key targeting"`.

### Task 7: cockpit hook, status badge, manual retry

**Files:**
- Create: `web/src/components/cockpit/useCaptureOutbox.ts`
- Modify: `web/src/components/cockpit/AuthenticatedCockpit.tsx`
- Test: `web/src/lib/ds-viewer/cockpitSync.test.ts` (create; source-level assertions matching the repo's existing `pages.test.ts` style)

**Interfaces:**
- Consumes: Task 4 `requestCaptureOutboxDrain`, `installCaptureSyncTriggers`, `captureQueueCounts`.
- Produces: `useCaptureOutbox(enabled: boolean): { pending: number; failed: number; syncing: boolean; retry: () => void }`.

- [ ] **Step 1: Write RED source-assertion tests** that `useCaptureOutbox.ts` imports and uses all three Task 4 APIs, cleans up listeners, and that `AuthenticatedCockpit.tsx` calls `useCaptureOutbox(isSignedIn === true)`, renders `Retry sync`, and renders queued/failed counts.
- [ ] **Step 2: Run** the new test file; watch it fail.
- [ ] **Step 3: Implement** the hook (boot drain once auth is ready, listeners with cleanup, counts refreshed after drain and on interval-free events, `retry` calls `requestCaptureOutboxDrain`) and add the compact badge/button to the cockpit header; never block rendering on the drain promise.
- [ ] **Step 4: Run focused test + whole suite**; expected PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(gate6): wire cockpit outbox status and retry triggers"`.

### Task 8: full verification and zero-secret check

**Files:** none unless a verification failure requires a fix.

- [ ] **Step 1: Run** `npm.cmd test` from `web/`; expected all tests pass except the ledgered pre-existing CRLF fixture drift, which must be reported by name.
- [ ] **Step 2: Run** `npx.cmd tsc --noEmit`; expected exit 0.
- [ ] **Step 3: Run** `npm.cmd run build`; expected exit 0 on Next.js 15.
- [ ] **Step 4: Run** zero-reference scan over `web/src` and `web/.next` for `SUPABASE_SERVICE_ROLE_KEY`; expected exactly 0 matches. Also assert `package.json` still pins `next` to `15.5.29`.
- [ ] **Step 5: Record results** in `.superpowers/sdd/2026-11-30-gate6-web-outbox/progress.md`; no further commit unless a fix was needed.
