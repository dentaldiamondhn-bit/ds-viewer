# DS Viewer Clerk + PWA Device Rollout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Web Viewer MVP a Clerk-authenticated, installable PWA fed from the real DS Viewer data tree, deployable as `xray.dentaldiamondhn.com`.

**Architecture:** Replace Supabase Auth with a dental-only Supabase client that carries a Clerk session token, drop the unused clinic tenancy, wipe and re-import the disposable Supabase dental data from a staged copy of the read-only source tree, then add a hand-rolled PWA shell. The Supabase service-role key never enters the web bundle.

**Tech Stack:** Next 15.5.29, React 19.2.9, TypeScript 5.9.3, `@supabase/supabase-js` 2.119.2, Dexie 4.4.7, `@clerk/nextjs` 7.5.20, Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-11-22-ds-viewer-clerk-pwa-design.md`

## Global Constraints

- Source tree `C:\opencode\DS Viewer` is **read-only**: never modify, delete, or execute its files. Copy from it only.
- Never print or commit secrets. Service-role key is CLI-only; browser gets only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_BUCKET`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`. `CLERK_SECRET_KEY` is server/edge-only and must never use a `NEXT_PUBLIC_` prefix.
- Tests use **Node built-ins only**, `.ts` not `.tsx`, no third-party test packages. `npm test` runs from `web/`.
- UI stays dark-first glassmorphic clinical with full light-mode parity and high radiograph contrast.
- **No changes to the Diamond Link main app.** Single-tenant "any signed-in Clerk user may view dental data" is documented only; no per-user gating is built.
- Repo name `ds-viewer`; subdomain `xray.dentaldiamondhn.com`.
- Work from `C:\opencode\DS-Viewer\.worktrees\web-viewer-mvp`; dev server from `web/`.

## Review Focus

- **Re-running migration 001 after 002 must not resurrect clinic policies** — Task 1 test asserts 001 contains no `CREATE POLICY clinic_scoped_*` and 002 contains `DROP POLICY IF EXISTS` for all four old names.
- **Clerk token must reach the dental client across Next.js module copies** — Task 3 test asserts the getter lives on `globalThis`, not a module variable, and Task 5 mounts the bridge in the root layout.
- **Reset must never touch non-dental tables or buckets** — Task 7 test with a fake `fetch` asserts the only DELETE targets are `dental_images`, `dental_studies`, and `diamond_xrays` objects.
- **Imported Storage keys must not contain a clinic segment** — Task 6 test asserts `buildImageObjectPath(image) === '78/56/78-56-1234.jpg'` and the derived public URL has no extra prefix.
- **Service worker must not intercept Supabase traffic or serve a stale shell** — Task 8 test asserts `sw.js` contains no `supabase` string and uses a versioned cache that is deleted on activate.

---

### Task 1: Single-tenant Clerk RLS migration

**Files:**
- Modify: `scripts/supabase/001_legacy_columns.sql` (delete the four `clinic_scoped_*` policy blocks only; keep all `ADD COLUMN` and index statements)
- Create: `scripts/supabase/002_single_tenant_clerk.sql`
- Modify: `scripts/supabase/migrate.test.ts`

**Interfaces:**
- Consumes: existing `dental_studies` / `dental_images` schema from 001.
- Produces: `002_single_tenant_clerk.sql` defining policies `clerk_authenticated_studies_select`, `clerk_authenticated_images_select`, `clerk_authenticated_studies_update`, `clerk_authenticated_images_update`, and dropping `clinic_scoped_studies_select`, `clinic_scoped_images_select`, `clinic_scoped_studies_update`, `clinic_scoped_images_update`.

- [ ] **Step 1: Write the failing tests in `scripts/supabase/migrate.test.ts`**

Extend `applyMigrationSql` to also match `DROP POLICY IF EXISTS (\w+) ON (\w+)`. Add two tests:
1. `assert.doesNotMatch(readFileSync('./001_legacy_columns.sql'), /CREATE POLICY\s+clinic_scoped_/)` and still assert the legacy columns/indexes are present.
2. For 002, assert `names` includes all four `clerk_authenticated_*` policies; for each `(_select|_update)` and `(studies|images)` pair assert the SQL block has `ON ${table} FOR ${SELECT|UPDATE}`, `TO authenticated`, `USING (auth.role() = 'authenticated')`, and for UPDATE also `WITH CHECK (auth.role() = 'authenticated')`. Assert each `policyname = 'clerk_authenticated_...'` guard exists, and that all four old names appear after `DROP POLICY IF EXISTS`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test scripts/supabase/migrate.test.ts`
Expected: FAIL on the missing 002 file and the 001 policy assertion.

- [ ] **Step 3: Edit 001 and create 002**

Delete only the `DO $$ ... END $$;` policy block from 001 (lines 36–88), keeping the header comment accurate. In 002, use one `DO $$ ... END $$;` block with `IF NOT EXISTS (SELECT 1 FROM pg_policies ...)` guards around each `CREATE POLICY`, precede it with four `DROP POLICY IF EXISTS` statements, and include `ALTER TABLE dental_studies ENABLE ROW LEVEL SECURITY;` and the same for `dental_images`. Keep `clinic_id` nullable and never reference it in a policy.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test scripts/supabase/migrate.test.ts`
Expected: PASS (2/2).

- [ ] **Step 5: Commit**

```bash
git add scripts/supabase/001_legacy_columns.sql scripts/supabase/002_single_tenant_clerk.sql scripts/supabase/migrate.test.ts
git commit -m "feat: replace clinic RLS with single-tenant Clerk policies"
```

### Task 2: Clerk app shell and sign-in route

**Files:**
- Modify: `web/package.json`, `web/package-lock.json`, `web/.env.local.example` (create if absent)
- Modify: `web/src/app/layout.tsx`
- Create: `web/src/middleware.ts`, `web/src/app/sign-in/page.tsx`

**Interfaces:**
- Consumes: existing theme tokens and `ThemeToggle` in `web/src/app/layout.tsx`.
- Produces: env names `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (browser) and `CLERK_SECRET_KEY` (server/edge only); `/sign-in` route; middleware that protects everything except `/sign-in(.*)`, `/manifest.json`, `/icon.svg`, `/sw.js`, `/api/health(.*)`.

- [ ] **Step 1: Confirm Clerk keys are present locally without printing them**

Run from `web/`:

```powershell
$v = @{}; foreach ($line in (Get-Content -LiteralPath '.env.local')) { if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') { $v[$matches[1]] = $matches[2].Trim() } }; foreach ($n in @('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY','CLERK_SECRET_KEY')) { "$n=$([bool]$v[$n])" }
```

Expected: both lines end in `True`. If either is `False`, ask the user to add it to `web/.env.local` and do not print key values.

- [ ] **Step 2: Add the dependency**

Run: `cd web && npm install @clerk/nextjs@7.5.20`
Expected: installs exactly 7.5.20. If npm reports a React 19 peer conflict, stop and report it rather than downgrading React.

- [ ] **Step 3: Add env template entries**

In `web/.env.local.example`, add `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=` and `CLERK_SECRET_KEY=` with empty values and comments that the secret key is server-only and `SUPABASE_SERVICE_ROLE_KEY` must never be added here. The file is gitignored, so use `git add -f` when committing it.

- [ ] **Step 4: Wrap the app in ClerkProvider**

In `web/src/app/layout.tsx`, import `ClerkProvider`, wrap the existing `<html>` with `<ClerkProvider publishableKey={process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY} signInUrl="/sign-in" signInFallbackRedirectUrl="/" afterSignOutUrl="/sign-in">`. (`afterSignInUrl` is not a valid prop in Clerk 7.5.20.) Keep all existing `<head>` styles and `ThemeToggle` unchanged.

- [ ] **Step 5: Add middleware**

Create `web/src/middleware.ts` using `clerkMiddleware` and `createRouteMatcher` from `@clerk/nextjs/server` (Next 15 with `src/app` does not discover a root-only middleware file). Do not add an env-alias shim: Clerk reads `CLERK_SECRET_KEY` directly. `isPublicRoute` matches the five patterns in Interfaces. For any other route with no `userId` from `await auth()`, redirect to `/sign-in` with `redirect_url` set to the original path and search. Export the standard `config.matcher` excluding `_next`, static files and image optimization.

- [ ] **Step 6: Add the sign-in page**

Create `web/src/app/sign-in/page.tsx` ('use client') rendering `<SignIn routing="path" path="/sign-in" />` from `@clerk/nextjs` inside a centered `ds-glass` panel using the existing `bg-clinical-canvas`, `text-clinical-ink` and `ds-floating-label` classes. Delete `web/src/app/login/page.tsx`.

- [ ] **Step 7: Verify build**

Run from `web/`: `npx tsc --noEmit` then `npm run build`.
Expected: clean typecheck; build output lists `/sign-in` as a route.

- [ ] **Step 8: Commit**

```bash
git add web/package.json web/package-lock.json web/.env.local.example web/src/app/layout.tsx web/src/middleware.ts web/src/app/sign-in/page.tsx
git add -u web/src/app/login/page.tsx
git commit -m "feat: add ClerkProvider, middleware and sign-in route"
```

### Task 3: Clerk-token Supabase client and bridge

**Files:**
- Modify: `web/src/lib/ds-viewer/supabase.ts`, `web/src/lib/ds-viewer/supabase.test.ts`
- Create: `web/src/components/ClerkSupabaseBridge.tsx`

**Interfaces:**
- Consumes: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` from the browser env.
- Produces: `registerDentalSupabaseTokenGetter(getter: (() => Promise<string | null>) | null): void`, `getDentalSupabaseAccessToken(): Promise<string | null>`, `createDentalClient(): SupabaseClient | null`.
- Removes: `createBrowserClient`, `getClinicId`, `signInWithPassword`.

- [ ] **Step 1: Write the failing tests in `web/src/lib/ds-viewer/supabase.test.ts`**

Replace the existing tests with:
1. `registerDentalSupabaseTokenGetter` then `getDentalSupabaseAccessToken()` returns the registered token; passing `null` returns `null`.
2. A getter that rejects makes `getDentalSupabaseAccessToken()` resolve to `null` (no throw).
3. `createDentalClient()` returns `null` when either Supabase env var is absent (restore env in `finally`, as the current test does).
4. Assert the source of `supabase.ts` contains `globalThis` and `accessToken: async` so the getter cannot regress to a module-scoped variable or a static header.

- [ ] **Step 2: Run the test to verify it fails**

Run from `web/`: `node --test src/lib/ds-viewer/supabase.test.ts`
Expected: FAIL on missing exports.

- [ ] **Step 3: Rewrite `supabase.ts`**

Keep `STORAGE_BUCKET = 'diamond_xrays'`. Store the getter on a typed `globalThis` key `__dsViewerDentalTokenGetter`. `createDentalClient()` returns null if URL or anon key is missing; otherwise caches one `createClient(url, anonKey, { auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: false, storageKey: 'ds-viewer-dental' }, accessToken: async () => getDentalSupabaseAccessToken() })` on a second `globalThis` key. Mirror Diamond Link's dedicated-client pattern; do not attach a token to any other client.

- [ ] **Step 4: Add the bridge component**

Create `web/src/components/ClerkSupabaseBridge.tsx` ('use client') using `useAuth()` from `@clerk/nextjs`: register `() => getToken()` when `isSignedIn`, register `null` on sign-out or unmount, and in the effect dependency array include `getToken` and `isSignedIn`. Return `null`. Import the register function from `../lib/ds-viewer/supabase.ts`.

- [ ] **Step 5: Run the focused test to verify it passes**

Run from `web/`: `node --test src/lib/ds-viewer/supabase.test.ts`
Expected: PASS (4/4).

- [ ] **Step 6: Commit**

```bash
git add web/src/lib/ds-viewer/supabase.ts web/src/lib/ds-viewer/supabase.test.ts web/src/components/ClerkSupabaseBridge.tsx
git commit -m "feat: authenticate dental Supabase client with Clerk tokens"
```

### Task 4: Remove clinic scoping from metadata sync

**Files:**
- Modify: `web/src/lib/ds-viewer/sync.ts`, `web/src/lib/ds-viewer/sync.test.ts`

**Interfaces:**
- Consumes: `SupabaseClient` from Task 3, `ViewerDatabase` from `db.ts`, `ClinicStudy` / `ClinicImage` from `types.ts`.
- Produces: `pullMetadata(client: SupabaseClient, db: ViewerDatabase): Promise<{ studies: number; images: number }>`; `fetchAllRows<T>(client, table, columns)` with no clinic parameter; exports `pageRange`, `filterVisibleStudies`, `filterVisibleImages` unchanged.
- Removes: `filterStudiesForClinic`.

- [ ] **Step 1: Write the failing test in `web/src/lib/ds-viewer/sync.test.ts`**

Remove the `filterStudiesForClinic` import and test. Add `readFileSync(new URL('./sync.ts', import.meta.url), 'utf8')` and assert it does not match `/\.eq\(\s*['"]clinic_id['"]/`, does not contain `filterStudiesForClinic`, and does not contain `clinicId: string` in a `pullMetadata` signature. Keep the existing `filterVisible*` and `pageRange` tests unchanged.

- [ ] **Step 2: Run the test to verify it fails**

Run from `web/`: `node --test src/lib/ds-viewer/sync.test.ts`
Expected: FAIL on the source assertions.

- [ ] **Step 3: Update `sync.ts`**

Remove `clinicId` from `fetchAllRows` and drop its `.eq('clinic_id', clinicId)` call. Change `pullMetadata(client, db)` to call `fetchAllRows` without a clinic argument. Delete `filterStudiesForClinic`. Keep `clinic_id` in `STUDY_COLUMNS`, `IMAGE_COLUMNS`, `StudyRow`, `ImageRow` and mapped types as an inert nullable field; keep the atomic `db.studies.clear()` / `db.images.clear()` / `bulkPut` transaction.

- [ ] **Step 4: Run the test to verify it passes**

Run from `web/`: `node --test src/lib/ds-viewer/sync.test.ts`
Expected: PASS (3/3).

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/ds-viewer/sync.ts web/src/lib/ds-viewer/sync.test.ts
git commit -m "feat: sync all studies without clinic filter"
```

### Task 5: Wire pages and components to Clerk

**Files:**
- Modify: `web/src/app/layout.tsx`, `web/src/app/page.tsx`, `web/src/components/studies/StudyList.tsx`, `web/src/app/studies/[studyId]/page.tsx`

**Interfaces:**
- Consumes: `createDentalClient()`, `getDentalSupabaseAccessToken()` from Task 3, `pullMetadata(client, db)` from Task 4.
- Produces: home page sync flow with no `clinicId` state; `StudyList` accepts only `{ refreshKey?: number }`.

- [ ] **Step 1: Write a focused source-level test**

Add `web/src/lib/ds-viewer/pages.test.ts` asserting: `web/src/app/page.tsx` source contains `useAuth`, `createDentalClient`, `pullMetadata(client, openViewerDb())`, and does not contain `getClinicId` or `filterStudiesForClinic`; `StudyList.tsx` source has no `clinicId` identifier; `web/src/app/studies/[studyId]/page.tsx` source contains `createDentalClient` and `getDentalSupabaseAccessToken` and contains neither `createBrowserClient` nor `auth.getSession`. Add this file to the `test` script in `web/package.json`.

- [ ] **Step 2: Run it to verify it fails**

Run from `web/`: `node --test src/lib/ds-viewer/pages.test.ts`
Expected: FAIL on missing file content.

- [ ] **Step 3: Update the home page**

Use `const { isLoaded, isSignedIn } = useAuth()`. In the effect, if `!isLoaded` return; if `!isSignedIn` set offline 'Sign in to sync metadata'; otherwise `const client = createDentalClient()`, then call `pullMetadata(client, openViewerDb())`. Remove all `clinicId` state and the `StudyList` clinic prop. Replace the `<Link href="/login">Sign in</Link>` header control with `<SignedIn><UserButton /></SignedIn>` and `<SignedOut><Link href="/sign-in">Sign in</Link></SignedOut>`. Add `<ClerkSupabaseBridge />` to the root layout inside `ClerkProvider`, before `{children}`.

- [ ] **Step 4: Update StudyList and the study detail page**

For `StudyList.tsx`: remove the `clinicId` prop and its comment, remove the `filterStudiesForClinic` import, use `filterVisibleStudies(studies)` directly, and remove `clinicId` from both effect dependency arrays.

For `web/src/app/studies/[studyId]/page.tsx`: replace the `createBrowserClient` import with `createDentalClient` and `getDentalSupabaseAccessToken`. In the flush effect, get the dental client and return if it is null, then `await getDentalSupabaseAccessToken()` and return when there is no token; only then call `flushPendingSync(client, db)`. Remove the `client.auth.getSession()` block and its implicit-`any` callback entirely. Keep the existing `flushInFlight` guard and best-effort error handling.

- [ ] **Step 5: Run the focused test, full suite, typecheck and build**

Run from `web/`: `node --test src/lib/ds-viewer/pages.test.ts`, `npm test`, `npx tsc --noEmit`, `npm run build`.
Expected: all pass; routes include `/`, `/sign-in`, `/patients/[patientNo]`, `/studies/[studyId]`, `/404`.

- [ ] **Step 6: Commit**

```bash
git add web/package.json web/src/app/layout.tsx web/src/app/page.tsx web/src/components/studies/StudyList.tsx 'web/src/app/studies/[studyId]/page.tsx' web/src/lib/ds-viewer/pages.test.ts
git commit -m "feat: wire viewer pages to Clerk auth and dental client"
```

### Task 6: Importer without clinic prefix, using the full source tree

**Files:**
- Modify: `scripts/import-hdata.ts`, `scripts/import-hdata.test.ts`, `HANDOFF.md`
- Create: `scripts/stage-dsviewer.ps1`
- Modify: `.gitignore`

**Interfaces:**
- Consumes: `listImages`, `listStudies`, `openHData` from `web/src/lib/ds-viewer/hdata.ts`; `decodeTLocation`.
- Produces: `ImportOptions { dbPath, fixtureRoot, supabaseUrl, serviceRoleKey, dryRun? }`; `buildImageObjectPath(image: ResolvedImage): string`; `buildImageUpsert(image, existingAnnotations, display: { studyId: string | null; supabaseUrl: string })`; `buildStudyUpsert(study, extras)`.
- Removes: `clinicId` from `ImportOptions`, `ImageDisplayContext`, `buildStudyUpsert` and `buildImageObjectPath`.

- [ ] **Step 1: Write the failing tests in `scripts/import-hdata.test.ts`**

Update existing calls to the new signatures and assert: `buildImageObjectPath(image) === '78/56/78-56-1234.jpg'`; the derived `public_url === 'https://example.supabase.co/storage/v1/object/public/diamond_xrays/78/56/78-56-1234.jpg'`; `buildImageUpsert(...)` result has no `clinic_id` key; `buildStudyUpsert(study, new Map())` has no `clinic_id` key. Assert from `import-hdata.ts` source that the `ImportOptions` interface block contains no `clinicId` identifier, because Node's built-in runner strips types rather than type-checking them.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test scripts/import-hdata.test.ts`
Expected: FAIL at compile/assert on the old signatures.

- [ ] **Step 3: Update `import-hdata.ts`**

Remove `clinicId` from every interface and signature. `buildImageObjectPath` joins `[image.PatientID, image.StudyID, image.fileName]` with `encodeURIComponent`. `NO_DISPLAY_CONTEXT` becomes `{ studyId: null, supabaseUrl: '' }`. Remove `clinic_id` from the study upsert. Keep `annotations_json` preservation, soft-delete handling and `skippedMissingFiles` counting unchanged.

- [ ] **Step 4: Add the staging script**

Create `scripts/stage-dsviewer.ps1` that copies `C:\opencode\DS Viewer\Data\HData.db` to `staging/HData.db` and the entire `C:\opencode\DS Viewer\Images` tree to `staging/images/` (≈2,424 files), computes MD5 for each source and destination file and throws on mismatch, and never writes to the source path. Add `staging/` to `.gitignore`.

- [ ] **Step 5: Verify importer tests**

Run: `node --test scripts/import-hdata.test.ts`
Expected: PASS (5/5). Then run the staging script once and report copied-file count and total bytes, without printing file contents.

- [ ] **Step 6: Update HANDOFF importer command**

Replace the old example with `node --input-type=module -e "import { importHData } from './scripts/import-hdata.ts'; const r = await importHData({ dbPath: 'staging/HData.db', fixtureRoot: 'staging', supabaseUrl: process.env.SUPABASE_URL, serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY, dryRun: true }); console.log(r);"` and note that `clinicId` is no longer required.

- [ ] **Step 7: Commit**

```bash
git add scripts/import-hdata.ts scripts/import-hdata.test.ts scripts/stage-dsviewer.ps1 .gitignore HANDOFF.md
git commit -m "feat: import full DS Viewer tree without clinic prefix"
```

### Task 7: Backup-and-wipe reset script

**Files:**
- Create: `scripts/supabase/reset-dental.ts`, `scripts/supabase/reset-dental.test.ts`
- Modify: `HANDOFF.md`

**Interfaces:**
- Produces: `resetDental(options: ResetOptions): Promise<ResetResult>` where `ResetOptions = { supabaseUrl: string; serviceRoleKey: string; bucket: string; dryRun?: boolean; backupDir?: string; fetchImpl?: typeof fetch }` and `ResetResult = { studiesBackedUp: number; imagesBackedUp: number; objectsBackedUp: number; studiesDeleted: number; imagesDeleted: number; objectsDeleted: number; backupPath: string | null }`; `buildBackupFilename(now: Date): string`.

- [ ] **Step 1: Write the failing tests in `scripts/supabase/reset-dental.test.ts`**

1. `buildBackupFilename(new Date('2026-11-22T10:30:00Z')) === 'dental-backup-2026-11-22T10-30-00.json'`.
2. With `dryRun: true`, a fake `fetchImpl` records requests; assert no request uses method `DELETE`, and the result has `backupPath: null` and all delete counts zero.
3. With `dryRun: false`, assert every DELETE URL starts with either `${supabaseUrl}/rest/v1/dental_images`, `${supabaseUrl}/rest/v1/dental_studies`, or `${supabaseUrl}/storage/v1/object/${bucket}/`; assert no other table or bucket name appears in any URL, deletes are ordered objects → images → studies, and a backup JSON file is written under the supplied temporary `backupDir` containing the fetched rows and object keys.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test scripts/supabase/reset-dental.test.ts`
Expected: FAIL on missing module.

- [ ] **Step 3: Implement `reset-dental.ts`**

Use global fetch by default. Fetch rows with `select=*`, `Prefer: count=exact` and the service-role bearer; list objects with the Storage list endpoint. In dry run, only count. In live mode, write the backup with `writeFileSync` when `backupDir` is provided, delete objects in batches, then `dental_images` rows then `dental_studies` rows. Never hardcode a bucket other than the option value; never reference any other table. Print counts only, never credentials.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test scripts/supabase/reset-dental.test.ts`
Expected: PASS (3/3).

- [ ] **Step 5: Add the operation to HANDOFF and verify the full script suite**

Document the dry-run-then-live command pair using root `.env.local` service-role credentials. Run from the repo root: `node --test scripts/supabase/migrate.test.ts scripts/import-hdata.test.ts scripts/supabase/reset-dental.test.ts`
Expected: PASS (2/2, 5/5, 3/3).

- [ ] **Step 6: Commit**

```bash
git add scripts/supabase/reset-dental.ts scripts/supabase/reset-dental.test.ts HANDOFF.md
git commit -m "feat: add backed-up dental data reset script"
```

### Task 8: PWA manifest, icons and service worker

**Files:**
- Create: `web/public/manifest.json`, `web/public/icon.svg`, `web/public/sw.js`, `web/src/components/ServiceWorkerRegistrar.tsx`, `web/src/lib/ds-viewer/pwa.test.ts`
- Modify: `web/src/app/layout.tsx`, `web/package.json`

**Interfaces:**
- Produces: `/manifest.json`, `/icon.svg`, `/sw.js`; `ServiceWorkerRegistrar` registers `/sw.js` only when `process.env.NODE_ENV === 'production'`.

- [ ] **Step 1: Write the failing tests in `web/src/lib/ds-viewer/pwa.test.ts`**

1. `JSON.parse(readFileSync(new URL('../../../public/manifest.json', import.meta.url), 'utf8'))` has `display: 'standalone'`, a name containing `DS Viewer`, `start_url: '/'`, and an icon entry pointing at `/icon.svg`; assert that `new URL('../../../public/icon.svg', import.meta.url)` exists.
2. Read `sw.js` via `new URL('../../../public/sw.js', import.meta.url)` and assert it contains `CACHE_NAME`, `skipWaiting()`, a `caches.delete` call in the `activate` handler, `fetch` + `navigation` fallback to `/`, and does **not** contain the string `supabase`.
3. Read `ServiceWorkerRegistrar.tsx` and assert it contains `serviceWorker.register('/sw.js')`, `NODE_ENV`, and `SKIP_WAITING`.

- [ ] **Step 2: Run the test to verify it fails**

Run from `web/`: `node --test src/lib/ds-viewer/pwa.test.ts`
Expected: FAIL on missing files.

- [ ] **Step 3: Create the static PWA files**

`manifest.json`: Spanish/English short name `DS Viewer`, `display: standalone`, `background_color: #020617`, `theme_color: #0ea5e9`, one SVG icon entry. `icon.svg`: simple original radiograph/tooth glyph, no third-party artwork. `sw.js`: `const CACHE_NAME = 'ds-viewer-shell-v1'`; on `install`, `caches.open(CACHE_NAME)` and `addAll(['/', '/sign-in', '/manifest.json', '/icon.svg'])`, then `skipWaiting()`; on `activate`, delete caches whose names start with `ds-viewer-shell-` and are not `CACHE_NAME`, then `clients.claim()`; on `fetch`, only handle same-origin GET navigation and static asset requests, use cache-first with network fallback, and fall back to `/` for navigation. Do not touch cross-origin requests. Expose a `postMessage` handler for `SKIP_WAITING` so the UI can offer a reload when a new worker installs.

- [ ] **Step 4: Register the worker and add page metadata**

Create `ServiceWorkerRegistrar.tsx` ('use client') registering `/sw.js` in a `useEffect` guarded by `process.env.NODE_ENV === 'production'`. Listen for `updatefound`; when the installed worker is waiting, show a small glassmorphic "Update available" button that posts `{ type: 'SKIP_WAITING' }` and reloads on `controllerchange`. Mount it in the root layout. Add `<link rel="manifest" href="/manifest.json" />`, `<meta name="theme-color" content="#0ea5e9" />`, and the iOS `apple-mobile-web-app-*` tags from Diamond Link's layout into `<head>`.

- [ ] **Step 5: Verify focused test and build**

Run from `web/`: `node --test src/lib/ds-viewer/pwa.test.ts` then `npm test` then `npm run build`.
Expected: all pass; `public/` files appear in the build output.

- [ ] **Step 6: Commit**

```bash
git add web/public web/src/components/ServiceWorkerRegistrar.tsx web/src/app/layout.tsx web/src/lib/ds-viewer/pwa.test.ts web/package.json
git commit -m "feat: add installable PWA shell with scoped service worker"
```

### Task 9: Deployment checklist and final verification

**Files:**
- Modify: `HANDOFF.md`
- Create: `docs/superpowers/deploy/2026-11-22-ds-viewer-deployment.md`

**Interfaces:**
- Consumes: all prior tasks.
- Produces: a repeatable deploy checklist; no new runtime API.

- [ ] **Step 1: Write the deployment checklist**

Document: create GitHub repo `dentaldiamondhn-bit/ds-viewer` and push this branch; create a Vercel project pointed at it with domain `xray.dentaldiamondhn.com`; set the four public env vars plus the server-only `CLERK_SECRET_KEY`; add the new subdomain to Clerk's allowed origins if required; confirm the shared Clerk session on the subdomain. State explicitly that no Supabase Auth user is needed, no per-user gating is implemented, and the service-role key stays CLI-only. Include a live RLS check: with a signed-in Clerk token, a direct REST `select=id` on `dental_studies` must return rows (proving the token is accepted as `authenticated`); if it returns 0 rows or 401, stop and inspect the policy before continuing.

- [ ] **Step 2: Document the live data operation order**

In `HANDOFF.md`, order the one-time steps as: stage source → migrate 002 → reset dry run → reset live → importer dry run → importer live → sign in on subdomain → verify counts and an 18-image FMX → test on a second device and offline. Include the read-only count queries.

- [ ] **Step 3: Run full verification from the repo root and `web/`**

Run: `cd web && npm test && npx tsc --noEmit && npm run build`; then from root `node --test scripts/supabase/migrate.test.ts scripts/import-hdata.test.ts scripts/supabase/reset-dental.test.ts`.
Expected: all suites pass and the build lists five routes.

- [ ] **Step 4: Commit**

```bash
git add HANDOFF.md docs/superpowers/deploy/2026-11-22-ds-viewer-deployment.md
git commit -m "docs: add DS Viewer subdomain deployment and data rollout checklist"
```

- [ ] **Step 5: Hand off manual steps**

Report to the user: repo/Vercel/Clerk domain steps need their credentials; live reset and import need explicit go-ahead because they modify Supabase; manual browser E2E on `xray.dentaldiamondhn.com` is still required before production readiness.
