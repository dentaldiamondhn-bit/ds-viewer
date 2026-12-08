# Design: Feb 15 dedupe + December capture delta

Date: 2026-12-06 · Status: awaiting approval · Author: agent (brainstorming output)

## Intent

Bring the live Supabase DS-Viewer tables back into exact agreement with the
clinic source of truth (`C:\DS Viewer\Data\HData.db`, read-only) by removing the
Feb 15 2026 import rows that duplicate the Nov 30 (Gate 4) canonical rows, and
by uploading the December 4–6 captures that staff took after Gate 4.

Target end state (user-specified): **356 active `dental_studies`,
2,278 active `dental_images`, 0 duplicate `image_path` rows, 0 missing active
captures.**

## Goals

- Delete only Feb 15 rows that are *verified* duplicates of canonical/local
  data, after backing every affected row up to `scripts/backups/`.
- Insert the 6 missing active studies (`147/307`, `249/359`, `249/360`,
  `250/361`, `178/362`, `184/363`) and upload + insert the 33 missing active
  radiographs (local IDs 2953–3010).
- Both scripts run `--dry-run` by default and require an explicit `--apply`.

## Non-goals / anti-goals

- **Zero writes to `patients`** (allow-list hard-fails on `/rest/v1/patients`
  for every method).
- **Zero deletions from Storage `diamond_xrays`** — no DELETE is ever sent to a
  Storage path; the allow-list blocks it outright.
- No re-creation of the rows someone purged server-side after Gate 4 (7
  deleted studies, 243 deleted image rows) — they stay purged.
- No dedupe of Storage objects (13 epoch-path, 3 anon-probe, 1 stale-path
  objects remain untouched and become unreferenced).
- No changes to `web/src/**`, no service-role reference anywhere in `web/`.
- Historical Gate 3–5 path (`supabase_migrate.py` CLI) stays byte-compatible;
  it is only *imported from*, never edited.

## Constraints

- Local DB opened `mode=ro` only; `C:\DS Viewer` never written.
- Credentials come from the existing CLI env vars (`SUPABASE_URL`,
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_KEY`, `SUPABASE_BUCKET`), loaded into
  process memory by the caller; values are never printed or logged.
- `scripts/backups/` gitignored before any backup is written.

## Approaches considered

| # | Approach | Trade-off |
|---|----------|-----------|
| A | Extend `supabase_migrate.py` with a `--live` mode | Reuses tested code but grafts live-DB semantics onto snapshot+manifest+state machinery; risks the Gate 3–5 path for no benefit. |
| **B** | **Two focused scripts in `scripts/` + one shared admin module** | **Chosen.** Historical uploader untouched; diff-only; small testable surface. |
| C | Re-stage the tree and re-run the Gate 4 uploader | Zero new code, but re-copies/re-hashes 2,500+ files, rewrites all 358 studies, and re-creates the deliberately purged rows. Rejected. |

## Structure (approach B)

- `python/src/handy_decoder/supabase_admin.py` — new module:
  - `AdminClient(HttpSupabaseClient)` — extends the existing fail-closed
    allow-list with exactly three additions, all scoped to
    `dental_studies`/`dental_images`:
    - `GET` with `select`/`limit`/`offset`/`id`/`legacy_*` filters (paginated reads),
    - `PATCH` restricted to `id=eq.<uuid>` with a per-table column allow-list
      (`dental_images`: `annotations_json`, `i_comments`, `study_id`;
      `dental_studies`: `s_comments`),
    - `DELETE` restricted to `id=eq.<uuid>` or `id=in.(<uuid>,…)` (chunks of 50).
    - Everything else falls through to the parent, so `patients`, Storage
      `DELETE`/`PATCH`/`PUT`, and unknown endpoints still fail closed.
  - Row builders that mirror `build_plan()` field-for-field, plus a test that
    asserts equality against `build_plan()` on the same fixture rows.
  - `require_env()` (names only) and timestamped backup writer.
- `scripts/dedupe_feb15_import.py` — Step 1 CLI.
- `scripts/reconcile_recent_captures.py` — Step 2 CLI.
- `python/tests/test_supabase_admin.py` — tests (allow-list, row-builder
  equivalence, dry-run writes nothing, delete scoping).
- `.gitignore` += `scripts/backups/`.

Note: the spec says `storage_path`; that column does not exist — the column is
`image_path`, used throughout.

## Verification of Feb 15 study rows (deletion is gated on this)

A Feb study row is deleted only when *all* checks pass:

1. **Primary (236 rows):** its image rows' `image_path` parses to
   `(PatientID, StudyID)` and a live legacy row exists for that key.
2. **Fallback A (1 row, no images):** `paciente_id` → local `PatientNo` and
   `study_number` → local `StudyID` exist, and the legacy row exists.
3. **Fallback B (1 row, patient drift):** `study_number` → local `StudyID`
   exists and a legacy row carries that `legacy_study_id`. This covers
   `1506f853…`, whose Feb path says `147/213` while the local study/image now
   belong to patient 144 (IDs were reassigned after Feb 15).

Any Feb row failing every check is reported and **left in place**. Expected
result: 238/238 verified. Image rows are deleted only for verified studies
(1761 rows: 1747 path-twins + 14 stale, see Decision 1) and after canonical
`study_id` repointing (expected 0) and content copies (expected 0) complete.

## Execution order

1. `scripts/dedupe_feb15_import.py` (dry-run → review → `--apply`)
   read remote → verify → backup → copy content (0 expected) → repoint
   `study_id` (0 expected) → delete Feb image rows → delete Feb study rows →
   post-check counts.
2. `scripts/reconcile_recent_captures.py` (dry-run → review → `--apply`)
   diff active local vs remote → upsert 6 studies (capture returned UUIDs) →
   HEAD + upload 33 JPEGs → insert 33 image rows with `study_id` linked →
   post-check.
3. Read-only verification report: active studies/images, duplicate
   `image_path` count, missing active captures, Storage object count
   (2275 → 2308), and a separate read-only `patients` count to prove it is
   unchanged (661).

## Decisions already made

- **Theirs:** keep all Gate 4 uploads; delete the Feb 15 duplicates; leave the
  post-Gate-4 purge as-is; upload the 6 studies + 33 radiographs; no Storage
  deletions; backups before any mutation.
- **Mine:** dry-run by default, `--apply` to execute; shared admin module in the
  package (testable) with thin `scripts/` CLIs; deletes target exact UUIDs in
  batches of 50 with returned-row counts asserted; `dental_images`/`dental_studies`
  PATCH used only for the content-copy/repoint rules the spec requires.

## Open decision (blocks approval)

**Decision 1 — the 14 twinless Feb image rows.** Your rule says delete only Feb
rows that share an `image_path` with a canonical Nov 30 row (1747 rows), but
your target of 2,278 active images requires deleting all 1761. The 14 without a
twin are: 13 rows for images that are soft-deleted locally today (stale
*active* rows) and 1 (`147/213/147-213-2068.jpg`) whose canonical twin lives at
`144/213/…` after a patient-ID reassignment.

- **Option A (recommended):** delete all 1761 → hits 2,278 / 356 / 0 duplicates
  exactly; each of the 14 is still verified against a local row (deleted or
  re-parented), so nothing canonical is lost. Storage objects are untouched.
- **Option B:** delete only the 1747 twins → honors the literal rule but ends at
  2,292 active images / 357 studies, leaving 14 stale rows and missing both
  stated targets.

## Acceptance criteria

- Python suite green (existing 41 + new admin/dedupe/reconcile tests).
- Dry-runs write nothing (no backup file, no HTTP mutation).
- Post-apply: 356 active studies, 2,278 active images, 0 duplicate
  `image_path`, 0 active local captures missing a row or object, Storage
  object count 2308 (0 deletions), `patients` still 661.
