# Supabase Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Define a safe, copy-only historical migration from the production `C:\DS Viewer` tree into Supabase and a local-first bidirectional sync design for the `web/` cockpit.

**Architecture:** Part A stages a verified snapshot and uploads it with an idempotent, resumable ledger; it never writes to the production tree. Part B extends the existing Dexie mirror with a capture outbox so a radiograph renders immediately from local bytes, then uploads its blob and metadata in the background while `pullMetadata` treats every unsynced row as locally authoritative.

**Tech Stack:** Python 3 `sqlite3` backup API + SHA-256, PowerShell/Node-free staging verifier, Supabase PostgREST + Storage REST, Next.js 15, Dexie v2→v3, `@supabase/supabase-js`, Clerk access tokens, existing `node:test` and `python -m pytest` suites.

**Spec:** `DS_VIEWER_SPEC.md` §§2.1–2.4; `docs/superpowers/plans/2026-11-28-local-first-webusb-clinical-capture.md`; `scripts/supabase/001_legacy_columns.sql`; `scripts/supabase/002_single_tenant_clerk.sql`.

## Global Constraints

- This step is planning only: write **only** `docs/SUPABASE_SYNC_PLAN.md`.
- Do not modify, move, delete, or execute any file inside `C:\DS Viewer` or `C:\opencode\DS Viewer` during this step.
- Do not copy files or run upload scripts yet; all staging/upload actions below are future gates.
- Never reproduce credential values or protected device identifiers. Use environment variable names only: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- Production tree reads are read-only. The future staging root is `artifacts/prod-staging/`, already ignored by `.gitignore`.
- Browser code must never receive `SUPABASE_SERVICE_ROLE_KEY`; only the one-time Python migration may use it.
- Baseline-protected files, source fixtures, and vendor files stay untouched.

## Review Focus

- Active SQLite lock or in-place copy could corrupt the historical snapshot; pin with the SQLite backup API, `PRAGMA integrity_check`, and a SHA-256 manifest before any upload.
- `.del` files represent soft-deleted images; pin metadata-only migration and explicitly forbid uploading deleted blobs.
- An unsynced local capture could be clobbered by `pullMetadata`; pin local-wins behavior for every row whose `syncStatus !== 'synced'`.
- A capture's parent study/patient could be removed by sync or seeding; pin parent retention for pending captures.
- Service-role leakage into the browser bundle would be catastrophic; pin a grep/build check that no server-only key name appears in client output.

---

## 1. Read-Only Audit of Existing Production & Web Schemas

### 1.1 Sources inspected

All reads below were non-mutating.

| Source | What was inspected |
|---|---|
| `C:\DS Viewer\supabase_upload_direct.py` | Storage-only uploader: env names, bucket creation, HEAD-before-upload, extension filter, `.del` exclusion, rate-delay loop. |
| `C:\DS Viewer\realtime_supabase_sync.py` | File watcher + SQLite poller; patient/study dicts; `dental_studies` / `dental_images` insert shapes; service-role vs anon-key split. |
| `C:\DS Viewer\Data\upload_studies_complete.py` | Legacy simulated uploader; hardcoded patient list; `Study` query; directory scan. Not an authoritative Supabase writer. |
| `C:\DS Viewer\SUPABASE_README.md` | Documented tables, `diamond_xrays` bucket, public URL pattern, RLS claims. Referenced `setup_supabase_schema.sql` is **not present** in the inspected tree; claims are treated as unverified. |
| `DS_VIEWER_SPEC.md` §§2.1–2.4 | Observed SQLite schema, soft-delete lifecycle, layout/TLocation semantics, and on-disk filename conventions. |
| `web/src/lib/ds-viewer/db.ts`, `types.ts`, `sync.ts`, `localCapture.ts`, `localCaptureGuard.ts`, `syncAnnotations.ts`, `flushSync.ts` | Dexie v2 schema, local-capture flags, metadata pull, annotation outbox. |
| `scripts/import-hdata.ts`, `scripts/supabase/001_legacy_columns.sql`, `scripts/supabase/002_single_tenant_clerk.sql` | Current repo-side Supabase column contract, upsert keys, and Clerk RLS policies. |

### 1.2 Production script findings

| Finding | Evidence and implication |
|---|---|
| Storage-only uploader is already idempotent by path. | `supabase_upload_direct.py` HEADs `<bucket>/<relative path>` before POST, uses `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_BUCKET`, and skips dotfiles/`.del`. It writes no DB rows. Reuse its path convention but not its in-place source scanning. |
| Realtime sync splits privileges correctly in intent. | `realtime_supabase_sync.py` uses `SUPABASE_SERVICE_ROLE_KEY` for PostgREST and `SUPABASE_KEY` for Storage. Mirror this split: service role stays in the one-time Python migration; browser uses anon key + Clerk token. |
| Realtime study insert is not a faithful legacy mirror. | It sets `study_date` to "now", derives `study_number` from the largest directory name, and stuffs description/comments into `notes`. It does not write `legacy_patient_id`/`legacy_study_id`. Do not use it as the historical mapper. |
| Realtime patient insert is not observed. | New patients are built into a cache dict but the inspected code only inserts `dental_studies`. Preserve patient fields denormalized on studies, and write the `patients` table only if it exists in the target project. |
| `Data\upload_studies_complete.py` is a placeholder. | It includes `YOUR_UPLOAD_API_ENDPOINT` / `YOUR_API_KEY` placeholders, simulates success, ignores `SDeleted`/`IDeleted`, and includes `.dcm`/`.bmp`. Treat it as historical context only. |
| Public bucket policy is documented but schema SQL is absent. | `SUPABASE_README.md` says `diamond_xrays` is public with SELECT for everyone and INSERT for authenticated users. Validate actual bucket/policies in the target project during Gate 0; do not assume the README is current. |
| Legacy delete lifecycle is soft. | Spec §2.3: UI sets `PDeleted`/`SDeleted`/`IDeleted = 1` and renames image files with `.del`. Spec §2.4 gives `Images\<PatientID>\<StudyID>\<PatientID>-<StudyID>-<ImageID>.jpg`. |

### 1.3 Web schema and sync findings

| Area | Current behavior |
|---|---|
| Dexie v2 stores | `patients` keyed by `legacyPatientId`; `studies` by `studyId`, `legacyPatientId`, `patientNo`; `images` by `imageId`, `studyId`, `[studyId+iArrayPos]`; `jpegs` LRU cache; `pendingSync` annotation queue; `sensorFrames` raw calibrated frames. |
| Local capture | `saveCapturedRadiograph()` writes a `ClinicImage` with `localCapture: true`, `pendingSync: true`, `publicUrl: null`, route-local `storagePath` `patient/study/file.jpg`, plus JPEG blob and raw sensor frame. |
| Protection guard | `isProtectedLocalCapture()` is true only for `localCapture === true && pendingSync === true && !isDeleted`. `pullMetadata`, `seedLocalFixtures`, and JPEG cache pruning use it to avoid destroying un-uploaded captures and their parent study/patient. |
| Pull safety | `pullMetadata()` pages 1000 rows at a time, refuses to swap an empty server result into a non-empty mirror, merges newest `pendingSync` annotations into pulled rows, keeps protected local captures verbatim, and retains their absent server studies. |
| Annotation outbox | `queueAnnotationSave()` writes `db.images` and appends to `db.pendingSync`; `flushPendingSync()` updates `dental_images.annotations_json` and removes queue rows only after success. |
| Supabase client | `createDentalClient()` uses `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` with a Clerk-backed access-token getter, no session persistence, and no service-role key. |
| Repo migrations | `001` adds nullable legacy columns and unique indexes on `(legacy_patient_id, legacy_study_id)` and `legacy_image_id`. `002` enables RLS and grants `authenticated` SELECT and UPDATE on both dental tables. No INSERT policy is present. |
| Importer | `scripts/import-hdata.ts` already maps HData rows to the locked columns, uploads to `diamond_xrays/<patient>/<study>/<file>`, upserts studies on the composite legacy key, reads existing `annotations_json` before image upsert, and accepts `serviceRoleKey` by injection rather than reading env itself. |

### 1.4 Field-by-field mapping

`Supabase today` below means the base columns documented in production plus the additive repo migrations. `Dexie today` means `web/src/lib/ds-viewer/types.ts` after Approach 1. `Planned action` is the contract Part A and Part B must implement.

#### Patient

| Legacy `Patient` field | Supabase today | Dexie today | Planned action |
|---|---|---|---|
| `PatientID` (PK) | `patients.patient_id` convention; `dental_studies.legacy_patient_id`; legacy `paciente_id` fallback | `patients.legacyPatientId`, `studies.legacyPatientId` | Keep as the immutable reconciliation key. Never substitute `PatientNo`. |
| `PatientNo` | `patients.patient_no`; `dental_studies.patient_no`; legacy `paciente_id` | `patients.patientNo`, `studies.patientNo` | Copy verbatim. It is user-visible, not a primary key. |
| `FirstName`, `LastName` | `patients.first_name`, `last_name`, `full_name`; `dental_studies.patient_name`, `patient_first_name`, `patient_last_name` | `patients.firstName`, `lastName`; `studies.patientName` | Write both denormalized study fields and the patient row when the table exists. |
| `PDeleted` | Not propagated by production realtime; repo importer folds it into `dental_studies.is_deleted` | `patients.isDeleted` | Stage it. Treat studies/images under a deleted patient as `is_deleted = true`; never surface them in the viewer. |
| `Email`, `Address`, `Phone`, `PComments`, `PCreatedOn`, `PinYin` | Documented on `patients`; absent from web pull columns | Not modeled | Preserve in the `patients` table if present; otherwise record in staging metadata only. Do not invent web UI fields. |

#### Study

| Legacy `Study` field | Supabase today | Dexie today | Planned action |
|---|---|---|---|
| `StudyID` (PK) | `dental_studies.id` is the UUID remote PK; `legacy_study_id` is the reconciliation column; production also derives `study_number` and `directory_name` | `studies.studyId`, `studies.legacyStudyId` | Upsert on `(legacy_patient_id, legacy_study_id)`, return the UUID `id`, and use that UUID for child image rows. |
| `PatientID` | `legacy_patient_id`, legacy `paciente_id`, `patient_id` | `studies.legacyPatientId` | Join to `Patient.PatientID`; propagate parent deletion. |
| `StudyDate` | `study_date`, `actual_study_date` | `studies.studyDate` | Preserve the legacy string in both columns. Do not follow the production realtime script's "now" timestamp. |
| `SAlignment` | `s_alignment text` | `studies.sAlignment` (number) | Store as text remotely, parse with `asFiniteNumber()` in web. It is a layout template code, not a row count. |
| `SDescription` | `s_description` | `studies.sDescription` | Copy verbatim; used for layout labels. |
| `SComments` | `s_comments`; production `notes` | `studies.sComments` | Copy to `s_comments`; also mirror into `notes` only when maintaining production compatibility. |
| `SDeleted` | `dental_studies.is_deleted` | `studies.isDeleted` | `true` when `SDeleted = 1` or parent `PDeleted = 1`. Soft-deleted studies stay in Dexie but are hidden. |

#### Image

| Legacy `Image` field | Supabase today | Dexie today | Planned action |
|---|---|---|---|
| `ImageID` (PK) | `dental_images.id` UUID; `legacy_image_id text` with unique index | `images.imageId`, `images.legacyImageId` | Upsert on `legacy_image_id`. Live captures keep `legacy-<patient>-<study>-<image>` until their first successful upload, then adopt the returned UUID. |
| `StudyID`, `PatientID` | `dental_images.study_id` UUID; `clinic_id`; `image_path` | `images.studyId`, `images.clinicId`, `images.storagePath` | Resolve `study_id` from the study upsert before writing image metadata. |
| `IArrayPos` | `i_array_pos integer` | `images.iArrayPos` | Preserve 0-based slot, including duplicates/re-takes. New capture IDs and slots continue the max across soft-deleted rows. |
| `TLocation` | `t_location_raw text`, `teeth_universal int[]`, `dentition text` | `images.tLocationRaw`, `teethUniversal`, `dentition` | Preserve the raw flag string byte-for-byte; decode with `tlocation.ts` only for the derived columns. Do not reinterpret as FDI. |
| `IComments` | `i_comments` | `images.iComments` | Copy verbatim. Local edits remain in Dexie until explicitly queued. |
| `AcquireMode` | `acquire_mode integer` | `images.acquireMode` | Preserve observed `1`, `4`, `7` values; local captures currently use `null`. |
| `ImageDate` | No dedicated column today | No dedicated field today | Add nullable `image_date text` to `dental_images` (Gate 5) and store the raw legacy value. Optionally add `i_modify_date text` for `IModifyDate`. |
| `IDeleted` | `dental_images.is_deleted` | `images.isDeleted` | `true` when `IDeleted = 1`, parent `SDeleted/PDeleted = 1`, or a `.del` file is present. Propagate cleanly on pull. |
| `.del` file convention | No object uploaded today; production uploader skips `.del` | No blob field; only `isDeleted` | Stage metadata only. Optionally archive the `.del` bytes under `deleted-blobs/` for audit; never upload them to `diamond_xrays`. |
| `ImageType`, `bRecording` | Not mapped | Not modeled | Record in staging metadata; do not block migration. Optional additive columns may be added later if a clinical consumer appears. |
| JPEG blob | `image_path`, `public_url`; production also sets `file_size`, `mime_type`; Storage key `diamond_xrays/<patient>/<study>/<patient>-<study>-<image>.jpg` | `images.storagePath`, `images.publicUrl`, `jpegs` blob cache | Deterministic key is the single source of truth. Pending live captures have `publicUrl: null` and a protected local blob. |
| New-app annotations | `annotations_json jsonb` | `images.annotations`, `pendingSync` queue | Historical migration reads existing `annotations_json` before upsert so new-app edits are never overwritten. Pull merges newest pending snapshot over remote rows. |

---

## 2. Part A — Safe Copy-Only Staging & Historical Upload Pipeline

### 2.1 Copy-only staging script

Create `scripts/stage_production_ds_viewer.py`.

**Interfaces**

- Consumes: `--source-root` (default `C:\DS Viewer`), `--staging-root` (default `artifacts/prod-staging`), `--verify-only`.
- Produces: `artifacts/prod-staging/Data/HData.db`, `artifacts/prod-staging/Images/<PatientID>/<StudyID>/<file>.jpg`, optional `artifacts/prod-staging/deleted-blobs/Images/...`, and `artifacts/prod-staging/manifest.json`.
- No network calls, no Supabase imports, no writes to `--source-root`.

**Exact copy rules**

| Rule | Behavior |
|---|---|
| Database snapshot | Open source with `sqlite3.connect('file:<path>?mode=ro', uri=True)` and `sqlite3.connect(staging/Data/HData.db)`, then call `src.backup(dst)`. Run `PRAGMA integrity_check` on the destination. Never `shutil.copy2()` a live `HData.db`. |
| Image allow-list | Enumerate `Image` rows joined to `Study`/`Patient`. For each row derive `<PatientID>/<StudyID>/<PatientID>-<StudyID>-<ImageID>.jpg`. Copy only that active `.jpg` when the row is not soft-deleted and the file exists. |
| Soft-deleted rows | If `IDeleted/SDeleted/PDeleted = 1` or only the `.del` file exists, write metadata with `is_deleted = true`; do not copy an active `.jpg` to the upload set. Archive the `.del` bytes only under `deleted-blobs/` for audit. |
| Missing files | Record `status: "missing"` in the manifest and exclude from upload. Never synthesize a blob. |
| Exclusions | Never stage `.venv/`, `Temp/`, `backups/`, `Uploads/`, `.env*`, executables, DLLs, driver/codec/tool directories, calibration binaries, or captured diagnostic artifacts. Use an allow-list so a new accidental directory cannot slip in. |
| Verification | For every staged byte file, hash source and destination with SHA-256 before writing the manifest. Any mismatch aborts staging and removes only the destination file. For the database, record source hash, snapshot hash, integrity result, row counts, and max IDs. |
| Idempotence | Re-running with the same staging root replaces staged files atomically and rewrites the manifest only after all hashes verify. `--verify-only` recomputes and never writes. |

**Manifest shape**

```json
{
  "schemaVersion": 1,
  "createdAt": "<iso-8601>",
  "sourceRoot": "<production root>",
  "database": {
    "relativePath": "Data/HData.db",
    "sourceSha256": "<hash-at-read-time>",
    "snapshotSha256": "<hash-of-backup>",
    "integrityCheck": "ok",
    "counts": { "patients": 0, "studies": 0, "images": 0 }
  },
  "files": [
    {
      "relativePath": "Images/<patient>/<study>/<patient>-<study>-<image>.jpg",
      "sha256": "<hash>",
      "bytes": 0,
      "kind": "active-image",
      "deleted": false,
      "status": "staged"
    }
  ]
}
```

No credentials, absolute secret paths, or protected identifiers are written to the manifest.

**Gate 1 acceptance**

- `PRAGMA integrity_check` returns `ok`.
- Manifest `files` count equals staged active `.jpg` count; deleted/missing entries are explicitly accounted for.
- Zero staged paths match the exclusion rules.
- `--verify-only` exits 0 with `0 mismatches`.
- Production tree hashes are unchanged before and after staging.

### 2.2 Idempotent bulk uploader

Create `python/src/handy_decoder/supabase_migrate.py` as a standalone module with a thin CLI entry point. It should reuse the pure mapping logic already proven in `scripts/import-hdata.ts`, ported to Python, not invent a second schema.

**Interfaces**

- Consumes: `--staging-root`, `--manifest`, `--state artifacts/prod-staging/upload_state.json`, `--dry-run`, `--resume`, `--verify-remote`, `--batch-size`, `--max-retries`.
- Credentials come only from the process environment: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- Produces: upserted `dental_studies`, uploaded Storage objects, upserted `dental_images`, an updated checkpoint ledger, and a verification report.

**Algorithm contract**

1. Verify every staged file hash against the manifest before any network call. Abort on mismatch.
2. Read the staged `HData.db` read-only and build study/image row batches with the §1.4 mapping.
3. Upsert studies with `on_conflict=legacy_patient_id,legacy_study_id` and `Prefer: resolution=merge-duplicates,return=representation`; capture the returned UUID `id` into a legacy-key → UUID map.
4. For each active image: HEAD the deterministic object key. If present with matching size, mark `uploaded`; otherwise POST with `x-upsert: true`. Use `<patient>/<study>/<patient>-<study>-<image>.jpg` exactly.
5. Read existing `annotations_json` for the legacy image ID before upserting, so new-app annotations survive re-migration.
6. Upsert image metadata on `legacy_image_id`, including `study_id`, `image_path`, `public_url`, `file_size`, `mime_type`, and all mapped legacy fields.
7. For soft-deleted rows, upsert metadata with `is_deleted = true` and never upload a blob.
8. Write the checkpoint after each successful unit. `--resume` skips terminal states; `--dry-run` writes neither checkpoint nor remote state.

**Checkpoint ledger**

```json
{
  "schemaVersion": 1,
  "manifestSha256": "<hash of manifest>",
  "entries": {
    "<legacy-image-id>": {
      "state": "pending|uploaded|metadata_upserted|verified|skipped_deleted|missing",
      "objectPath": "<patient>/<study>/<file>.jpg",
      "sha256": "<hash>",
      "attempts": 0,
      "lastError": null,
      "updatedAt": "<iso-8601>"
    }
  }
}
```

**Rate limiting and verification**

- Retry only `429` and `5xx`; exponential backoff with jitter, honoring `Retry-After`; fail the entry after `--max-retries` and continue the batch.
- `--verify-remote` GETs each active object and compares SHA-256 plus content length to the staging manifest; compares table counts to expected study/image counts; verifies deleted rows have no uploaded blob.
- Logs contain object paths and counts only, never credential values.

**Gate 2–4 acceptance**

- Dry-run produces a plan whose counts equal manifest counts and makes zero remote writes.
- Full run with `--resume` reaches terminal state for every manifest entry; `failed` count is zero.
- Remote study count equals staged study count; remote active image count equals staged active image count; deleted rows are metadata-only.
- Full hash verification reports `0 mismatches` and `0 missing objects`.

---

## 3. Part B — Live Local-First Sync in `web/` (Approach 2)

### 3.1 Data model changes

Keep the existing boolean flags for backward compatibility, but add an explicit lifecycle field.

| Change | Exact contract |
|---|---|
| `ClinicImage` | Add `syncStatus?: 'pending' | 'synced' | 'failed'`. Existing rows without the field are treated as `'pending'` if `localCapture === true`, otherwise `'synced'`. |
| Protected guard | Replace the body of `isProtectedLocalCapture()` with `localCapture === true && (syncStatus ?? 'pending') !== 'synced' && !isDeleted`. Keep `pendingSync` as the annotation-queue flag, not the upload flag. |
| `ViewerDatabase` v3 | Add `syncOutbox: 'id, imageId, status, createdAt, nextAttemptAt'`. Keep all v1/v2 stores unchanged. |
| Pending blobs | Add `captureBlobs: 'imageId, updatedAt'` for unsynced capture bytes so LRU pruning can never evict them. After upload success, copy into `jpegs` and delete from `captureBlobs`. |
| Outbox record | `{ id, kind: 'capture' | 'soft-delete', imageId, study: ClinicStudy | null, status: 'queued' | 'in-flight' | 'failed', attempts, nextAttemptAt, lastError, createdAt, updatedAt }`. |
| Save path | `saveCapturedRadiograph()` writes `syncStatus: 'pending'`, `localCapture: true`, `pendingSync: true`, `publicUrl: null`, the local blob, and a `capture` outbox row in one Dexie transaction. UI reads from `captureBlobs` first, then `jpegs`, then remote URL only for synced rows. |

### 3.2 Outbox / sync worker

Create `web/src/lib/ds-viewer/captureSync.ts`.

- Consumes: `createDentalClient()`, `ViewerDatabase`, the deterministic `buildImageObjectPath()` convention, and `STORAGE_BUCKET`.
- Produces: `drainCaptureOutbox(client, db, deps)` returning `{ pushed, failed, deferred }` and state transitions on Dexie rows.

**Upload sequence per capture job**

1. Mark outbox row `in-flight`; do not remove it yet.
2. If `job.study` has no remote row, upsert `dental_studies` on `(legacy_patient_id, legacy_study_id)` and store the returned UUID in the job.
3. Upload the blob from `captureBlobs` to `diamond_xrays/<patient>/<study>/<patient>-<study>-<image>.jpg` with `x-upsert: true`.
4. Upsert `dental_images` on `legacy_image_id` with the returned `study_id`, `image_path`, `public_url`, `file_size`, `mime_type`, and mapped legacy fields.
5. Update the Dexie image to `imageId: <remote UUID>`, `publicUrl`, `storagePath`, `syncStatus: 'synced'`, `pendingSync: false`.
6. Copy the blob into `jpegs`, delete `captureBlobs` and the outbox row only after step 5 succeeds.

**Failure behavior**

- Any error leaves the row locally renderable, sets `syncStatus: 'failed'`, increments `attempts`, and schedules `nextAttemptAt` with exponential backoff.
- Network/offline errors are `deferred`, not visible as clinical errors.
- A `soft-delete` job sets `dental_images.is_deleted = true` remotely, then marks the local row `isDeleted: true` and `syncStatus: 'synced'`.
- Annotation-only work continues through the existing `pendingSync` / `flushPendingSync()` queue; do not merge the two queues in this phase.

**Triggers**

- On successful save: attempt one drain immediately, non-blocking.
- On `online`, `visibilitychange`, app boot, and a manual "Retry sync" action: drain again.
- Enforce a single in-flight drain with a module-level promise guard.

### 3.3 Conflict and `pullMetadata` safety

Update `web/src/lib/ds-viewer/sync.ts` with these ordered rules:

1. Page through `dental_studies` / `dental_images` exactly as today; keep the "empty server + non-empty mirror" refusal.
2. Partition existing Dexie images into `unsynced = (syncStatus ?? pending) !== 'synced' || isProtectedLocalCapture(image)` and `synced`.
3. For any remote row whose `imageId` is in `unsynced`, skip the remote version entirely. Keep the local row, annotations, blob, and status.
4. For `synced` rows, remote metadata is authoritative, including `is_deleted = true`; propagate soft-deletes by setting `isDeleted = true` and dropping non-protected cached blobs.
5. Merge the newest `pendingSync` annotation snapshot as today; a pending annotation does not make the whole image unsynced for storage purposes, but it must still win over an older remote `annotations_json`.
6. Retain any local study or patient that is the parent of an unsynced capture and absent from the server page set, matching the current parent-retention behavior.
7. Perform the studies/images swap in one Dexie transaction; return counts that include retained local parents and unsynced captures.

**Required conflict tests in `sync.test.ts`**

- Remote row for a pending capture cannot overwrite local comments, annotations, `publicUrl: null`, or `syncStatus`.
- Remote `is_deleted = true` for a synced row sets `isDeleted = true`; for a pending row it does not.
- Pending annotation snapshot wins over older remote `annotations_json` while leaving a synced image's `publicUrl` intact.
- Parent study/patient of a pending capture survive a pull that omits them.
- Empty remote response against a non-empty mirror still throws and leaves Dexie untouched.

### 3.4 Security and multi-tenant hygiene

| Boundary | Rule |
|---|---|
| Browser | `createDentalClient()` only. Uses `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and a Clerk token getter. No service-role key may be imported by any `web/src/**` module. |
| One-time Python migration | May read `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from the local process environment. Never write values to manifest, checkpoint, logs, or docs. |
| DB RLS | Current `002` grants `authenticated` SELECT/UPDATE. Add a `003_live_sync.sql` migration adding INSERT policies for `dental_studies` and `dental_images` with the same `auth.role() = 'authenticated'` check. Service role bypasses RLS by design. |
| Storage | Keep `diamond_xrays` public for read in the current single-tenant deployment; add an authenticated INSERT policy for the same bucket. Validate actual policies in Gate 0 because the production README is unverified. |
| Multi-tenant future | `clinic_id` columns remain nullable today. Before enabling multiple clinics, populate `clinic_id`, derive it from the Clerk session claim, scope SELECT/INSERT/UPDATE policies by it, and move live Storage keys to `<clinic_id>/<patient>/<study>/<file>`. Historical keys stay unscoped unless a separate rekey migration is approved. |
| Verification | After `npm run build`, grep build output and `web/src/**` for `SUPABASE_SERVICE_ROLE_KEY`; result must be zero. |

---

## 4. Numbered Execution Checklist & Acceptance Criteria

- [ ] **Gate 0 — Read-only preflight**
  - Confirm production tree hashes unchanged; run the existing baseline/secret scan.
  - Inspect actual Supabase table columns, bucket visibility, and policies; record only counts/policy names, never values.
  - Accept: `0` baseline mismatches, `0` secret findings, and a written note that no production file was modified.

- [ ] **Gate 1 — Stage**
  - Run `python scripts/stage_production_ds_viewer.py --source-root "C:\DS Viewer" --staging-root artifacts/prod-staging`.
  - Then run the same command with `--verify-only`.
  - Accept: SQLite backup integrity `ok`; `0` hash mismatches; active/deleted/missing counts reconcile to `HData.db`; no excluded directories or files present.

- [ ] **Gate 2 — Dry-run migration**
  - Run `python -m handy_decoder.supabase_migrate --staging-root artifacts/prod-staging --state artifacts/prod-staging/upload_state.json --dry-run`.
  - Accept: planned study/image counts equal manifest counts; no Storage objects or DB rows changed; checkpoint file absent or byte-identical.

- [ ] **Gate 3 — Full historical upload**
  - Run the same command without `--dry-run`, with `--resume` if a prior run stopped.
  - Accept: every manifest entry reaches a terminal state; `failed = 0`; retries honor backoff; deleted rows remain metadata-only.

- [ ] **Gate 4 — Remote verification**
  - Run with `--verify-remote`.
  - Accept: every active object GET returns matching SHA-256 and length; remote counts match staged counts; `0` missing objects; existing `annotations_json` values preserved.

- [ ] **Gate 5 — Schema and policy migration**
  - Apply `001_legacy_columns.sql`, `002_single_tenant_clerk.sql`, and new `scripts/supabase/003_live_sync.sql` adding `image_date`, `i_modify_date` (optional), and INSERT policies.
  - Accept: all additive statements are idempotent; SELECT/UPDATE/INSERT policies exist for both tables; Storage INSERT policy exists; browser bundle contains no service-role key name.

- [ ] **Gate 6 — Web outbox implementation**
  - Add v3 Dexie stores, `syncStatus`, rewritten guard, `captureSync.ts`, and conflict tests.
  - Run `npm test`, `npx tsc --noEmit`, and `npm run build` in `web/`.
  - Accept: new RED tests for every §3.3 rule turn GREEN; all existing tests remain green; typecheck and build exit 0.

- [ ] **Gate 7 — Live offline/online rehearsal**
  - In a browser with clinic credentials: go offline, capture a radiograph, annotate it, then go online.
  - Accept: image renders immediately from local blob; UI never blocks on upload; outbox drains; remote object and `dental_images` row appear; `syncStatus` becomes `synced`; a later `pullMetadata` does not overwrite local edits; simulated remote soft-delete hides the image.

- [ ] **Gate 8 — Final verification**
  - Run all project suites: handy-sensor `npm test`; web `npm test`, `npx tsc --noEmit`, `npm run build`; `python -m pytest python/tests -q`; `git diff --check`; baseline + secret + protected-prefix scans; `git status --short`.
  - Accept: all suites pass; baseline `0` mismatches; secret/protected-prefix scans `0` findings; only intended files changed; no production-tree writes; no commits or pushes made unless separately authorized.

### Open implementation choices

- `captureBlobs` is the first implementation of the "local blob/OPFS" requirement. OPFS may replace it later behind the same `getCaptureBlob(imageId)` interface; do not introduce OPFS in the first sync task.
- `ImageDate` is stored as raw text to avoid timezone drift; parse/format only at the UI boundary if needed.
- Historical Storage keys stay unscoped to preserve already-published URLs. Tenant-prefixed live keys are a deliberate future migration, not part of this plan.
