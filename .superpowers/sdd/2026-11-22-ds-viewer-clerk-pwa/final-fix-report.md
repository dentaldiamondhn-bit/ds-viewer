# Final fix report — DS Viewer Clerk + PWA rollout

Fix base: `1a6ca79` (`docs: add DS Viewer subdomain deployment and data rollout checklist`)
Branch worktree: `C:/opencode/DS-Viewer/.worktrees/web-viewer-mvp`
Commit subject: `fix: harden reset safety, token sync and verification docs`

All six controller findings, three controller rulings and the required docs minors
were fixed in one commit. The read-only source tree `C:\opencode\DS Viewer` was
never modified, deleted or executed. No live Supabase, Clerk, Vercel, DNS, GitHub
or reset/import operation was performed; every test uses injected fakes/source
text only. No secrets were printed or committed.

## Findings, code changes and test changes

### CRITICAL 1 — reset could not enumerate nested Storage keys

- **Cause:** `listObjects()` made one `POST /object/list/<bucket>` with `prefix: ''`
  and treated every returned `name` as a file. Supabase Storage lists are shallow;
  `<PatientID>/<StudyID>/<file>` keys come back as `id: null` folders first.
- **Code (`scripts/supabase/reset-dental.ts`):** replaced the flat pass with
  `listPrefix()` (paged per prefix) plus a recursive `walkPrefix()`. Folder
  entries (`id === null`) are converted into child prefixes and listed; only
  entries with a string `id` become full object keys. A `visited` prefix set, a
  64-level depth cap and a 10,000-page-per-prefix cap stop cycles/runaway lists.
  Backup and DELETE counts are files only; `objectKeyPath()` still encodes each
  key segment for the DELETE URL.
- **Test (`scripts/supabase/reset-dental.test.ts`):** fake Storage now returns
  folder entries (`id: null`) for `''`, `'78/'` and `'79/'` and file entries only
  at `'78/56/'` and `'79/57/'`. Dry-run asserts the five exact prefixes visited;
  live run asserts the backup contains `78/56/one.jpg` and `79/57/two.jpg`, the
  only object DELETEs target those full keys, and no folder key is ever DELETEd.
  Added a self-repeating folder fixture asserting the depth cap throws and each
  prefix is listed at most once.

### CRITICAL 2 — live reset could wipe without a metadata backup

- **Code (`scripts/supabase/reset-dental.ts`):** immediately after computing
  `dryRun`, before any fetch or DELETE, a live run now throws
  `A live reset requires backupDir; refusing to delete without a metadata backup.`
  when `options.backupDir` is missing/empty. The existing backup-before-first-
  DELETE assertion in the live test is unchanged.
- **Test:** new `live reset without backupDir fails before any request or DELETE`
  asserts rejection and `assert.deepEqual(requests, [])` — no network mutation.

### CRITICAL 3 — failed/absent Clerk token could silently erase the offline mirror

- **Code (`web/src/app/page.tsx`):** imports and awaits
  `getDentalSupabaseAccessToken()` after creating the client and before
  `pullMetadata`; a null token sets the truthful `offline` status
  (`Clerk token unavailable — sign in again to sync`) and skips the pull entirely,
  so no Dexie writes occur. The signed-out `Sign in to sync metadata` branch is
  preserved.
- **Code (`web/src/lib/ds-viewer/sync.ts`):** `pullMetadata()` now checks the two
  `count()` values before swapping. If the server returned zero rows in both
  tables while the local mirror is non-empty, it throws
  `Server returned no dental metadata; keeping the non-empty offline mirror`
  before the Dexie transaction, refusing the destructive swap.
- **Tests:** `pages.test.ts` asserts the token check appears before the pull and
  sets `offline` on null. `sync.test.ts` adds an injected Supabase/Dexie fake
  proving zero Dexie writes on an all-empty server result, plus a normal swap
  regression so the guard does not block real syncs.

### IMPORTANT 4 — annotation flush not ordered with metadata sync

- **Code (`web/src/lib/ds-viewer/sync.ts`):** before the Dexie write,
  `pullMetadata()` reads `db.pendingSync.toArray()`, keeps the newest record per
  `imageId` by `updatedAt`, and overlays each snapshot's `annotations` onto the
  mapped pulled image row. The queue itself is never cleared or rewritten, so
  the later `flushPendingSync()` still pushes the same snapshot to
  `annotations_json`.
- **Test (`web/src/lib/ds-viewer/sync.test.ts`):** a queued edited annotation is
  present on the pulled row after `pullMetadata`, remains in `pendingSync`, and
  is then flushed by `flushPendingSync` with the edited payload (queue emptied).

### IMPORTANT 5 — RLS policy tests could mask a missing clause

- **Test (`scripts/supabase/migrate.test.ts`):** extracted `policyBlock()` and
  `assertPolicyClauses()`. Each policy block is bounded at its own `END IF;`, or
  at the next `CREATE POLICY` / `END $$`, instead of the shared `END $$`. The
  main 002 test now calls the helper for all four policies. A new regression
  test supplies a first policy missing `TO authenticated` and `WITH CHECK`
  followed by a complete policy, and proves the bounded assertion rejects it.

### IMPORTANT 6 — bucket contract drift

- **Code:** new `web/src/lib/ds-viewer/storageBucket.ts` exports the single
  `STORAGE_BUCKET = 'diamond_xrays'` literal. `web/src/lib/ds-viewer/supabase.ts`
  re-exports it, `scripts/import-hdata.ts` imports it for both the upload URL
  and public URL, and `scripts/supabase/reset-dental.ts` validates
  `options.bucket === STORAGE_BUCKET` before any request, with a clear
  `SUPABASE_BUCKET must be exactly diamond_xrays` error. No second literal was
  introduced.
- **Tests:** reset test asserts wrong bucket rejects with zero requests and that
  the reset source contains no hardcoded bucket literal; importer test asserts
  the shared constant file holds the only literal and all three consumers import
  `STORAGE_BUCKET`.

### Required docs minors

- `docs/superpowers/deploy/2026-11-22-ds-viewer-deployment.md`: fixed-target
  contract and §2 env note now state that viewer/importer hardcode
  `diamond_xrays` via the shared constant and `SUPABASE_BUCKET` must be exactly
  that value or reset/count checks diverge. §4.3 now says the blocking RLS check
  runs at §5 step 7 after import populates rows (0 rows before import is not a
  valid failure signal), and stopping rule is before step 8/final verification
  and production use on 0 rows or 401. Step 7 and the readiness gate reference
  §4.3. `BACKUP_DIR` is now documented as required for live reset.
- `HANDOFF.md`: same explicit bucket contract, required `BACKUP_DIR`, nested
  recursive backup description, step 7 timing, stale token limitation updated,
  and verification counts refreshed.

## Controller rulings applied

1. Live reset requires `backupDir` and fails before any DELETE — implemented and
   tested (zero requests).
2. Home sync verifies a fresh token before `pullMetadata` and refuses an empty
   server result replacing a non-empty mirror — implemented and tested.
3. `SUPABASE_BUCKET` other than `diamond_xrays` is rejected; docs state the
   hardcode explicitly — implemented and tested.
4. Pending annotation snapshots survive metadata pulls via merge-back, remain
   queued and are still flushed — implemented and tested.

## TDD evidence (RED before implementation)

Focused suites were run after adding/adjusting tests and before implementing:

- `node --test scripts/supabase/reset-dental.test.ts` → `tests 6 / pass 1 / fail 5`
  (flat listing, cycle, missing backupDir and wrong bucket all failed).
- `node --test scripts/supabase/migrate.test.ts` → `tests 3 / pass 2 / fail 1`
  (`assertPolicyClauses is not defined`).
- `node --test scripts/import-hdata.test.ts` → `tests 6 / pass 5 / fail 1`
  (`ENOENT ... storageBucket.ts`).
- `node --test src/lib/ds-viewer/sync.test.ts src/lib/ds-viewer/pages.test.ts`
  → `tests 11 / pass 7 / fail 4` (missing token guard and pullMetadata guards).

After implementation each focused suite was rerun and passed (reset 6/6,
migrate 3/3, importer 6/6, web focused 15/15).

## Final verification commands and output

### From `web/`: `npm test`

```
> ds-viewer-web@0.1.0 test
> node --test ../scripts/supabase/migrate.test.ts ../scripts/import-hdata.test.ts src/lib/ds-viewer/tlocation.test.ts src/lib/ds-viewer/notation.test.ts src/lib/ds-viewer/layouts.test.ts src/lib/ds-viewer/hdata.test.ts src/lib/ds-viewer/annotations.test.ts src/lib/ds-viewer/imageCache.test.ts src/lib/ds-viewer/supabase.test.ts src/lib/ds-viewer/sync.test.ts src/lib/ds-viewer/deeplinks.test.ts src/components/fmx/StudyGrid.test.ts src/components/teeth/Odontogram.test.ts src/components/editor/filters.test.ts src/components/editor/calibration.test.ts src/lib/ds-viewer/syncAnnotations.test.ts src/lib/ds-viewer/flushSync.test.ts src/lib/ds-viewer/pages.test.ts src/lib/ds-viewer/pwa.test.ts

✔ buildImageUpsert preserves existing annotations_json (3.4992ms)
✔ buildImageUpsert decodes deciduous raw without inventing teeth (0.3661ms)
✔ soft-deleted legacy images are upserted with is_deleted=true (0.2995ms)
✔ mapped image row carries study_id, unprefixed storage path and public URL for the viewer (0.4965ms)
✔ mapped study row writes both date columns without clinic scope (1.3005ms)
✔ importer, viewer and reset all use the one shared diamond_xrays constant (1.0941ms)
✔ 001 keeps additive legacy columns and indexes without clinic-scoped policies (9.6095ms)
✔ 002 drops clinic policies and creates single-tenant Clerk RLS policies (12.0117ms)
✔ policy assertions are bounded so a later policy cannot supply missing clauses (3.0142ms)
✔ buildCalibration stores mm per pixel (2.5571ms)
✔ measurement is null until calibration exists (0.3714ms)
✔ invert maps 0->255 and 255->0 (2.7015ms)
✔ gamma 1 is identity and gamma 2 darkens midtones (0.656ms)
✔ CLAHE with a flat image leaves it unchanged (1.0784ms)
✔ rotate90 swaps dimensions (0.4233ms)
✔ CLAHE low pixel at a two-tile boundary is not brightened by the neighbouring tile LUT (0.5229ms)
✔ a DB row whose JPEG is missing still gets a placeholder slot (1.8072ms)
✔ exact layouts keep their slot count and stack retakes (35.7131ms)
✔ deciduous 21-character string produces no teeth and no guessed labels (2.3431ms)
✔ permanent string displays Universal and FDI labels for the same tooth (0.7314ms)
✔ normaliseAnnotations tolerates null, legacy junk and unknown keys (2.8281ms)
✔ deep links encode path segments (1.6967ms)
✔ deep links round-trip reserved characters (0.6715ms)
✔ flushPendingSync updates only annotations_json and clears the queue on success (5.6562ms)
✔ flushPendingSync reports zero counts when the Dexie read rejects (1.4282ms)
✔ all six exact layout codes and the fallback code are present in the fixture DB (12.4266ms)
✔ soft-deleted images are filtered unless explicitly requested (6.4345ms)
✔ DB rows without a JPEG are reported, not silently dropped (6.0283ms)
✔ the deciduous fixture keeps its raw 21-character string (3.4208ms)
✔ legacy relative paths preserve the original folder layout (0.2869ms)
✔ the raw-pair JPEG resolves from the fixture root (1.6932ms)
✔ pruneImageCache evicts oldest first until under budget (7.3786ms)
✔ pruneImageCache never evicts the protected (currently open) image (0.8165ms)
✔ on-demand caching fetches bytes only for a decoded network image (0.4049ms)
✔ exact layouts resolve to the verified geometry (2.0568ms)
✔ code 7 and unknown codes use the geometry-free responsive fallback (0.3726ms)
✔ FMX slot metadata carries the anatomical and bitewing groups (1.7629ms)
✔ fallback sort is deterministic by IArrayPos then date then id (1.0014ms)
✔ retakes sharing IArrayPos stack into one slot (0.5347ms)
✔ responsive fallback gives every image its own ordered slot (0.2722ms)
✔ Universal -> FDI quadrant boundaries (1.2799ms)
✔ FDI -> Universal quadrant boundaries (0.2898ms)
✔ all 32 teeth round-trip (0.1866ms)
✔ formatTooth honours the display toggle without changing storage (0.1994ms)
✔ invalid codes are rejected (0.9325ms)
✔ home page uses Clerk auth with the dental client and clinic-free sync (2.3164ms)
✔ home page verifies a fresh Clerk token before touching the offline mirror (0.7499ms)
✔ StudyList has no clinicId identifier (12.0591ms)
✔ study detail page flushes via the Clerk-backed dental client (0.9718ms)
✔ manifest describes an installable DS Viewer app with an SVG icon (10.4422ms)
✔ service worker caches only the shell and handles updates (2.263ms)
✔ registrar registers the production worker and offers an update reload (1.2798ms)
✔ token getter round-trips and null clears it (1.1023ms)
✔ a rejecting getter resolves to null without throwing (0.2181ms)
✔ createDentalClient returns null when Supabase env vars are absent (0.2804ms)
✔ supabase.ts keeps the getter on globalThis with a refreshable accessToken (0.6139ms)
✔ filterVisibleStudies hides soft-deleted studies (2.168ms)
✔ filterVisibleImages hides soft-deleted images (0.3753ms)
✔ pageRange builds inclusive PostgREST ranges for successive pages (1.2691ms)
✔ sync source has no clinic scoping (0.9465ms)
✔ pullMetadata refuses an empty server result instead of clearing a non-empty mirror (1.8088ms)
✔ pullMetadata still swaps rows when the server returns metadata (1.2878ms)
✔ pullMetadata keeps a queued annotation visible and still flushable (0.9664ms)
✔ queueAnnotationSave writes through Dexie and marks pending sync (1.5584ms)
✔ permanent slot table follows the verified screen-quadrant order (0.8603ms)
✔ decodes real fixture bitstrings to Universal teeth (4.7549ms)
✔ deciduous string is stored verbatim with no guessed teeth (0.5544ms)
✔ empty selection is a valid permanent no-op (0.6039ms)
✔ encode preserves the leading flag and round-trips every permanent value in the fixture DB (10.6982ms)
✔ invalid inputs are rejected (1.391ms)
✔ isSupportedTLocation accepts only the two known widths plus empty (0.361ms)
ℹ tests 71
ℹ suites 0
ℹ pass 71
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2220.7051
```

### From `web/`: `npx tsc --noEmit`

```
(no output)
```

### From `web/`: `npm run build`

```
> ds-viewer-web@0.1.0 build
> next build

   ▲ Next.js 15.5.29
   - Environments: .env.local

   Creating an optimized production build ...
 ✓ Compiled successfully in 4.9s
   Linting and checking validity of types ...
   Collecting page data ...
   Generating static pages (0/5) ...
   Generating static pages (1/5)
   Generating static pages (2/5)
   Generating static pages (3/5)
 ✓ Generating static pages (5/5)
   Finalizing page optimization ...
   Collecting build traces ...

Route (app)                                 Size  First Load JS
┌ ○ /                                    4.44 kB         249 kB
├ ○ /_not-found                            993 B         104 kB
├ ƒ /patients/[patientNo]                3.25 kB         141 kB
├ ○ /sign-in                             2.26 kB         147 kB
└ ƒ /studies/[studyId]                   12.3 kB         215 kB
+ First Load JS shared by all             103 kB
  ├ chunks/255-73938ce8a8eac1ad.js       46.6 kB
  ├ chunks/4bd1b696-c023c6e3521b1417.js  54.2 kB
  └ other shared chunks (total)          2.04 kB

ƒ Middleware                               95 kB

○  (Static)   prerendered as static content
ƒ  (Dynamic)  server-rendered on demand
```

### From repo root: `node --test scripts/supabase/migrate.test.ts scripts/import-hdata.test.ts scripts/supabase/reset-dental.test.ts`

```
✔ buildImageUpsert preserves existing annotations_json (4.7171ms)
✔ buildImageUpsert decodes deciduous raw without inventing teeth (0.5149ms)
✔ soft-deleted legacy images are upserted with is_deleted=true (0.4364ms)
✔ mapped image row carries study_id, unprefixed storage path and public URL for the viewer (0.5261ms)
✔ mapped study row writes both date columns without clinic scope (1.362ms)
✔ importer, viewer and reset all use the one shared diamond_xrays constant (1.072ms)
✔ 001 keeps additive legacy columns and indexes without clinic-scoped policies (26.1395ms)
✔ 002 drops clinic policies and creates single-tenant Clerk RLS policies (1.5793ms)
✔ policy assertions are bounded so a later policy cannot supply missing clauses (7.0469ms)
✔ backup filename uses UTC date and time components (2.6112ms)
✔ dry run counts nested objects without DELETE requests, backup files or credentials in output (64.7595ms)
✔ live reset backs up nested object keys first, then deletes only files in order (15.6132ms)
✔ a self-repeating folder listing is depth-capped and cannot recurse forever (17.3065ms)
✔ live reset without backupDir fails before any request or DELETE (0.3643ms)
✔ reset refuses any bucket other than the shared diamond_xrays constant (0.928ms)
ℹ tests 15
ℹ suites 0
ℹ pass 15
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 422.6769
```

## Remaining concerns

- Live Supabase, Clerk, Vercel, DNS, GitHub and browser E2E checks remain manual
  and outstanding by design; no credentials or live data operations were used.
- `web/next-env.d.ts` remains intentionally untracked (generated by Next); it is
  not part of the commit.
