# DS Viewer clean-room rebuild — design

Date: 2026-11-22
Status: approved by partner (plan supplied 2026-11-22, decisions locked in follow-up)

## Intent and why

In the partner's words: DS Viewer traps all radiographs on a single Windows
acquisition PC. X-rays are captured with a Runyes HDR sensor on Windows, but the
dentist needs to view studies, enhance contrast/sharpening, measure root
lengths, and show X-rays to patients chairside on an Android tablet, Chromebook,
or another workstation — tied cleanly into the existing Supabase backend
(`dental_studies`, `dental_images`, `diamond_xrays` bucket) and the Diamond Link
clinic workflow.

The job is therefore **reading, enhancing, measuring and distributing** studies
away from the acquisition PC — not replacing acquisition itself.

## Goals

- Offline-first viewing of legacy studies on Android tablets, Chromebook and desktop.
- Faithful one-time and incremental import from `HData.db`: soft-delete filtering,
  verified tooth mapping, stable external IDs.
- Reproduce the legacy study layout templates and retake behaviour.
- Non-destructive, real-time enhancement and millimeter measurement.
- Sync to the clinic's existing Supabase schema.

## Non-goals

- Replacing the Windows acquisition driver. A browser/Capacitor app cannot drive
  the Runyes HDR sensor; acquisition stays on the Windows PC.
- DRM, licensing or obfuscation of the legacy binary.
- Reproducing enhancement at save time. Saved JPEGs are un-enhanced (verified).

## Anti-goals (what would make this a failure)

- Cloud-only viewing that breaks when the clinic network is down.
- Destructive edits to archived JPEGs.
- Guessing tooth-bit or layout semantics that the data does not support.

## Constraints (from read-only analysis of the legacy app)

- Source tree `C:\opencode\DS Viewer` is a read-only analysis target.
- Saved images are 1200×1600 grayscale-in-RGB JPEGs.
- `Sensor8.raw` is 16-bit big-endian; a value-only LUT reproduces the paired
  JPEG with R²≈0.9632.
- Legacy `12011113_*` gain/offset/pixel-map and `X_CLAHE` were **not** applied
  to the saved JPEG (empirically verified) — see spec §2.5.
- Soft deletion is `PDeleted`/`SDeleted`/`IDeleted=1` plus a `.jpg.del` rename.
- Node 24.16 with native TypeScript type stripping and built-in `node:sqlite`;
  the parser and its tests need **no third-party packages**.

## Approaches considered

1. **Full replacement including sensor acquisition** — rejected. A web/PWA layer
   cannot talk to the Runyes HDR driver; this would require native Windows work
   unrelated to the chairside bottleneck.
2. **Viewer + Supabase, with the Windows PC continuing to acquire and a small
   folder watcher publishing results** — **chosen**. It solves the stated
   bottleneck directly, keeps acquisition untouched, and preserves the existing
   on-PC archive as the source of truth during migration.
3. **Live SQLite access from each tablet** — rejected. No offline behaviour,
   brittle file locking over a share, and no conflict handling.

## Decisions — partner

- **Stack:** Next.js (React + TypeScript) + Tailwind; Capacitor for Android
  tablets, installable PWA on Chromebook/desktop.
- **Look:** modern glassmorphic dark/light clinical theme — dark-first for
  radiograph reading, light parity for intake/charting.
- **Data:** Supabase (Postgres + Storage) using `dental_studies`, `dental_images`
  and `diamond_xrays`; Dexie.js in the client for offline-first caching.
- **Access modes:** (1) migration/importer CLI reading `HData.db`, filtering
  deleted records, decoding tooth bits, uploading active studies/images;
  (2) optional legacy bridge preserving `PatientID`/`StudyID`/`ImageID` as
  external reference columns so incremental syncs never duplicate records.
- **`SAlignment` layouts:** exact templates for `2` (1×2), `4` (2×2),
  `5` (1 upper + 4 lower), `6` (1×4), `18` (18-picture FMX), `20` (4×5).
  `7` (`+`) and any unknown code render as a standard responsive grid sorted by
  `IArrayPos`, then `ImageDate`, with **no assumed slot geometry**.
- **`TLocation`:** strict bidirectional encoder/decoder for the **33-character
  permanent** format only (`2–9`: UR 1–8; `10–17`: UL 9–16; `18–25`: LR 32–25;
  `26–33`: LL 24–17; char 1 is a leading flag). Any **21-character deciduous**
  string is stored **verbatim** and labelled legacy — no guessed bit positions.
- **Tooth display:** one-click FDI ↔ Universal notation toggle, display only;
  underlying data stays Universal numbers.
- **Retakes:** images sharing `(StudyID, IArrayPos)` render in one slot with a
  stack badge (`1/2`) that flips between retakes.
- **Editor MVP:** brightness/contrast/gamma, invert, CLAHE (9×9, clip-limit
  presets), unsharp mask, rotate/flip/mirror, zoom/pan, two-point calibration
  and millimeter ruler.
- **Editor Phase 2:** pseudo-color LUTs (caries/saprodontia), emboss, local
  standard deviation, DICOM Secondary Capture export via `dcmjs`.

## Decisions — builder's calls

- **Fixture set:** one study per layout code plus the deciduous case and a
  soft-delete case; exact IDs in `scripts/copy-fixtures.ps1`. The full
  `HData.db` is copied, but only 41 image files are staged.
- **Parser runtime:** `node:sqlite` + native TS stripping instead of
  `better-sqlite3`/`tsx`, so tests run with `node --test` and zero installs.
- **Fallback grid sort order:** `IArrayPos` ascending, then `ImageDate`, then
  `ImageID`, all stable and deterministic.
- **Internal tooth type:** `{ teeth: number[]; dentition: 'permanent' | 'legacy-deciduous'; raw?: string }`.

## Builder check — builder's additional calls

- **Windows bridge is scaffold-only in Step 1.** `windows-bridge/` is created as
  an empty placeholder; no watcher is implemented until its contract (source
  folder, trigger, upload target, metadata) is decided.
- **Missing files are first-class.** Seven fixture DB rows have no JPEG; the
  reader reports `fileExists: false` instead of dropping them.
- **Retake grouping** is by `IArrayPos`, with deterministic date/id ordering for
  rows that have no slot index.

## Locked decisions — partner (2026-11-22, all 7 builder-check questions)

1. **Supabase schema contract.** Keep existing columns; add one idempotent,
   non-breaking migration of nullable columns:
   - `dental_studies`: `clinic_id`, `legacy_patient_id`, `legacy_study_id`,
     `patient_no`, `patient_name`, `s_alignment`, `s_description`, `s_comments`,
     `is_deleted` — with a unique index on `(legacy_patient_id, legacy_study_id)`.
   - `dental_images`: `clinic_id`, `legacy_image_id` (unique), `i_array_pos`,
     `t_location_raw`, `teeth_universal int[]`, `dentition`, `i_comments`,
     `acquire_mode`, `is_deleted`, `annotations_json jsonb` (calibration ratio,
     ruler lines, saved enhancement presets). **No separate `dental_annotations`
     table for MVP.**
2. **Auth and RLS ownership.** Clinic-scoped via `clinic_id`, not per-dentist
   ownership: every operatory tablet/browser reads all clinic studies. Tablet/web
   users sign in with Supabase Auth (shared clinic login, or per-dentist accounts
   all mapped to the same `clinic_id` through RLS). The importer and future
   Windows bridge use `SUPABASE_SERVICE_ROLE_KEY` server-side.
3. **Import reconciliation.** Idempotent **upsert** keyed on
   `(legacy_patient_id, legacy_study_id)` and `legacy_image_id`. Never overwrite
   an `annotations_json` created in the new app. Legacy soft deletes
   (`SDeleted=1` / `IDeleted=1` / `.del`) propagate as `is_deleted=true`; never
   hard-delete Supabase rows.
4. **Editable / persisted state.**
   - Transient: pan, zoom, live slider exploration (brightness/contrast/gamma/
     CLAHE/invert/sharpen).
   - Persisted (Dexie first, synced to Supabase): millimeter calibration ratio,
     saved ruler measurements, tooth selections (`teeth_universal`), and image /
     study comments including the four `template.ini` quick-insert templates.
5. **Offline scope.** Sync **all study/patient metadata** (~352 studies) into
   Dexie for instant offline search. Cache radiograph JPEGs **on demand** in an
   LRU cache capped around 250 MB when a study is opened; do not bulk-preload
   the ~760 MB archive.
6. **Windows bridge.** Scaffold-only for the Web Viewer MVP. Phase 2 watcher over
   `Data\HData.db` and `Images\<PatientID>\<StudyID>\*.jpg`, uploading directly to
   the `diamond_xrays` bucket and upserting metadata to Supabase.
7. **Diamond Link.** Shares the same Supabase database/storage and matches
   patients by `PatientNo` / `legacy_patient_id`. Expose deep links
   `/patients/[patientNo]` and `/studies/[studyId]` so Diamond Link can launch
   straight into a patient's radiographs.

Still open from the legacy analysis (do not block the rebuild): the exact vendor
raw→JPEG formula, `AcquireMode` enum values, the 21-character primary-tooth grid,
DICOM tags, and function-level legacy binary behavior.

## Step 1 scope (this turn)

1. Copy read-only fixtures into `fixtures/`.
2. Scaffold `fixtures/`, `scripts/`, `web/`, `windows-bridge/`.
3. Implement and unit-test the `TLocation` codec, layout resolver and
   `HData.db` reader **before** any UI work.
