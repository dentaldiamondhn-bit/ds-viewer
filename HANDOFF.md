# Web Viewer MVP — handoff

Branch `web-viewer-mvp` (worktree `C:\opencode\DS-Viewer\.worktrees\web-viewer-mvp`).

## What was built

- Idempotent additive Supabase migration (`scripts/supabase/001_legacy_columns.sql`): legacy study/image columns, unique reconciliation indexes, clinic-scoped SELECT **and** UPDATE policies.
- Offline importer (`scripts/import-hdata.ts`): reads the read-only HData.db fixture, uploads JPEGs to Storage, preserves annotations made in the app, and upserts study/image metadata including the columns the viewer selects (`study_id`, `image_path`, `public_url`, both date columns).
- Next.js web app (`web/`): Supabase anon-key auth with JWT clinic scoping, paginated metadata sync into Dexie, offline study search and deep links, study grid with retake stacking, odontogram, canvas radiograph editor (filters, calibration, rulers, presets), queued annotation flush, on-demand 250 MiB JPEG LRU, and a persisted dark-first theme toggle on every page.
- CLI-only dental reset (`scripts/supabase/reset-dental.ts`): counts fetched rows/objects, writes a timestamped JSON backup before any destructive step, then deletes only `dental_images`, `dental_studies` and objects in the supplied bucket. Dry run is the default.

## How to run

From the worktree root:

```powershell
node --test scripts/supabase/migrate.test.ts          # migration test
node --test scripts/import-hdata.test.ts              # importer mapping test
node --test scripts/supabase/reset-dental.test.ts     # reset safety test
```

From `web/`:

```powershell
npm test                                              # full deterministic suite
npx tsc --noEmit                                      # typecheck
npm run build                                         # production build
npm run dev                                           # local Next.js dev server
```

Migration: run `scripts/supabase/001_legacy_columns.sql` in the Supabase SQL editor (or `supabase db` tooling). It is guarded and safe to re-run. There is no local database runner in this repo; the `.test.ts` file is a source-order parser, not a live database client.

Importer: there is no CLI wrapper. First stage the read-only DS Viewer tree (copies `Data\HData.db` and the full `Images\` tree into `staging/`, with MD5 verification):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stage-dsviewer.ps1
```

Then call the exported function with Node's TypeScript support, e.g. from the worktree root:

```powershell
node --input-type=module -e "import { importHData } from './scripts/import-hdata.ts'; const r = await importHData({ dbPath: 'staging/HData.db', fixtureRoot: 'staging', supabaseUrl: process.env.SUPABASE_URL, serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY, dryRun: true }); console.log(r);"
```

`clinicId` is no longer required: Storage object keys are `<PatientID>/<StudyID>/<file>`.

### One-time dental reset (backup, then wipe)

Run this manually **before** the real import. It only touches `dental_studies`, `dental_images` and the bucket passed in `bucket`; no other Supabase table or bucket is in scope. Put `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` and (optionally) `BACKUP_DIR` in a gitignored root `.env.local` — Node's `--env-file` loads them into `process.env` for the command, and nothing prints their values. Create the backup directory first:

```powershell
New-Item -ItemType Directory -Force -Path .\backups
```

1. **Dry run first** (read-only: no `DELETE`, no backup file, counts only):

```powershell
node --env-file=.env.local --input-type=module -e "import { resetDental } from './scripts/supabase/reset-dental.ts'; const r = await resetDental({ supabaseUrl: process.env.SUPABASE_URL, serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY, bucket: process.env.SUPABASE_BUCKET, dryRun: true, backupDir: process.env.BACKUP_DIR ?? 'backups' }); console.log(r);"
```

2. **Live reset — explicit manual step, only after checking the dry-run counts**:

```powershell
node --env-file=.env.local --input-type=module -e "import { resetDental } from './scripts/supabase/reset-dental.ts'; const r = await resetDental({ supabaseUrl: process.env.SUPABASE_URL, serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY, bucket: process.env.SUPABASE_BUCKET, dryRun: false, backupDir: process.env.BACKUP_DIR ?? 'backups' }); console.log(r);"
```

The live run writes `backups/dental-backup-<UTC timestamp>.json` (every fetched row and object key) **before** deleting objects, then `dental_images` rows, then `dental_studies` rows. The function prints counts only; the example's final `console.log(r)` also displays the returned backup path. The JSON does not contain image bytes; those stay recoverable from the read-only DS Viewer tree by re-running the importer. No live reset was performed in this workspace: all tests use an injected fake `fetchImpl`.

Set `SUPABASE_SERVICE_ROLE_KEY` in the shell/CLI environment only. **Never** put the service-role key in `web/` or any browser bundle. `.env.example` lists the three browser-side variables (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `CLINIC_ID`).

## Deployment / manual handoff items

1. **Enable RLS** on `dental_studies` and `dental_images` in Supabase. The migration adds policies but does not run `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`; with RLS off the clinic-scoped policies have no effect.
2. **Provision `app_metadata.clinic_id`** (UUID string) for every Supabase Auth user. Both SELECT and UPDATE policies read `auth.jwt() -> 'app_metadata' ->> 'clinic_id'`; users without it see no rows and cannot flush annotations.
3. **Configure the `diamond_xrays` Storage bucket** as public (the importer writes `${supabaseUrl}/storage/v1/object/public/diamond_xrays/<patient>/<study>/<file>` into `public_url`) and allow browser CORS for that bucket. Without public access/CORS the radiograph canvas will show placeholders and cache warming will fail (display degrades gracefully).
4. **Live E2E steps still required** (not executable in this workspace — no credentials, Supabase instance, or UI harness): apply migration; run the importer against a real project; sign in; confirm study grid renders real radiographs and dates; toggle dark/light and reload to confirm persistence; calibrate/measure, add a tooth selection and comment, go offline, reopen the study (cached JPEG must still display), reconnect and confirm `annotations_json` is updated by the anon-key flush; switch clinics and confirm no cross-clinic rows appear.
   No manual or live-Supabase verification was performed here. The passing test suite and clean build cover deterministic logic only.
5. `web/next-env.d.ts` is generated by Next and intentionally left untracked; it will be recreated by `npm run dev`/`npm run build` on a fresh checkout.

## Accepted limitations (not fixed in this MVP)

| Limitation | Consequence |
|---|---|
| Tooth/comment row fields (`tLocationRaw`, `teethUniversal`, `iComments`) persist in Dexie but are not round-tripped to Supabase. `PendingSyncRecord` carries only `annotations`, and the locked flush payload is `annotations_json` only. | A metadata resync (`pullMetadata` clear + `bulkPut`) silently discards local tooth/comment edits. Do not change `PendingSyncRecord` or the flush payload to work around this. |
| The four `template.ini` quick-insert comment templates from locked decision 4 were not built (Task 11 enhancement presets are the nearest analogue). | No one-click legacy comment templates; Phase 2. |
| Windows bridge is scaffold-only; Capacitor Android and installable PWA deferred; DICOM export and pseudo-color/emboss/LSD filters deferred. | No native/mobile packaging, no offline install, no DICOM export, and only the implemented filter chain; all locked Phase 2 decisions. |
| `migrate.test.ts` is a text parser and asserts a subset of created objects (now including both UPDATE policies), not a live migration run. | Schema drift in unasserted columns/indexes or a database-side SQL error would not be caught by the suite; item 1 above is the real check. |
| `rows[0]?.annotations_json ?? {}` converts an explicit SQL NULL into `{}`. | A deliberately NULL annotation document reloads as an empty object rather than null; the column default is `{}`, so impact is negligible. |
| `readFileSync` is called once per image in the importer. | Synchronous disk I/O blocks the event loop; acceptable at fixture scale, slower for very large imports. |
| `createBrowserClient` returns null only when both env vars are absent; the "anon key present, URL absent" case has no dedicated test; the client is cached and never invalidated. | A half-configured environment yields no client; env changes require a page reload. |
| `fetchAllRows` paginates without a deterministic `order(...)`; sync counts include soft-deleted rows; `unavailable` is sticky in `StudyList`; soft-delete tests assert only length. | Concurrent writes during pagination can skip/duplicate rows; the home-page total can overstate visible studies; transient storage failures need a reload; a wrong surviving row would not fail the test. |
| `decodeRouteParam` assumes single-decode route parameters; deep links match `patientNo` (a string), not numeric `legacy_patient_id`. | A changed Next encoding rule or a Diamond Link carrying the numeric patient key finds no studies. |
| `StudyGrid` uses fixed inline grid tracks; soft-deleted row drop and responsive ordering have no regression test. | Codes 18/20 can look cramped on small viewports; those ordering/visibility behaviors are untested. |
| `Odontogram`'s `notation` prop seeds local state only; FDI path of `displayTeeth(raw, 'fdi')` is untested. | Changing the prop after mount leaves labels stale (the study page drives notation internally); an FDI display regression could slip past tests. |
| Filter tests cover four mandated cases only; brightness/contrast/unsharp/non-mutation/rotation mapping, non-positive or fractional gamma, unchecked `clipLimit`, unfloored width/height and size mismatch are untested. | Invalid inputs can produce degenerate LUTs or misbehave on malformed canvas sizes; UI sliders constrain the normal range. |
| `queueAnnotationSave` test asserts count only; preset names are not deduplicated and are used as React keys; `XrayCanvas` remains a ~617-line component. | Row write/record shape regressions are untested; duplicate preset names can produce duplicate keys/ambiguous presets; large single-file component is a maintainability cost. |
| `getImageBlob` cannot pass extra protected ids to `touchImage`; `pruneImageCache` tests do not distinguish LRU vs original survivor order; `enforceCacheLimit` reads all rows without a transaction. | Under concurrent opens another in-flight image can be evicted; an ordering bug could go unnoticed; concurrent puts can over/under-evict. |
| `getClinicId` negative cases (non-string/absent/fallback claim) and login `submitting` after success are untested. | Malformed JWT claims fall back to "no clinic"; the login button can remain disabled after success until navigation. |
| `npm audit` reports 2 advisories in Next 15's bundled PostCSS; fix requires Next 16. | Known advisories remain until an out-of-scope framework upgrade. |
| Theme CSS is inlined in `layout.tsx` with a hard-coded glass shadow; Tailwind content globs omit `src/lib`. | Theme/shadow edits touch layout source; utility classes written in `src/lib` would not be generated (none are used there today). |
