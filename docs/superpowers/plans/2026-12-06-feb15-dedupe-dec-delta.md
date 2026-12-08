# Feb 15 Dedupe + December Delta Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Delete the 1,761 duplicate Feb 15 `dental_images` rows and 238 duplicate Feb 15 `dental_studies` rows (after backup), then insert the 6 missing active studies and 33 missing December radiographs, landing Supabase at 356 active studies / 2,278 active images / 0 duplicate `image_path` / 0 missing captures.

**Architecture:** Two thin CLIs in `scripts/` delegate to a new testable package module `handy_decoder.supabase_admin`, which extends the existing fail-closed `HttpSupabaseClient` with row-scoped `PATCH`/`DELETE` on `dental_studies`/`dental_images` only. The historical Gate 3–5 uploader (`supabase_migrate.py`) is imported from but never edited.

**Tech Stack:** Python 3.11+, stdlib `urllib`/`sqlite3`/`argparse`, `pytest` (pythonpath=src).

**Spec:** `docs/superpowers/specs/2026-12-06-feb15-dedupe-dec-delta-design.md` (approved, Decision 1 = Option A: delete all 1,761).

## Global Constraints

- `C:\DS Viewer\Data\HData.db` opened read-only (`read_only_uri` + `uri=True`); `C:\DS Viewer` is never written.
- **0 writes to `patients`**: `AdminClient` hard-fails `/rest/v1/patients` for every HTTP method before any socket opens.
- **0 deletions from Storage `diamond_xrays`**: `DELETE`/`PATCH`/`PUT` on any `/storage/v1/object/diamond_xrays/` path hard-fails.
- **0 references to `SUPABASE_SERVICE_ROLE_KEY` in `web/src/**`** (asserted by a test).
- Delete exactly the Option A set: 1,761 Feb image rows + 238 Feb study rows. Nothing else is deleted; purged rows stay purged; the 17 orphan storage objects stay untouched.
- Gate 4 canonical rows are never deleted; the only permitted mutation of them is the spec's content-copy `PATCH` (expected count: 0).
- Dry-run is the default. `--apply` is required for any write; `--dry-run` and `--apply` together exit 2. No backup file is written in dry-run.
- Credentials load into process memory only (env vars or `--env-file` parsed into `os.environ`); values are never printed or logged. `SUPABASE_BUCKET` must equal `diamond_xrays`.
- Target counts: 356 active studies, 2,278 active images, 0 duplicate `image_path`, 0 missing December captures, Storage objects 2,275 → 2,308 (33 added, 0 removed), `patients` unchanged at 661.
- No commit/push without pre-commit verification: `python -m pytest` (workdir `python/`) **and** `npm test` (workdir `web/`) both green, plus the grep checks in Task 7.

## Review Focus

1. **A Feb row that fails all three verification checks must never be deleted** (deleting a non-duplicate destroys data) → pinned by `test_build_dedupe_plan_excludes_unverified_studies_and_their_images` and `test_run_dedupe_apply_deletes_only_verified_rows`.
2. **Allow-list regression: any request reaching `patients` or Storage deletion** → pinned by `test_admin_client_blocks_patients_endpoint_for_every_verb` and `test_admin_client_blocks_storage_delete_and_patch`.
3. **Dry-run that mutates anyway (PATCH/DELETE/POST body) or writes a backup file** → pinned by `test_run_dedupe_dry_run_makes_only_get_requests_and_no_backup` and `test_reconcile_dry_run_issues_no_mutations_and_uploads_nothing`.
4. **Non-idempotent re-run re-uploading objects or re-inserting rows** → pinned by `test_run_dedupe_is_idempotent`, `test_reconcile_is_idempotent`, and `test_reconcile_skips_upload_when_object_present_with_matching_size`.
5. **New image rows inserted with missing/wrong `study_id` linkage or field mapping drift from `build_plan()`** → pinned by `test_reconcile_links_image_study_id_from_upserted_study` and `test_image_row_builder_matches_build_plan`.

---

### Task 1: Gitignore `scripts/backups/`

**Files:**
- Modify: `.gitignore`

**Interfaces:**
- Consumes: nothing.
- Produces: git-ignored `scripts/backups/` (required before Task 3 writes any backup).

- [ ] **Step 1: Add the ignore rule**

Append to `.gitignore`:

```
# timestamped Supabase row backups (may contain clinical metadata)
scripts/backups/
```

- [ ] **Step 2: Verify it takes effect**

Run: `git check-ignore -v scripts/backups/test.json`
Expected: prints the `.gitignore` line matching `scripts/backups/`.

- [ ] **Step 3: Commit**

```bash
git add .gitignore
git commit -m "chore: gitignore scripts/backups"
```

---

### Task 2: `AdminClient` — scoped allow-list, select, patch, delete

**Files:**
- Create: `python/src/handy_decoder/supabase_admin.py`
- Test: `python/tests/test_supabase_admin.py`

**Interfaces:**
- Consumes: `HttpSupabaseClient` (constructor, `_request`, `_assert_allowed_request`, `_auth_headers`), `RemoteError`, `REQUIRED_BUCKET` from `handy_decoder.supabase_migrate` — imported, never edited.
- Produces (used by Tasks 3–6):
  - `class AdminError(RuntimeError)`
  - `class AdminClient(HttpSupabaseClient)` with
    - `select_rows(table: str, columns: str = "*", *, limit: int = 1000, offset: int = 0, filters: Mapping[str, str] | None = None) -> list[dict]` — paginated GET (`limit` 1000 loops internally until a short page).
    - `patch_row(table: str, row_id: str, values: Mapping[str, Any]) -> None` — `PATCH ?id=eq.<uuid>` with `Prefer: return=minimal`.
    - `delete_rows(table: str, row_ids: Sequence[str]) -> int` — `DELETE ?id=in.(<uuid>,…)` in chunks of `DELETE_CHUNK = 50`, `Prefer: return=representation`; returns number of rows the server reports deleted; `AdminError` if `row_ids` is empty.
  - Module constants: `ADMIN_TABLES = frozenset({"dental_studies", "dental_images"})`, `PATCH_COLUMNS = {"dental_studies": frozenset({"s_comments"}), "dental_images": frozenset({"annotations_json", "i_comments", "study_id"})}`, `DELETE_CHUNK = 50`.
- Allow-list rules (fail closed; implemented by overriding `_assert_allowed_request` and delegating to `super()` for `GET`/`HEAD`/`POST` whose query keys the parent already accepts):
  - `PATCH`: only `/rest/v1/dental_studies|dental_images`, query exactly `id=eq.<uuid-regex>`, all `values` keys ⊆ `PATCH_COLUMNS[table]`, non-empty `values`.
  - `DELETE`: only those two paths, query exactly `id=in.(uuid,…)` (or `id=eq.<uuid>`), ≤ 50 well-formed uuids. Any Storage path or `/rest/v1/patients` with `DELETE` fails.
  - `GET` (admin extras): only those two paths; query keys ⊆ `{select, limit, offset, id, legacy_patient_id, legacy_study_id, legacy_image_id, study_id, is_deleted, image_path}`.
  - Anything else (unknown path, unknown query key, `patients` for any verb, Storage for `DELETE`/`PATCH`/`PUT`) raises `RemoteError` before `_request` builds a socket.

- [ ] **Step 1: Write the failing tests** in `python/tests/test_supabase_admin.py` (mirror the `monkeypatch.setattr(urllib.request, "urlopen", …)` recorder style of `test_supabase_migrate.py::test_http_client_blocks_patients_endpoint`):

```python
def test_admin_client_blocks_patients_endpoint_for_verb(monkeypatch):  # parametrize GET/POST/PATCH/DELETE
    # assert pytest.raises(migrate.RemoteError) and attempts == []

def test_admin_client_blocks_storage_delete_and_patch(monkeypatch):
    # DELETE and PATCH on .../storage/v1/object/diamond_xrays/a/b.jpg raise, attempts == []

def test_admin_client_allows_scoped_delete_on_dental_tables(monkeypatch):
    # fake urlopen returns b'[{"id":"u1"},{"id":"u2"}]'; delete_rows("dental_images", ["u1","u2"]) == 2;
    # captured request: method DELETE, path /rest/v1/dental_images, query id=in.(u1,u2)

def test_admin_client_blocks_unscoped_delete(monkeypatch):
    # delete_rows("dental_images", []) raises AdminError;
    # _request("DELETE", ".../rest/v1/dental_images?legacy_image_id=is.null", ...) raises RemoteError

def test_admin_client_chunks_delete_batches_over_50(monkeypatch):
    # 120 uuids -> exactly 3 DELETE requests, each with <= 50 ids, return value 120

def test_admin_client_blocks_patch_with_disallowed_column(monkeypatch):
    # PATCH dental_images {"patient_name": "x"} raises RemoteError; {"s_comments": "x"} on dental_studies passes

def test_admin_client_blocks_patch_without_row_id(monkeypatch):
    # PATCH with no query or id=is.null raises RemoteError

def test_admin_client_blocks_get_with_unknown_query_key(monkeypatch):
    # GET ?select=id&foo=1 raises; GET with offset=1000 succeeds

def test_admin_client_still_allows_storage_upload_and_head(monkeypatch):
    # head_object() and upload_object() delegate to parent behavior (no regression)
```

- [ ] **Step 2: Run tests to verify they fail**

Run (workdir `C:\opencode\DS-Viewer\python`): `python -m pytest tests/test_supabase_admin.py -v`
Expected: FAIL with `ModuleNotFoundError` / `AttributeError: ... no attribute 'AdminClient'`.

- [ ] **Step 3: Implement `supabase_admin.py`** with the constants and `AdminClient` per the Interfaces block; import `HttpSupabaseClient`, `RemoteError`, `REQUIRED_BUCKET` from `.supabase_migrate`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_supabase_admin.py -v`
Expected: PASS (all 9+ tests).

- [ ] **Step 5: Commit**

Run pre-commit verification (`python -m pytest` in `python/`, `npm test` in `web/`), then:

```bash
git add python/src/handy_decoder/supabase_admin.py python/tests/test_supabase_admin.py
git commit -m "feat: AdminClient with row-scoped dental-table allow-list"
```

---

### Task 3: Row builders, Feb verification, plan builder, backup writer

**Files:**
- Modify: `python/src/handy_decoder/supabase_admin.py`
- Test: `python/tests/test_supabase_admin.py`

**Interfaces:**
- Consumes: `build_plan`, `read_only_uri`, `_as_int/_as_bool/_as_text`, `decode_t_location` from `supabase_migrate` (read-only reuse).
- Produces (used by Tasks 4–6):
  - `read_live_rows(db_path: Path) -> tuple[list[dict], list[dict], list[dict]]` — `(patients, studies, images)` from the live `HData.db` via `read_only_uri` + `uri=True`, images joined with `SDeleted`/`PDeleted` exactly as `read_staged_rows` does.
  - `build_study_row(row: Mapping[str, Any], patient: Mapping[str, Any]) -> dict[str, Any]` — field-for-field identical to `build_plan`'s study rows (including `study_number = f"legacy-{StudyID}"`, `paciente_id` fallback to str(PatientID), `is_deleted = SDeleted or PDeleted`).
  - `build_image_row(row: Mapping[str, Any], *, study_uuid: str, file_size: int, base_url: str = "") -> dict[str, Any]` — exactly `build_plan`'s `mapped` dict (same keys/order of computation, `public_url` built the same way when `base_url` is set) plus `study_id = study_uuid`; `file_size` comes from the on-disk file (`path.stat().st_size`) instead of the manifest.
  - `verify_feb_study(row: Mapping[str, Any], *, paths_by_uuid: Mapping[str, list[str]], legacy_keys: set[tuple[str, str]], local_keys: set[tuple[str, str]], local_study_ids: set[int], patients_no_to_id: Mapping[str, int]) -> str` returning one of `"path"`, `"paciente"`, `"study_number"`, `"unverified"`:
    1. `"path"` — its image paths parse to exactly one `(PatientID, StudyID)` key ∈ `legacy_keys`.
    2. `"paciente"` — `paciente_id` → `PatientNo` → local `PatientID`, and `(pid, str(study_number))` ∈ `legacy_keys`.
    3. `"study_number"` — `str(study_number)` ∈ `local_study_ids` **and** some legacy row has `legacy_study_id == str(study_number)` (covers the patient-drift row `1506f853…`).
    4. `"unverified"` otherwise.
  - `@dataclass(frozen=True) class DedupePlan` with `study_delete_ids`, `image_delete_ids` (tuples of uuids), `study_patches`, `image_patches` (`tuple[tuple[str, dict], …]`), `image_repoints` (`tuple[tuple[str, str], …]` = canonical image uuid → canonical study uuid), `unverified` (tuple of raw rows).
  - `build_dedupe_plan(remote_studies: list[dict], remote_images: list[dict], *, local_keys, local_study_ids, patients_no_to_id) -> DedupePlan` — Feb rows = `legacy_study_id is None` / `legacy_image_id is None`; a Feb image row is deletable only if its `study_id` is a verified Feb study uuid; patches/repoints computed by the spec's copy and repoint rules (expected 0 each).
  - `write_backup(backup_dir: Path, *, label: str, tables: Mapping[str, Sequence[Mapping[str, Any]]], now: datetime | None = None) -> Path` — creates `backup_dir`, writes `<label>-YYYYMMDDTHHMMSSZ.json` containing `{"createdAt", "tables": {...full rows...}}`, returns the path. `now` is injectable for deterministic tests.

- [ ] **Step 1: Write the failing tests** (append to `test_supabase_admin.py`):

```python
def test_study_row_builder_matches_build_plan(tmp_path):
    # create the same staging fixture test_supabase_migrate uses; plan = migrate.build_plan(...)
    # for each plan.study_rows: assert build_study_row(local_row, local_patient) == plan_row

def test_image_row_builder_matches_build_plan(tmp_path):
    # assert build_image_row(row, study_uuid="uuid", file_size=manifest_bytes) == {**plan_image.mapped, "study_id": "uuid"}
    # with base_url="" so public_url is None in both

def test_verify_feb_study_path_primary():      # one P/S key in legacy_keys -> "path"
def test_verify_feb_study_paciente_fallback(): # no images, paciente+study_number match -> "paciente"
def test_verify_feb_study_study_number_fallback():  # local StudyID exists + legacy row with that legacy_study_id -> "study_number"
def test_verify_feb_study_unverified_when_no_match() -> "unverified"

def test_build_dedupe_plan_excludes_unverified_studies_and_their_images():
    # synthetic remote sets: 2 verified studies (path + study_number fallback) with 3 image rows,
    # 1 unverified study with 1 image row -> image_delete_ids excludes that image, unverified has 1 entry

def test_build_dedupe_plan_computes_copies_and_repoints():
    # feb twin has annotations_json, canonical twin lacks -> image_patches has 1 entry targeting the canonical uuid;
    # canonical image row pointing at a feb uuid -> image_repoints has 1 entry

def test_write_backup_creates_timestamped_json(tmp_path):
    # now=fixed datetime; returns scripts-style path; file parses as JSON with both tables' rows; filename matches pattern
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_supabase_admin.py -v`
Expected: FAIL (`ImportError`/`AttributeError` for the new names).

- [ ] **Step 3: Implement** `read_live_rows`, `build_study_row`, `build_image_row`, `verify_feb_study`, `DedupePlan`, `build_dedupe_plan`, `write_backup` in `supabase_admin.py`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_supabase_admin.py -v`
Expected: PASS.

- [ ] **Step 5: Commit** (after `python -m pytest` + `npm test` green)

```bash
git add python/src/handy_decoder/supabase_admin.py python/tests/test_supabase_admin.py
git commit -m "feat: dedupe plan builder, Feb verification, row builders, backup writer"
```

---

### Task 4: `run_dedupe` orchestration

**Files:**
- Modify: `python/src/handy_decoder/supabase_admin.py`
- Test: `python/tests/test_supabase_admin.py`

**Interfaces:**
- Consumes: `AdminClient.select_rows/patch_row/delete_rows`, `build_dedupe_plan`, `write_backup` from Tasks 2–3.
- Produces: `run_dedupe(client: AdminClient, *, apply: bool, backup_dir: Path) -> dict[str, Any]` returning `{"feb_studies_total", "feb_images_total", "verified_studies", "unverified_studies", "study_deletes", "image_deletes", "image_copies", "study_copies", "image_repoints", "backup_path", "post_counts"}` (`backup_path` is `None` and `post_counts` `{}` unless `apply`).

Execution order inside `run_dedupe` (asserted by tests): select all rows from both tables → `build_dedupe_plan` → **abort with `AdminError` if `plan.unverified` is non-empty** (report rows, change nothing) → if `apply`: `write_backup` (full rows of everything to be deleted *and* patched) → content-copy `PATCH`es → `study_id` repoint `PATCH`es → delete image rows (chunks) → delete study rows (chunks) → re-select for `post_counts`. When `apply=False`, only the select happens.

- [ ] **Step 1: Write the failing tests:**

```python
def test_run_dedupe_dry_run_makes_only_get_requests_and_no_backup(tmp_path, monkeypatch):
    # recording fake client over canned feb/legacy rows; run_dedupe(..., apply=False)
    # assert recorded methods ⊆ {"GET"} and (tmp_path/"backups") has no files

def test_run_dedupe_never_requests_patients(tmp_path, monkeypatch):
    # run twice: apply=False and apply=True (canned responses); assert no recorded url contains "/rest/v1/patients"

def test_run_dedupe_apply_deletes_only_verified_rows(tmp_path, monkeypatch):
    # canned remote rows incl. 1 unverified study -> pytest.raises(AdminError), zero PATCH/DELETE recorded
    # all-verified canned rows -> recorded DELETE ids == plan sets; backup file exists and contains every deleted row

def test_run_dedupe_apply_orders_backup_then_copies_then_deletes(tmp_path, monkeypatch):
    # event log: backup write < first PATCH < first DELETE

def test_run_dedupe_is_idempotent(tmp_path, monkeypatch):
    # canned remote with no feb rows -> summary zeros, zero mutating requests, no backup written
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_supabase_admin.py -k run_dedupe -v`
Expected: FAIL (`NameError: run_dedupe`).

- [ ] **Step 3: Implement `run_dedupe`** per the Interfaces execution order.

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_supabase_admin.py -v`
Expected: PASS (all).

- [ ] **Step 5: Commit** (after `python -m pytest` + `npm test` green)

```bash
git add python/src/handy_decoder/supabase_admin.py python/tests/test_supabase_admin.py
git commit -m "feat: run_dedupe orchestration with backup-first ordering"
```

---

### Task 5: `scripts/dedupe_feb15_import.py` CLI

**Files:**
- Create: `scripts/dedupe_feb15_import.py`
- Test: `python/tests/test_supabase_admin.py`

**Interfaces:**
- Consumes: `AdminClient`, `run_dedupe`, `AdminError` from Tasks 2–4.
- Produces: `require_env(env_file: Path | None = None) -> None` in `supabase_admin.py` (Task 6's CLI also imports it): parses `--env-file` lines `KEY=VALUE` into `os.environ` **in memory only** (never echoing values), then validates `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET == "diamond_xrays"` are present, raising `AdminError` (CLI exits 2) otherwise.
- Produces: `main(argv: Sequence[str] | None = None) -> int` in `scripts/dedupe_feb15_import.py` with flags `--apply`, `--dry-run` (mutually exclusive → exit 2), `--env-file PATH`, `--backup-dir PATH` (default `scripts/backups/`), `--max-retries N`.
- Script header must insert `Path(__file__).resolve().parents[1] / "python" / "src"` into `sys.path` before importing `handy_decoder.supabase_admin` (the package is not pip-installed).

- [ ] **Step 1: Write the failing tests:**

```python
def test_dedupe_cli_defaults_to_dry_run(monkeypatch):
    # load scripts/dedupe_feb15_import.py via importlib.util.spec_from_file_location;
    # stub supabase_admin.run_dedupe capturing kwargs; env set to valid dummy values
    # main([]) -> 0 with apply=False; main(["--apply"]) -> 0 with apply=True

def test_dedupe_cli_rejects_dry_run_plus_apply(monkeypatch):
    # main(["--dry-run", "--apply"]) == 2 and run_dedupe never called

def test_dedupe_cli_missing_credentials_exits_2_without_constructing_client(monkeypatch):
    # SUPABASE_URL/KEY unset, no --env-file -> main([]) == 2, AdminClient never instantiated
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_supabase_admin.py -k cli -v`
Expected: FAIL (file does not exist).

- [ ] **Step 3: Implement the CLI** — argparse, `require_env`, construct `AdminClient(base_url, service_key, rest_key=os.environ.get("SUPABASE_KEY", ""))`, call `run_dedupe`, print a human-readable summary (counts only, never values of env vars), return 0 / 1 (`AdminError` with unverified rows) / 2 (config).

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_supabase_admin.py -v`
Expected: PASS.

- [ ] **Step 5: Commit** (after `python -m pytest` + `npm test` green)

```bash
git add scripts/dedupe_feb15_import.py python/tests/test_supabase_admin.py
git commit -m "feat: dedupe_feb15_import CLI (dry-run default)"
```

---

### Task 6: `run_reconcile` + `scripts/reconcile_recent_captures.py`

**Files:**
- Modify: `python/src/handy_decoder/supabase_admin.py`
- Create: `scripts/reconcile_recent_captures.py`
- Test: `python/tests/test_supabase_admin.py`

**Interfaces:**
- Consumes: `read_live_rows`, `build_study_row`, `build_image_row`, `AdminClient` (incl. inherited `upsert_studies`, `upsert_images`, `head_object`, `upload_object` from the parent), `require_env` (Task 5).
- Produces:
  - `build_reconcile_plan(patients, studies, images, remote_studies, remote_images) -> ReconcilePlan` where `@dataclass(frozen=True) class ReconcilePlan` has `study_rows` (built rows for **active** local studies with no legacy row; active = `SDeleted` false and `PDeleted` false), `image_jobs` (`tuple[tuple[dict, Path], …]`: mapped row *without* `study_id` + absolute local JPEG path, for **active** local images with no `legacy_image_id` row), `skipped_deleted_images: int`, `skipped_deleted_studies: int`. Object path is `f"{PatientID}/{StudyID}/{PatientID}-{StudyID}-{ImageID}.jpg"` under `C:\DS Viewer\Images\` (path passed in as `images_root`).
  - `run_reconcile(client: AdminClient, *, apply: bool, db_path: Path, images_root: Path, base_url: str) -> dict[str, Any]` — reads live DB (`mode=ro`), selects remote rows, builds the plan; if `apply`: upserts `study_rows` first (capturing returned uuids by legacy key; uuid for an already-present study comes from the existing remote row), then per image job: `head_object` → upload only if absent or size mismatch → `build_image_row(row, study_uuid=…, file_size=path.stat().st_size, base_url=base_url)` → `upsert_images` in batches of 100. Returns summary `{"studies_to_insert", "images_to_insert", "uploads_needed", "objects_uploaded", "objects_already_present", "skipped_deleted_images", "skipped_deleted_studies", "post_counts"}`.
  - `verify_reconciliation(client: AdminClient, *, db_path: Path, images_root: Path) -> dict[str, Any]` — **read-only** report: remote active study/image counts, duplicate `image_path` count, active local captures missing a row or object, storage object count (bucket walk), and `patients` row count via `GET /rest/v1/patients?select=id&limit=0` + `Prefer: count=exact` (read-only, never a write). Used by `--verify-only`.
- CLI `scripts/reconcile_recent_captures.py`: flags `--apply`/`--dry-run` (mutually exclusive → exit 2), `--env-file`, `--db` (default `C:\DS Viewer\Data\HData.db`), `--images-root` (default `C:\DS Viewer\Images`), `--verify-only`, `--max-retries`; same `sys.path` insert as Task 5; `--verify-only` implies no writes regardless of other flags.

- [ ] **Step 1: Write the failing tests:**

```python
def test_reconcile_dry_run_issues_no_mutations_and_uploads_nothing(tmp_path, monkeypatch):
    # canned local rows (tmp sqlite, mode=ro) + canned remote; apply=False
    # recorded methods ⊆ {"GET", "HEAD"}; no backup files

def test_reconcile_never_requests_patients(tmp_path, monkeypatch):
    # apply=False and apply=True runs; no recorded url contains "/rest/v1/patients"
    # (verify_reconciliation's explicit read-only patients count is excluded from this fixture)

def test_reconcile_skips_locally_deleted_images(tmp_path, monkeypatch):
    # local fixture has 1 active + 1 IDeleted image, neither remote -> plan.image_jobs has 1 entry,
    # skipped_deleted_images == 1

def test_reconcile_inserts_only_missing_studies(tmp_path, monkeypatch):
    # 1 active study present remotely, 1 missing -> plan.study_rows has 1 entry

def test_reconcile_links_image_study_id_from_upserted_study(tmp_path, monkeypatch):
    # fake upsert_studies returns {("249","359"): "uuid-359"}; captured image row study_id == "uuid-359"

def test_reconcile_skips_upload_when_object_present_with_matching_size(tmp_path, monkeypatch):
    # head_object returns size == file size -> upload_object not called, objects_already_present == 1

def test_reconcile_uploads_when_object_missing(tmp_path, monkeypatch):
    # head_object returns None -> upload_object called once with object path P/S/P-S-I.jpg

def test_reconcile_is_idempotent(tmp_path, monkeypatch):
    # everything already present remotely -> zero study/image upserts, zero uploads

def test_verify_only_mode_performs_no_writes(tmp_path, monkeypatch):
    # verify_reconciliation over canned data: recorded methods ⊆ {"GET", "HEAD"}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest tests/test_supabase_admin.py -k reconcile -v`
Expected: FAIL (`NameError`).

- [ ] **Step 3: Implement** `build_reconcile_plan`, `run_reconcile`, `verify_reconciliation`, then the CLI (thin: `require_env` → client → dispatch `--verify-only` / `run_reconcile` → print summary).

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest tests/test_supabase_admin.py -v`
Expected: PASS (all).

- [ ] **Step 5: Commit** (after `python -m pytest` + `npm test` green)

```bash
git add python/src/handy_decoder/supabase_admin.py scripts/reconcile_recent_captures.py python/tests/test_supabase_admin.py
git commit -m "feat: reconcile_recent_captures for the December delta"
```

---

### Task 7: Repo-wide guards + full suites

**Files:**
- Test: `python/tests/test_supabase_admin.py`

**Interfaces:**
- Consumes: repo layout (`web/src`, `scripts/`).
- Produces: two guard tests that run in every future suite execution.

- [ ] **Step 1: Write the failing tests:**

```python
def test_web_src_contains_no_service_role_reference():
    # repo_root = Path(__file__).resolve().parents[2]
    # for every file under repo_root/"web"/"src" with suffix in {".ts", ".tsx", ".js", ".jsx"}:
    #     assert "SUPABASE_SERVICE_ROLE_KEY" not in text
    # assert at least 50 files were checked (guards against an empty glob)

def test_scripts_never_target_patients_or_storage_delete():
    # static scan of scripts/dedupe_feb15_import.py + scripts/reconcile_recent_captures.py:
    # assert '"/rest/v1/patients"' not in text and "DELETE" is not hand-written there
    # (all requests must come from AdminClient's allow-list)
```

- [ ] **Step 2: Run tests to verify they pass immediately** (these are guard tests; if either fails, fix the offending file first)

Run: `python -m pytest -v`
Expected: PASS — full Python suite green (existing 42 + all new).

- [ ] **Step 3: Run the web suite**

Run (workdir `C:\opencode\DS-Viewer\web`): `npm test`
Expected: all tests pass (220 existing, unaffected).

- [ ] **Step 4: Commit** (both suites green)

```bash
git add python/tests/test_supabase_admin.py
git commit -m "test: guard web/src against service-role refs and scripts against patient/storage writes"
```

---

### Task 8: Execution — dry-runs, apply, verification report

**Files:** none created (uses Tasks 1–6 outputs; any fix discovered here goes back into its owning task with a RED→GREEN cycle and its own commit).

**Interfaces:**
- Consumes: both CLIs with `--env-file "C:\DS Viewer\.env.local"` (credentials into memory only).
- Produces: the final verification report.

- [ ] **Step 1: Pre-flight read-only baseline**

Run: `python scripts/reconcile_recent_captures.py --verify-only --env-file "C:\DS Viewer\.env.local"`
Expected: studies 588, images 4,006, duplicate `image_path` 1,744, missing active studies 6, missing active image rows/objects 33, storage objects 2,275, patients 661. Capture this output for the final report.

- [ ] **Step 2: Dedupe dry-run**

Run: `python scripts/dedupe_feb15_import.py --dry-run --env-file "C:\DS Viewer\.env.local"`
Expected: `verified_studies=238`, `unverified_studies=0`, `study_deletes=238`, `image_deletes=1,761`, `image_copies=0`, `study_copies=0`, `image_repoints=0`, **no backup file written**. If any count differs from these exact numbers, STOP and report before applying.

- [ ] **Step 3: Dedupe apply**

Run: `python scripts/dedupe_feb15_import.py --apply --env-file "C:\DS Viewer\.env.local"`
Expected: backup JSON appears in `scripts/backups/` (git-ignored) containing 1,999 rows; `deleted 1,761 image rows, 238 study rows`; post counts `dental_studies=350`, `dental_images=2,245`.

- [ ] **Step 4: Reconcile dry-run**

Run: `python scripts/reconcile_recent_captures.py --dry-run --env-file "C:\DS Viewer\.env.local"`
Expected: `studies_to_insert=6` (`147/307`, `249/359`, `249/360`, `250/361`, `178/362`, `184/363`), `images_to_insert=33`, `uploads_needed=33`, `skipped_deleted_images=25`, `objects_uploaded=0` (dry-run). If any count differs, STOP and report.

- [ ] **Step 5: Reconcile apply**

Run: `python scripts/reconcile_recent_captures.py --apply --env-file "C:\DS Viewer\.env.local"`
Expected: 6 study upserts, 33 uploads, 33 image inserts, `failed=0`; post counts `dental_studies=356`, `dental_images=2,278`.

- [ ] **Step 6: Final verification report**

Run: `python scripts/reconcile_recent_captures.py --verify-only --env-file "C:\DS Viewer\.env.local"`
Expected output (print verbatim to the user):

| Check | Expected |
|---|---|
| Active `dental_studies` | **356** |
| Active `dental_images` | **2,278** |
| Duplicate `image_path` rows | **0** |
| Active local captures missing row or object | **0** |
| Storage objects (added / deleted) | **2,308** (33 added, **0 deleted**) |
| `patients` rows | **661** (unchanged; read-only count) |

- [ ] **Step 7: Final verification of the whole repo**

Run: `python -m pytest` (workdir `python/`) and `npm test` (workdir `web/`), plus `git status --short` (only intended files staged/committed) and `grep -r SUPABASE_SERVICE_ROLE_KEY web/src` (no matches).
Expected: both suites green, working tree clean, no grep matches.

- [ ] **Step 8: Commit any execution-time fixes (if any) and report**

No push without the user's go-ahead. Report the before/after table from Steps 1 and 6 to the user.
