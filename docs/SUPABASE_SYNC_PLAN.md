# Supabase Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Planning only. No staging copy, upload, schema change, or production-tree write has been performed. `docs/SUPABASE_SYNC_PLAN.md` is the only file written in this step.

**Goal:** Define a safe, copy-only historical migration from the production `C:\DS Viewer` tree into Supabase and a local-first bidirectional sync design for the `web/` cockpit.

**Architecture:** Part A stages a verified snapshot and uploads it with an idempotent, resumable ledger; it never writes to the production tree. Part B extends the existing Dexie mirror with a capture outbox so a radiograph renders immediately from local bytes, then uploads its blob and metadata in the background while `pullMetadata` treats every row with `pendingSync === true` or an unsynced `syncStatus` as locally authoritative.

**Tech Stack:** Python 3 `sqlite3` backup API + SHA-256, Supabase PostgREST + Storage REST, Next.js 15, Dexie v3, `@supabase/supabase-js`, Clerk access tokens, existing `node:test` and `python -m pytest` suites.

**Spec:** `docs/spec/DS_VIEWER_SPEC.md` §§2.1–2.4; `docs/superpowers/plans/2026-11-28-local-first-webusb-clinical-capture.md`; `scripts/supabase/001_legacy_columns.sql`; `scripts/supabase/002_single_tenant_clerk.sql`.

## Global Constraints

- This step is planning only: write **only** `docs/SUPABASE_SYNC_PLAN.md`.
- Do not modify, move, delete, or execute any file inside `C:\DS Viewer` or `C:\opencode\DS Viewer` during this step. Treat the current repository (`C:\opencode\DS-Viewer`) as equally protected except for this plan file.
- Do not copy files or run upload scripts yet; all staging/upload actions below are future gates that require separate authorization.
- Do not reproduce credential values, Supabase keys, service tokens, `.env` contents, or protected device identifiers. Reference environment variable **names** only.
- Production-tree reads are read-only. The future staging root is `artifacts/prod-staging/`, already covered by the ignored `artifacts/` directory in `.gitignore`.
- Browser code must never receive `SUPABASE_SERVICE_ROLE_KEY` or any service-role equivalent; only the one-time Python migration/CLI may use server-side credentials.
- Baseline-protected files, source fixtures, and vendor files stay untouched.
- Historical Storage keys remain unscoped to preserve already-published URLs; a tenant-prefixed key layout is a separate, later migration.
- Writable allow-list is exactly `dental_studies`, `dental_images`, and Storage bucket `diamond_xrays`. The clinical `patients` table and every other non-DS-Viewer table are read-only: zero inserts, zero upserts, zero updates, zero deletes. All person metadata is denormalized onto `dental_studies`.

## Review Focus

- An active SQLite lock or an in-place file copy could corrupt the historical snapshot; pin with the SQLite backup API, `PRAGMA integrity_check`, and a SHA-256 manifest before any upload.
- `.del` files and `PDeleted`/`SDeleted`/`IDeleted` represent soft deletes; pin metadata-only migration and explicitly forbid uploading deleted blobs.
- An unsynced local capture could be clobbered by `pullMetadata`; pin local-wins behavior for every row with `pendingSync === true` or `syncStatus !== 'synced'`.
- A capture's parent study/patient could be removed by sync or seeding; pin parent retention for pending captures.
- Local edits to `iComments`, `tLocationRaw`, `teethUniversal`, and `annotations_json` can be overwritten by a remote pull; pin a pending metadata patch in addition to the existing annotation snapshot.
- Service-role leakage into the browser bundle would be catastrophic; pin a grep/build check that no server-only key name appears in client source or build output.

---

## 1. Read-Only Audit of Existing Production & Web Schemas

### 1.1 Sources inspected

All reads below were non-mutating. No live SQLite connection was opened against a production database, no Supabase remote was queried, and no file was copied.

| Source | What was inspected |
|---|---|
| `C:\DS Viewer\supabase_upload_direct.py` | Storage-only uploader: `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_BUCKET`, bucket creation, HEAD-before-POST, extension filter, `.del` exclusion, fixed inter-file delay. It writes no DB rows and has no checkpoint/retry/hash verification. |
| `C:\DS Viewer\realtime_supabase_sync.py` | File watcher plus SQLite poller; `SUPABASE_SERVICE_ROLE_KEY` for PostgREST, `SUPABASE_KEY` for Storage; `dental_studies`/`dental_images` insert shapes; in-memory `processed_patients`/`processed_studies`; no persisted cursor. |
| `C:\DS Viewer\Data\upload_studies_complete.py` | Placeholder uploader with fake endpoint/key constants and hardcoded patient IDs; simulated success; not an authoritative Supabase writer. |
| `C:\DS Viewer\SUPABASE_README.md` | Documented tables, `diamond_xrays` bucket, public URL pattern, and RLS claims. Referenced `setup_supabase_schema.sql` is absent from the inspected tree, so base DDL is unverified. |
| `docs/spec/DS_VIEWER_SPEC.md` §§2.1–2.4 | Observed SQLite schema, soft-delete lifecycle, `SAlignment`/`IArrayPos`/`TLocation` semantics, `AcquireMode` values, `ImageDate`, and on-disk filename conventions. |
| `web/src/lib/ds-viewer/db.ts`, `types.ts`, `localCapture.ts`, `localCaptureGuard.ts`, `sync.ts`, `syncAnnotations.ts`, `flushSync.ts`, `imageCache.ts` | Dexie schema, local-capture `pendingSync: true` protection, metadata pull, annotation queue, JPEG LRU cache. |
| `web/src/lib/ds-viewer/supabase.ts`, `localMode.ts`, `AuthenticatedCockpit.tsx`, `ClerkSupabaseBridge.tsx`, `middleware.ts` | Browser Supabase client, Clerk token bridge, auth gate, local-fixture bypass. |
| `scripts/import-hdata.ts`, `scripts/supabase/001_legacy_columns.sql`, `scripts/supabase/002_single_tenant_clerk.sql` | Current repo-side Supabase column contract, upsert keys, and Clerk RLS policies. |

### 1.2 Production Supabase contract findings

**Authoritative DDL is not present.** `SUPABASE_README.md` and `TODO_LIST.md` reference SQL files that do not exist in the inspected production tree. Column types/nullability below are inferred from insert payloads, the README, and the repo's additive migrations; Gate 0 must verify the live target before any write.

#### `dental_studies`

| Column | Evidence | Notes |
|---|---|---|
| `id` | Client-generated UUID in `realtime_supabase_sync.py`; `string` read in `web/src/lib/ds-viewer/sync.ts` | Remote PK. Never use it as the legacy reconciliation key. |
| `paciente_id` | Production inserts set it to formatted `PatientNo` | Legacy fallback only; `PatientID` remains authoritative. README also mentions `patient_id`, an unresolved inconsistency. |
| `study_number`, `directory_name` | Derived from largest numeric image directory | Not equivalent to legacy `StudyID`; do not use for reconciliation. |
| `study_date`, `actual_study_date` | Production writes "now" and parsed legacy date respectively | Preserve legacy `StudyDate` in `actual_study_date`; do not overwrite with "now". |
| `patient_name`, `patient_first_name`, `patient_last_name` | Denormalized from `Patient.FirstName/LastName` | Keep for web compatibility. |
| `notes` | Description/comments concatenation in production | Mirror only when needed; canonical fields are `s_description`/`s_comments`. |
| `clinic_id uuid` | `001_legacy_columns.sql` | Nullable, unused today. |
| `legacy_patient_id text` | `001_legacy_columns.sql` | Part of unique `legacy_study_unique` with `legacy_study_id`. |
| `legacy_study_id text` | `001_legacy_columns.sql` | Reconciliation key for study upserts. |
| `patient_no text` | `001_legacy_columns.sql` | User-visible number, not a key. |
| `patient_name text` | `001_legacy_columns.sql` | Additive/nullable; same name as production denormalized column. |
| `s_alignment text`, `s_description text`, `s_comments text` | `001_legacy_columns.sql` | Nullable legacy fields. |
| `is_deleted boolean DEFAULT false` | `001_legacy_columns.sql` | Soft-delete flag. |

#### `dental_images`

| Column | Evidence | Notes |
|---|---|---|
| `id` | Client-generated UUID | Remote PK returned by upsert and adopted by `web/` after successful upload. |
| `study_id` | UUID reference to `dental_studies.id` | Resolve through the legacy study key before image upsert. |
| `image_name`, `image_path`, `public_url`, `file_size`, `mime_type` | Production insert payloads | `image_path` is the deterministic Storage object key. |
| `clinic_id uuid` | `001_legacy_columns.sql` | Nullable, unused today. |
| `legacy_image_id text` | `001_legacy_columns.sql` | Unique via `legacy_image_id_unique`; upsert key. |
| `i_array_pos integer` | `001_legacy_columns.sql` | 0-based layout slot; duplicates are valid for retakes. |
| `t_location_raw text`, `teeth_universal int[]`, `dentition text` | `001_legacy_columns.sql` | Preserve raw string; derive the other two with the existing decoder. |
| `i_comments text`, `acquire_mode integer` | `001_legacy_columns.sql` | Nullable legacy fields. |
| `is_deleted boolean DEFAULT false` | `001_legacy_columns.sql` | Soft-delete flag. |
| `annotations_json jsonb DEFAULT '{}'::jsonb` | `001_legacy_columns.sql` | New-app annotation document; preserve across re-migration. |
| `captured_by text` | Absent today | Planned in Gate 2 with `DEFAULT (auth.jwt() ->> 'sub')`; live Clerk captures record the user, historical service-role imports stay `NULL`. |
| `image_date`, `i_modify_date` | Absent today | Planned additive nullable text columns in Gate 2 to avoid timezone drift. |

#### Read-only clinical table and `diamond_xrays`

- The clinical `patients` table is documented in `SUPABASE_README.md` but is outside the writable allow-list. Gate 2 must not create, alter, or grant write policies on it, and the uploader must not issue any request against its REST endpoint. Read-only row-count checks may record its count for safety reporting; no code path inserts, upserts, updates, or deletes a row there.
- `diamond_xrays` is the single bucket contract (`web/src/lib/ds-viewer/storageBucket.ts`). Production scripts default to it via `SUPABASE_BUCKET` and the README documents public SELECT plus authenticated INSERT with a 50 MiB limit and JPEG/PNG/GIF MIME allow-list. These policies must be verified in Gate 0, not assumed.
- Production storage key = path relative to `C:\DS Viewer\Images` with backslashes replaced by `/`: `<PatientID>/<StudyID>/<PatientID>-<StudyID>-<ImageID>.jpg`. The repo importer URI-encodes each segment; this plan keeps raw historical keys to avoid breaking already-published URLs.
- Public URL pattern is `<supabase-url>/storage/v1/object/public/diamond_xrays/<patient>/<study>/<file>`. No tenant prefix exists today.

### 1.3 Web schema and current sync behavior

| Area | Current behavior |
|---|---|
| Dexie v2 stores | `patients` keyed by `legacyPatientId`; `studies` by `studyId` with `legacyPatientId`/`patientNo` indexes; `images` by `imageId` with `studyId` and `[studyId+iArrayPos]` indexes; `jpegs` blob cache keyed by `imageId` with `lastUsed` index; `pendingSync` annotation queue keyed by `id` with `updatedAt`; `sensorFrames` keyed by `imageId`. |
| `patients` population | Remote `pullMetadata()` does **not** populate `patients`; only fixture seeding writes it. Patient survival for pending captures is therefore a "do not clear" rule, not a remote merge. |
| Local capture | `saveCapturedRadiograph()` writes `ClinicImage` with `localCapture: true`, `pendingSync: true`, `publicUrl: null`, deterministic `legacy-<patient>-<study>-<seq>` ID and route-local `storagePath`, plus a JPEG blob in `jpegs` and a raw frame in `sensorFrames`. It does **not** upload or insert a Supabase row today. |
| Two `pendingSync` mechanisms | `ClinicImage.pendingSync: boolean` protects un-uploaded captures. `db.pendingSync` is a separate annotation queue (`{ id, imageId, annotations, updatedAt }`). Both must be preserved; do not conflate them. |
| Protection guard | `isProtectedLocalCapture()` is `localCapture === true && pendingSync === true && !isDeleted`. It is used by `pullMetadata`, fixture seeding, and JPEG cache pruning. |
| `pullMetadata()` | Pages 1000 rows at a time, refuses an empty-server result against a non-empty mirror, merges newest queued annotation snapshot over remote `annotations_json`, keeps protected captures verbatim, retains their absent parent studies, and swaps `studies`/`images` in one `rw` transaction. It never clears `jpegs`, `patients`, or the annotation queue. |
| Annotation flush | `flushPendingSync()` sends `annotations_json` updates and deletes queue rows only after success; failures remain queued. |
| Known merge gap | Local edits to `iComments`, `tLocationRaw`, `teethUniversal`, and `dentition` are queued but only `annotations_json` is flushed; a successful pull can overwrite them with remote values. Part B extends the pending patch to cover these fields. |
| Supabase client | `createDentalClient()` uses `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, no persisted session, and a refreshable Clerk access-token getter. It returns `null` when env vars are absent. |
| RLS | `002_single_tenant_clerk.sql` enables RLS and grants `authenticated` SELECT/UPDATE via `auth.role() = 'authenticated'`. There is **no INSERT policy** today, so live capture sync requires a new migration. |
| Tests already green on `main` | `localCapture.test.ts` pins flags, slot advancement, parent survival, and protected blob retention; `sync.test.ts` pins protected captures through pull; `syncAnnotations.test.ts`/`flushSync.test.ts` pin queue durability; `pages.test.ts` pins the auth gate before pull. |

### 1.4 Field-by-field mapping

`Supabase today` means base columns documented in production plus the additive repo migrations. `Dexie today` means `web/src/lib/ds-viewer/types.ts`. `Planned action` is the contract Part A and Part B must implement.

#### Patient (read-only source; study metadata only)

| Legacy `Patient` field | Supabase target | Dexie today | Planned action |
|---|---|---|---|
| `PatientID` (PK) | `dental_studies.legacy_patient_id`; legacy `paciente_id` fallback | `patients.legacyPatientId`, `studies.legacyPatientId` | Immutable reconciliation key written only to `dental_studies`. Never create or upsert a clinical patient row, and never substitute `PatientNo`. |
| `PatientNo` | `dental_studies.patient_no` / legacy `paciente_id` | `patients.patientNo`, `studies.patientNo` | Copy verbatim onto the study row. User-visible formatted ID, not a key. |
| `FirstName`, `LastName` | `dental_studies.patient_first_name`, `patient_last_name`, `patient_name` | `patients.firstName`, `lastName`; `studies.patientName` | Denormalize onto the study row only. The clinical `patients` table receives zero writes. |
| `PDeleted` | `dental_studies.is_deleted`, `dental_images.is_deleted` | `patients.isDeleted` | Treat studies/images under a deleted patient as `is_deleted = true`; hide in viewer; never upload their blobs. |
| `Email`, `Address`, `Phone`, `PComments`, `PCreatedOn`, `PinYin` | No DS-Viewer remote column | Not modeled | Keep in staged metadata only. Do not write to any clinical table and do not invent web UI fields. |

#### Study

| Legacy `Study` field | Supabase today | Dexie today | Planned action |
|---|---|---|---|
| `StudyID` (PK) | `dental_studies.legacy_study_id`; remote `id` is UUID; `study_number` and `directory_name` are non-null legacy text fields, with a unique `(paciente_id, study_number)` constraint | `studies.studyId`, `studies.legacyStudyId`, planned `studies.remoteId` | Upsert on `(legacy_patient_id, legacy_study_id)`, populate `study_number` as `legacy-<StudyID>` to avoid colliding with live sequential study numbers, populate `directory_name` from `PatientID`, store returned UUID in `remoteId` while keeping `studyId` stable, and use it for child images. |
| `PatientID` | `legacy_patient_id`, legacy `paciente_id` (non-null text) | `studies.legacyPatientId` | Join to `Patient.PatientID`; populate `paciente_id` from formatted `PatientNo`, falling back to `legacy_patient_id`, so the live NOT NULL constraint is satisfied. Propagate parent deletion. |
| `StudyDate` | `study_date`, `actual_study_date` | `studies.studyDate` | Preserve raw legacy value in `actual_study_date`; do not follow production's "now" timestamp. |
| `SAlignment` | `s_alignment text` | `studies.sAlignment` (number) | Store as text remotely; parse in web. It is a layout template code, not a row count. |
| `SDescription` | `s_description` | `studies.sDescription` | Copy verbatim; used for layout labels. |
| `SComments` | `s_comments`; production `notes` | `studies.sComments` | Canonical field is `s_comments`; mirror into `notes` only for production compatibility. |
| `SDeleted` | `dental_studies.is_deleted` | `studies.isDeleted` | `true` when `SDeleted = 1` or parent `PDeleted = 1`. Soft-deleted studies stay in Dexie but are hidden. |

#### Image

| Legacy `Image` field | Supabase today | Dexie today | Planned action |
|---|---|---|---|
| `ImageID` (PK) | `dental_images.legacy_image_id` unique; remote `id` UUID | `images.imageId`, `images.legacyImageId`, planned `images.remoteId` | Upsert on `legacy_image_id`. Live captures keep `legacy-...` as the stable Dexie PK and store the returned UUID in `remoteId`; UI selections, `sensorFrames`, and `db.pendingSync` remain keyed by the stable `imageId`. |
| `StudyID`, `PatientID` | `dental_images.study_id` UUID; `clinic_id`; `image_path` | `images.studyId`, `images.clinicId`, `images.storagePath` | Resolve `study_id` from the study upsert before image metadata upsert. |
| `IArrayPos` | `i_array_pos integer` | `images.iArrayPos` | Preserve 0-based slot, including duplicates/re-takes. Slot selection continues to span soft-deleted rows. |
| `TLocation` | `t_location_raw text`, `teeth_universal int[]`, `dentition text` | `images.tLocationRaw`, `teethUniversal`, `dentition` | Preserve raw flag string byte-for-byte; decode with existing `tlocation.ts` logic. Do not reinterpret as FDI. |
| `IComments` | `i_comments` | `images.iComments` | Copy verbatim; include in pending metadata patch for local edits. |
| `AcquireMode` | `acquire_mode integer` | `images.acquireMode` | Preserve observed values; live captures currently store `null`. |
| `ImageDate` | No dedicated column today | No dedicated field today | Add nullable `image_date text` in Gate 2; store raw legacy value. Add `i_modify_date text` for `IModifyDate` as an optional companion. |
| `IDeleted` | `dental_images.is_deleted` | `images.isDeleted` | `true` when `IDeleted = 1`, parent `SDeleted/PDeleted = 1`, or a `.del` file is present. Propagate on pull. |
| `.del` file convention | No object uploaded today; production uploader skips `.del` | No blob field; only `isDeleted` | Stage metadata only. Optionally archive `.del` bytes under `deleted-blobs/` for audit; never upload to `diamond_xrays`. |
| `ImageType`, `bRecording` | Not mapped | Not modeled | Record in staging metadata; do not block migration. |
| JPEG blob | `image_path`, `public_url`, `file_size`, `mime_type`; Storage key `diamond_xrays/<patient>/<study>/<patient>-<study>-<image>.jpg` | `images.storagePath`, `images.publicUrl`, `jpegs` cache | Deterministic key is the single source of truth. Pending live captures have `publicUrl: null` and a protected local blob. |
| New-app annotations | `annotations_json jsonb` | `images.annotations`, `db.pendingSync` queue | Historical upsert reads existing `annotations_json` first so new-app edits survive re-migration; pull overlays newest pending annotation/metadata patch. |

---

## 2. Part A — Safe Copy-Only Staging & Historical Upload Pipeline

### 2.1 Copy-only staging script

Create `scripts/stage_production_ds_viewer.py`.

**Interfaces**

- Consumes: `--source-root` (default `C:\DS Viewer`), `--staging-root` (default `artifacts/prod-staging`), `--verify-only`.
- Produces: `artifacts/prod-staging/Data/HData.db`, `artifacts/prod-staging/Images/<PatientID>/<StudyID>/<file>.jpg`, optional `artifacts/prod-staging/deleted-blobs/Images/...`, `artifacts/prod-staging/metadata/*.json`, and `artifacts/prod-staging/manifest.json`.
- No network calls, no Supabase imports, and no writes to `--source-root`.

**Exact copy rules**

| Rule | Behavior |
|---|---|
| Database snapshot | Open the source with `sqlite3.connect('file:<path>?mode=ro', uri=True)` and the destination with `sqlite3.connect(staging/Data/HData.db)`, then call `src.backup(dst)`. Run `PRAGMA integrity_check` on the destination. Never `shutil.copy2()` a live `HData.db`. |
| Source of truth for file enumeration | Enumerate `Patient`/`Study`/`Image` rows from the staged snapshot, not from a live source query. Derive `<PatientID>/<StudyID>/<PatientID>-<StudyID>-<ImageID>.jpg` for each image. |
| Active image allow-list | Copy only the active `.jpg` when the joined flags are clear and the source file exists. Hash source and destination with SHA-256 before recording the file in the manifest. |
| Soft-deleted rows | If `IDeleted/SDeleted/PDeleted = 1` or only the `.del` file exists, write metadata with `is_deleted = true`; do not copy an active `.jpg` into the upload set. Archive `.del` bytes only under `deleted-blobs/` for audit. |
| Missing files | Record `status: "missing"` in the manifest and exclude from upload. Never synthesize a blob. |
| Exclusions | Never stage `.venv/`, executables, DLLs, `Temp/`, `backups/`, `Uploads/`, `.env*`, driver/codec/tool directories, calibration binaries, or captured diagnostic artifacts. Use an allow-list so a new accidental directory cannot slip in. |
| Verification | Every copied byte file is hashed on both sides before the manifest is written. Any mismatch aborts staging and removes only the destination file. For the database, record source hash, snapshot hash, integrity result, row counts, and max IDs. |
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
  "metadata": {
    "patients": "metadata/patients.json",
    "studies": "metadata/studies.json",
    "images": "metadata/images.json"
  },
  "files": [
    {
      "relativePath": "Images/<patient>/<study>/<patient>-<study>-<image>.jpg",
      "sha256": "<hash>",
      "bytes": 0,
      "kind": "active-image|deleted-archive",
      "legacyPatientId": 0,
      "legacyStudyId": 0,
      "legacyImageId": 0,
      "deleted": false,
      "status": "staged|missing"
    }
  ]
}
```

No credentials, absolute secret paths, or protected device identifiers are written to the manifest.

**Gate 1 acceptance**

- `PRAGMA integrity_check` returns `ok`.
- Manifest `files` count equals staged active `.jpg` count; deleted/missing entries are explicitly accounted for.
- Zero staged paths match the exclusion rules.
- `--verify-only` exits 0 with `0 mismatches`.
- Production tree hashes are unchanged before and after staging.

### 2.2 Idempotent bulk uploader

Create `python/src/handy_decoder/supabase_migrate.py` as a standalone CLI module. It ports the pure mapping logic already proven in `scripts/import-hdata.ts`; it does not invent a second schema.

**Interfaces**

- Consumes: `--staging-root`, `--manifest`, `--state artifacts/prod-staging/upload_state.json`, `--dry-run`, `--resume`, `--verify-remote`, `--verify-hash-sample <N>` (default `25`), `--verify-all-hashes`, `--batch-size`, `--max-retries`, and optional `--baseline-studies` / `--baseline-images`. Verification flags without `--dry-run`/`--resume` imply read-only verification mode.
- Credentials come only from the process environment: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and, where the target Storage policy requires a separate REST key, `SUPABASE_KEY`. `SUPABASE_BUCKET` must resolve to `diamond_xrays`.
- Hard HTTP allow-list: Storage object requests under `diamond_xrays`, plus `GET`/`POST` against `dental_studies` and `dental_images` only. Any other REST table — including the clinical `patients` table — fails closed before a request is sent.
- Produces: batch-upserted `dental_studies` and `dental_images` rows; uploaded Storage objects; an updated checkpoint ledger; and a verification report. `patients_upserted` is always `0`.

**Algorithm contract**

1. Verify every staged file hash against the manifest before any network call. Abort on mismatch.
2. Read the staged `HData.db` read-only and build normalized patient metadata, study, and image batches with the §1.4 mapping. Patient rows are metadata only and are never sent over HTTP.
3. Batch-upsert studies on `legacy_patient_id,legacy_study_id` with `Prefer: resolution=merge-duplicates,return=representation`; denormalize `legacy_patient_id`, `patient_no`, `patient_name`, `patient_first_name`, and `patient_last_name` onto each study; capture returned UUID `id` into a legacy-key → UUID map.
4. For each active image: HEAD the deterministic object key. If present with matching size, mark `uploaded`; otherwise POST with `x-upsert: true`. Use `<patient>/<study>/<patient>-<study>-<image>.jpg` exactly.
5. Read existing `annotations_json` for the legacy image ID before upserting, so new-app annotations survive re-migration.
6. Batch-upsert image metadata on `legacy_image_id`, including `study_id`, `image_path`, `public_url`, `file_size`, `mime_type`, and all mapped legacy fields.
7. For soft-deleted rows, upsert metadata with `is_deleted = true` and never upload a blob.
8. Write the checkpoint after each successful unit. `--resume` skips terminal states; `--dry-run` and verification-only mode write neither checkpoint nor remote state.
9. Enforce the endpoint allow-list inside the HTTP client itself: no patient endpoint, no PATCH/DELETE/PUT, no Storage query strings, and no non-DS-Viewer REST table.

**Checkpoint ledger**

```json
{
  "schemaVersion": 1,
  "manifestSha256": "<hash-of-manifest>",
  "entries": {
    "study:<legacy-patient-id>:<legacy-study-id>": {
      "state": "pending|upserted|verified|failed",
      "remoteId": "<uuid-or-null>",
      "attempts": 0,
      "lastError": null,
      "updatedAt": "<iso-8601>"
    },
    "image:<legacy-image-id>": {
      "state": "pending|uploaded|metadata_upserted|verified|skipped_deleted|missing|failed",
      "objectPath": "<patient>/<study>/<file>.jpg",
      "sha256": "<hash>",
      "remoteId": "<uuid-or-null>",
      "attempts": 0,
      "lastError": null,
      "updatedAt": "<iso-8601>"
    }
  }
}
```

**Rate limiting and verification**

- Retry only `429` and `5xx`; exponential backoff with jitter, honoring `Retry-After`; fail the entry after `--max-retries` and continue the batch.
- Verification flags are read-only: no uploads, no metadata upserts, and no checkpoint writes.
- `--verify-remote` is tiered. By default it issues a `HEAD` for 100% of active objects and requires status `200` plus an exact `Content-Length` byte match against the staging manifest. With `--baseline-studies`/`--baseline-images`, it compares absolute remote totals against `baseline + migrated`, where migrated images excludes missing blobs. Without baselines it compares migrated deltas directly. It also reports deleted-row blob keys; the clinical patient row count is checked separately by a read-only pre/post gate, never by the uploader.
- `--verify-hash-sample <N>` (default `25`) downloads a deterministic sample of `N` objects and compares SHA-256 plus length to the manifest. `--verify-all-hashes` downloads every active object; use it only when full-bucket egress is explicitly approved. Neither hash mode is implied by the default `HEAD` check.
- Logs contain object paths, entity counts, and state names only, never credential values and never any patient-table request.

**Gate 3–5 acceptance**

- Dry-run produces a plan whose counts equal manifest counts, reports `patients_upserted = 0`, and makes zero remote writes.
- Full run with `--resume` reaches terminal state for every manifest entry; `failed` count is zero and zero requests target the clinical patient table.
- Remote study/active-image counts equal staged counts; deleted rows are metadata-only; the clinical patient row count is unchanged.
- Default verification reports `0` missing objects and `0` byte-length mismatches across 100% of active objects; requested hash sampling reports `0 mismatches`.

---

## 3. Part B — Live Local-First Sync in `web/`

### 3.1 Data model changes

Keep the existing flags for backward compatibility and add an explicit lifecycle field. Do not repurpose `db.pendingSync` (the annotation queue).

| Change | Exact contract |
|---|---|
| `ClinicImage` | Add `syncStatus?: 'pending' | 'in-flight' | 'synced' | 'failed'` and `remoteId?: string`. Existing rows with `localCapture === true && pendingSync === true` are treated as `'pending'`; all other existing rows are treated as `'synced'`. `imageId`/`legacyImageId` remain the stable Dexie PK; the Supabase UUID lives in `remoteId`. |
| `ClinicStudy` | Add `remoteId?: string`. A provisional local study keeps its stable `studyId`/`legacyStudyId` PK and stores the returned Supabase UUID in `remoteId`; child images reference that remote UUID only in remote columns. |
| Protected guard | `isProtectedLocalCapture(image)` returns true when `localCapture === true && !isDeleted && (pendingSync === true || syncStatus === undefined || syncStatus === 'pending' || syncStatus === 'in-flight' || syncStatus === 'failed')`. The worker clears `pendingSync` and sets `syncStatus: 'synced'` atomically only after a successful upload. |
| Annotation queue | Keep `db.pendingSync` rows as `{ id, imageId, annotations, metadataPatch?, updatedAt }`. `metadataPatch` carries pending edits to `iComments`, `tLocationRaw`, `teethUniversal`, and `dentition` so a pull cannot overwrite them. |
| `ViewerDatabase` v3 | Add `syncOutbox: 'id, imageId, status, createdAt, nextAttemptAt'` and `captureBlobs: 'imageId, updatedAt'`. Keep all v1/v2 stores unchanged. |
| Pending blobs | `captureBlobs` holds unsynced capture bytes so LRU pruning can never evict them. After success, copy into `jpegs` and delete from `captureBlobs`. |
| Outbox record | `{ id, kind: 'capture' | 'soft-delete', imageId, study: ClinicStudy | null, status: 'queued' | 'in-flight' | 'failed', attempts, nextAttemptAt, lastError, createdAt, updatedAt }`. |
| Save path | `saveCapturedRadiograph()` writes in one Dexie transaction: image with `pendingSync: true`, `syncStatus: 'pending'`, `publicUrl: null`; blob into `captureBlobs`; raw frame into `sensorFrames`; `capture` outbox row. UI reads `captureBlobs` first, then `jpegs`, then `publicUrl` only for synced rows. |

### 3.2 Outbox / sync worker

Create `web/src/lib/ds-viewer/captureSync.ts`.

- Consumes: `createDentalClient()`, `ViewerDatabase`, `STORAGE_BUCKET`, the deterministic `buildImageObjectPath()` convention, and the v3 outbox.
- Writable allow-list: `dental_studies`, `dental_images`, and `diamond_xrays` only. The worker never inserts, upserts, updates, or deletes a clinical patient row; person metadata stays on the study row.
- Produces: `drainCaptureOutbox(client, db, deps)` returning `{ pushed, failed, deferred }` and the state transitions below. It uses the browser client only; no server-side credential is available or imported.

**Upload sequence per capture job**

1. Mark the outbox row `in-flight`; do not remove it yet.
2. If the parent study has no remote row, upsert `dental_studies` on `(legacy_patient_id, legacy_study_id)` with the Clerk-token client and store the returned UUID in the job and in `study.remoteId` without changing the stable `studyId` PK.
3. Upload the blob from `captureBlobs` to `diamond_xrays/<patient>/<study>/<patient>-<study>-<image>.jpg` with `x-upsert: true`.
4. Upsert `dental_images` on `legacy_image_id` with the returned `study_id`, `image_path`, `public_url`, `file_size`, `mime_type`, mapped legacy fields, and the pending annotation/metadata patch.
5. In one Dexie `rw` transaction, set the image's `remoteId` to the returned Supabase `id`, keep its stable `imageId`/`legacyImageId` PK, and update `publicUrl`, `storagePath`, `syncStatus: 'synced'`, `pendingSync: false`. Do **not** re-key the PK in the selected design, so `sensorFrames`, `db.pendingSync`, and active UI selections remain valid. If an implementer instead re-keys `imageId` to the remote UUID, the same transaction must also re-key every matching `sensorFrames` row, every `db.pendingSync` row, and any in-memory selected image/study ID before commit; a partial re-key is a failed migration.
6. Copy the blob into `jpegs`, then delete `captureBlobs` and the outbox row only after step 5 succeeds.

**Failure behavior**

- Any error leaves the row locally renderable, keeps `pendingSync: true`, sets `syncStatus: 'failed'`, increments `attempts`, and schedules `nextAttemptAt` with exponential backoff.
- Network/offline errors are `deferred`, not surfaced as clinical errors.
- A `soft-delete` job sets `dental_images.is_deleted = true` remotely, then marks the local row `isDeleted: true` and `syncStatus: 'synced'`.
- Annotation-only work remains in the existing `db.pendingSync` queue; `flushPendingSync()` now sends `annotations_json` plus the mapped `metadataPatch` columns and deletes the row only after success.

**Triggers**

- On successful save: attempt one drain immediately, non-blocking.
- On `online`, `visibilitychange`, app boot, and a manual "Retry sync" action: drain again.
- Enforce a single in-flight drain with a module-level promise guard.

### 3.3 Conflict and `pullMetadata` safety

Update `web/src/lib/ds-viewer/sync.ts` with these ordered rules:

1. Page through `dental_studies` / `dental_images` exactly as today; keep the "empty server + non-empty mirror" refusal.
2. Partition existing Dexie images into `protected = pendingSync === true || (syncStatus ?? 'pending') !== 'synced' || isProtectedLocalCapture(image)` and `synced`.
3. Reconcile each remote row by matching a local row when `local.remoteId === remote.id` or `local.legacyImageId === Number(remote.legacy_image_id)` (studies: `local.remoteId === remote.id` or matching `legacyPatientId`/`legacyStudyId`). Keep the stable local `imageId`/`studyId` and store the remote UUID in `remoteId`; for a protected local capture, skip the remote version entirely. Keep the local row, comments, metadata patch, annotations, blob, `publicUrl: null`, `pendingSync`, and `syncStatus`. Matching solely by remote `id` as a Dexie `imageId` is forbidden because it orphans `sensorFrames`, `db.pendingSync`, and UI selections.
4. For `synced` rows, remote metadata is authoritative, including `is_deleted = true`; propagate soft-deletes by setting `isDeleted = true` and dropping non-protected cached blobs.
5. Merge the newest `db.pendingSync` snapshot and `metadataPatch` over remote rows even when the image itself is synced; a pending annotation/edit must still win over an older remote value.
6. Retain any local study or patient that is the parent of a protected capture and absent from the server page set, matching current parent-retention behavior.
7. Perform the studies/images swap in one Dexie transaction; leave `patients`, `jpegs`, `captureBlobs`, and `db.pendingSync` untouched; return counts that include retained local parents and protected captures.

**Required conflict tests in `sync.test.ts`**

- Remote row for a `pendingSync: true` capture cannot overwrite local comments, `tLocationRaw`, `teethUniversal`, annotations, `publicUrl: null`, `pendingSync`, or `syncStatus`.
- Remote `is_deleted = true` for a synced row sets `isDeleted = true`; for a pending row it does not.
- Pending annotation/metadata patch wins over older remote `annotations_json`, `iComments`, and `TLocation` values while leaving a synced image's `publicUrl` intact.
- Parent study/patient of a pending capture survive a pull that omits them.
- Empty remote response against a non-empty mirror still throws and leaves Dexie untouched.
- Protected blobs in `captureBlobs` and `jpegs` survive cache pruning and a metadata pull.
- Remote UUID adoption keeps `sensorFrames`, `db.pendingSync`, and the active UI selection attached to the stable local `imageId`/`studyId`; if re-keying is chosen instead, all dependent rows move in the same `rw` transaction.

### 3.4 Security and multi-tenant hygiene

| Boundary | Rule |
|---|---|
| Browser | `createDentalClient()` only. Uses `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and a Clerk token getter. `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is client-safe. No `SUPABASE_SERVICE_ROLE_KEY` or equivalent may be imported by any `web/src/**` module. |
| Server/edge | `CLERK_SECRET_KEY` stays in server/edge code only. Local-fixture API routes remain the only routes that read local files and never touch Supabase. |
| One-time Python migration | May read `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_KEY`, and `SUPABASE_BUCKET` from the local process environment. Never write values to manifest, checkpoint, logs, or docs. The HTTP client fails closed on any endpoint outside the DS-Viewer allow-list and never reads or writes a clinical patient row. |
| Writable allow-list | Only `dental_studies`, `dental_images`, and Storage bucket `diamond_xrays` may be written. The clinical `patients` table and all other non-DS-Viewer tables are zero-write: no insert, upsert, update, or delete from either the migration CLI or the browser worker. |
| DB RLS | Current `002` grants `authenticated` SELECT/UPDATE. `scripts/supabase/003_live_sync.sql` adds INSERT policies only for `dental_studies` and `dental_images`, plus Storage policies scoped to `diamond_xrays`, using the same `auth.role() = 'authenticated'` check. It must not create, alter, or grant policies on any other clinical table. Also add nullable `captured_by text DEFAULT (auth.jwt() ->> 'sub')` to `dental_images`: live Clerk-token captures record the Clerk `sub` automatically, while historical service-role imports omit the column and remain `NULL`. Service role bypasses RLS by design. |
| Storage | Keep `diamond_xrays` public for read in the current single-tenant deployment; add an authenticated INSERT/UPDATE policy for the same bucket. Validate actual policies in Gate 0 because the production README is unverified. |
| Multi-tenant future | `clinic_id` columns remain nullable today. Before enabling multiple clinics, populate `clinic_id`, derive it from the Clerk session claim, scope SELECT/INSERT/UPDATE policies by it, and move live Storage keys to `<clinic_id>/<patient>/<study>/<file>`. Historical keys stay unscoped unless a separate rekey migration is approved. |
| Verification | After `npm run build`, grep build output and `web/src/**` for `SUPABASE_SERVICE_ROLE_KEY`; result must be zero. Also verify no `.env` values or protected identifiers appear in the plan, manifest, checkpoint, or logs. |

---

## 4. Numbered Execution Checklist & Acceptance Criteria

- [x] **Gate 0 — Read-only preflight**
  - Confirm production tree hashes unchanged; run the existing baseline/secret scan.
  - Inspect actual Supabase table columns, bucket visibility, and policies using read-only queries; record only counts and policy names, never values.
  - Record the clinical `patients` row count with a read-only query; it is outside the writable allow-list and must not be created or altered by Gate 2.
  - Accept: `0` baseline mismatches, `0` secret findings, and a written note that no production file was modified.

- [x] **Gate 1 — Stage**
  - Run `python scripts/stage_production_ds_viewer.py --source-root "C:\DS Viewer" --staging-root artifacts/prod-staging`.
  - Then run the same command with `--verify-only`.
  - Accept: SQLite backup integrity `ok`; `0` hash mismatches; active/deleted/missing counts reconcile to staged `HData.db`; no excluded directories or files present.

- [x] **Gate 2 — Schema and policy migration (before any uploader run)**
  - Apply `001_legacy_columns.sql`, `002_single_tenant_clerk.sql`, and new `scripts/supabase/003_live_sync.sql`.
  - `003_live_sync.sql` must add `image_date` and `i_modify_date` to `dental_images`; add nullable `captured_by text DEFAULT (auth.jwt() ->> 'sub')` to `dental_images`; create/verify unique constraints on `(dental_studies.legacy_patient_id, dental_studies.legacy_study_id)` and `dental_images.legacy_image_id`; and add INSERT policies only for `dental_studies`, `dental_images`, plus Storage scoped to `diamond_xrays`. It must not mention or modify any other clinical table.
  - Historical service-role imports omit `captured_by`, so those rows remain `NULL`; live Clerk-token captures receive the Clerk `sub` from the default.
  - Accept: all additive statements are idempotent; the two DS-Viewer unique constraints exist; SELECT/UPDATE/INSERT policies exist only for `dental_studies` and `dental_images`; Storage INSERT policy exists; browser bundle contains no service-role key name.

- [x] **Gate 3 — Dry-run migration**
  - Run `python -m handy_decoder.supabase_migrate --staging-root artifacts/prod-staging --state artifacts/prod-staging/upload_state.json --dry-run`.
  - Accept: planned study/image counts equal manifest counts, `patients_upserted = 0`, zero requests target the clinical patient table; no Storage objects or DB rows changed; checkpoint file absent or byte-identical.

- [x] **Gate 4 — Full historical upload**
  - Run the same command without `--dry-run`, with `--resume` if a prior run stopped.
  - Accept: every manifest entry reaches a terminal state; `failed = 0`; retries honor backoff; deleted rows remain metadata-only; no `.del` blob appears in `diamond_xrays`; zero writes and zero requests target the clinical patient table.
  - Verified: `497` new JPEG uploads, `0` failed uploads, `0` writes to `patients`, checkpoint written once.

- [x] **Gate 5 — Tiered remote verification**
  - Run with `--verify-remote --verify-hash-sample 25` plus `--baseline-studies`/`--baseline-images` from the Gate 2 read-only snapshot. Default: HEAD status + exact `Content-Length` byte match for 100% of uploaded objects. Add `--verify-all-hashes` only when full-bucket egress is explicitly approved.
  - Accept: verification mode is read-only; 100% of active objects return HEAD `200` with exact manifest byte length; `0` missing objects; `0` blobs newly uploaded for deleted rows; sampled/full hash comparisons report `0 mismatches`; `dental_studies`/`dental_images` totals match `baseline + migrated`; a separate read-only count confirms the clinical patient row count equals the accepted baseline.
  - Verified: `596` `dental_studies` and `4,249` `dental_images` (`238 + 358` and `1,761 + 2,488`); `2,245` objects verified in `diamond_xrays` with `0` missing, `0` length mismatches, and `0` SHA-256 sample mismatches across `25` sampled objects; `0` writes to `patients`. The accepted patient row count is `661` after a user-confirmed legitimate manual clinic addition.

- [x] **Gate 6 — Web outbox implementation**
  - Add v3 Dexie stores, `syncStatus`, `remoteId`, `metadataPatch`, the rewritten guard, `captureSync.ts`, and conflict tests including reference-attachment on UUID adoption.
  - Run `npm test`, `npx tsc --noEmit`, and `npm run build` in `web/`.
  - Accept: new RED tests for every §3.3 rule turn GREEN; all existing tests remain green; typecheck and build exit 0.
  - Verified: `247/247` web tests pass (`0` failures); `npx tsc --noEmit` and `npm run build` exit `0` on Next.js `15.5.29`; `0` `SUPABASE_SERVICE_ROLE_KEY` references in `web/src` or `.next`; `0` writes to `patients` or any non-DS-Viewer table (browser `.from()` targets only `dental_studies` and `dental_images`). Captures render from `captureBlobs` until the single-flight worker uploads them; stable Dexie `imageId`/`studyId` survive UUID reconciliation, and the cockpit drains on boot/online/visible-tab plus a manual **Retry sync**. Windows fixture byte drift was fixed by pinning `fixtures/calibration/*.json` to LF in `.gitattributes`.

- [ ] **Gate 7 — Live offline/online rehearsal**
  - In a browser with clinic credentials: go offline, capture a radiograph, edit comments/TLocation/annotations, then go online.
  - Accept: image renders immediately from `captureBlobs`; UI never blocks on upload; outbox drains; remote object and `dental_images` row appear; `pendingSync` becomes `false` and `syncStatus` becomes `synced`; a later `pullMetadata` preserves the local edits; simulated remote soft-delete hides a synced image.

- [ ] **Gate 8 — Final verification**
  - Run all project suites: `packages/handy-sensor` `npm test`; `web` `npm test`, `npx tsc --noEmit`, `npm run build`; `python -m pytest python/tests -q`; `git diff --check`; baseline + secret + protected-prefix scans; `git status --short`.
  - Accept: all suites pass; baseline `0` mismatches; secret/protected-prefix scans `0` findings; only intended files changed; no production-tree writes; no commits or pushes made unless separately authorized.

### Open implementation choices

- `captureBlobs` is the first implementation of the "local blob/OPFS" requirement. OPFS may replace it later behind the same `getCaptureBlob(imageId)` interface; do not introduce OPFS in the first sync task.
- `ImageDate` and `IModifyDate` are stored as raw text to avoid timezone drift; parse/format only at the UI boundary if needed.
- Stable Dexie PKs with `remoteId` are selected over re-keying to remote UUIDs; re-keying is only permitted with the full same-transaction reference migration described in §3.2.
- Historical Storage keys stay unscoped to preserve already-published URLs. Tenant-prefixed live keys are a deliberate future migration, not part of this plan.
- The Python migration reads the staged SQLite snapshot rather than querying the production database directly, so a future run can be repeated without touching the clinic workstation.
