# Web Viewer MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the offline-first Next.js viewer that lets a dentist read, lay out, measure and annotate legacy DS Viewer radiographs on a tablet, Chromebook or workstation, backed by the clinic's Supabase project.

**Architecture:** A Next.js app talks to Supabase for metadata and JPEG storage and to Dexie for an offline mirror. All legacy parsing stays in the dependency-free `src/lib/ds-viewer` modules built in Step 1. The importer publishes legacy studies into Supabase with stable external IDs; the browser pulls metadata up front and fetches JPEGs on demand into a capped LRU cache. Edits are stored in Dexie first and flushed to `annotations_json`, never back into the archived JPEGs.

**Tech Stack:** Node 24.16+, Next.js 15 / React 19 / TypeScript / Tailwind, Dexie 4, `@supabase/supabase-js`, `node:sqlite` for the importer, `node:test` for all tests. Capacitor Android and PWA packaging come after the web MVP works.

**Spec:** `docs/superpowers/specs/2026-11-22-ds-viewer-rebuild-design.md` and `DS_VIEWER_SPEC.md` (read-only reverse-engineered source behaviour).

## Global Constraints

- Never write to, delete from, or execute anything inside `C:\opencode\DS Viewer`. Fixtures are a read-only copy.
- Node 24.16+; parser/importer tests use built-in `node:sqlite` and `node:test` with **no third-party packages**. Web app adds only Next/React/Tailwind/Dexie/Supabase JS.
- Supabase tables are exactly `dental_studies` and `dental_images`; storage bucket is exactly `diamond_xrays`.
- RLS is **clinic-scoped** on `clinic_id`, never per-dentist ownership. `SUPABASE_SERVICE_ROLE_KEY` is used only in server/CLI code, never in browser code.
- Legacy layouts: `2`, `4`, `5`, `6`, `18`, `20` are exact templates; `7` and every unknown code use the responsive fallback sorted by `IArrayPos`, `ImageDate`, `ImageID`.
- `TLocation`: strict bidirectional codec for the 33-character permanent string only; 21-character deciduous strings are stored and displayed verbatim with empty `teeth_universal`.
- Saved JPEGs are 1200×1600 grayscale-in-RGB and **un-enhanced**; all filters are display-only, never written back to the image.
- Soft deletion is propagation only: `is_deleted = true`, never a hard delete.
- Offline: sync all ~352 studies of metadata; cache JPEGs on demand in an LRU capped at **250 MB**; no bulk preload of the ~760 MB archive.
- Retakes share a slot by `IArrayPos`; the stack badge flips between them.
- Deep links are `/patients/[patientNo]` and `/studies/[studyId]`.
- No secrets in source. Read them from environment variables.
- The repository is not yet initialized; Task 1 creates it so every later task can commit.
- Every task that adds a test file also registers it in `web/package.json`'s `test` script (tests under `scripts/` are run directly with `node --test`), so `npm test` always covers the full suite. Test files use `.ts`, never `.tsx`: Node 24 strips TypeScript types but does **not** compile JSX, and every test below exercises pure functions rather than rendering components.
- **UI direction (binding for Tasks 6–11, especially 7–11):** modern glassmorphic clinical aesthetic — dark-first workspace for high-contrast radiograph reading with **full light-mode parity**, translucent tinted surfaces, subtle rim borders, backdrop blur, and clean floating labels. The viewer must look consistent with Diamond Link when deep-linked. High contrast and readability of radiographs always take priority over decoration.

## Review Focus

These inputs are implied by the spec but no single task's happy path covers them. Each is pinned to a task below.

1. **A 21-character deciduous `TLocation` reaching the odontogram** must render as a labelled legacy value with zero invented teeth — Task 9 test.
2. **A study image whose JPEG is missing** (7 such DB rows in fixtures) must render a placeholder without crashing the grid — Task 8 test.
3. **A soft-deleted study or image** must never appear in search or in the grid, even when its rows are present in Dexie — Task 6 test.
4. **Re-running the importer after a dentist saved annotations** must not overwrite `annotations_json` — Task 2 test.
5. **The JPEG LRU at its 250 MB cap** must evict least-recently-used entries but never the currently open study — Task 4 test.

---

### Task 1: Repository bootstrap and Supabase schema migration

**Files:**
- Create: `scripts/supabase/001_legacy_columns.sql`
- Create: `scripts/supabase/migrate.test.ts`
- Create: `.gitignore`

**Interfaces:**
- Consumes: nothing.
- Produces: `applyMigrationSql(sql: string): string[]` in `scripts/supabase/migrate.test.ts` (test-only helper returning ordered statement names), and the SQL file whose every statement is idempotent.

- [ ] **Step 1: Write the failing idempotency test**

```ts
test('migration uses IF NOT EXISTS for every column, index and policy', () => {
  const sql = readFileSync('scripts/supabase/001_legacy_columns.sql', 'utf8');
  // Naive `;` splitting breaks the DO $$ ... END $$; policy block, so match DDL
  // statements explicitly and assert the policy guard separately.
  const ddl = sql.match(/^(?:ALTER TABLE|CREATE UNIQUE INDEX)[\s\S]*?;$/gm) ?? [];
  assert.ok(ddl.length > 0);
  for (const statement of ddl) {
    assert.match(statement, /IF NOT EXISTS/i, statement);
  }
  assert.match(sql, /DO \$\$/);
  assert.match(sql, /IF NOT EXISTS \(SELECT 1 FROM pg_policies/);
  const names = applyMigrationSql(sql);
  assert.ok(names.includes('dental_studies.legacy_patient_id'));
  assert.ok(names.includes('dental_images.annotations_json'));
  assert.ok(names.includes('dental_images.legacy_image_id_unique'));
  assert.ok(names.includes('clinic_scoped_studies_select'));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/supabase/migrate.test.ts`
Expected: FAIL — SQL file does not exist.

- [ ] **Step 3: Implement the migration**

Write `001_legacy_columns.sql` with `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` for every column listed in the locked schema decision (`clinic_id`, `legacy_patient_id`, `legacy_study_id`, `patient_no`, `patient_name`, `s_alignment`, `s_description`, `s_comments`, `is_deleted` on `dental_studies`; `clinic_id`, `legacy_image_id`, `i_array_pos`, `t_location_raw`, `teeth_universal int[]`, `dentition`, `i_comments`, `acquire_mode`, `is_deleted`, `annotations_json jsonb DEFAULT '{}'::jsonb` on `dental_images`), plus `CREATE UNIQUE INDEX IF NOT EXISTS` on `(legacy_patient_id, legacy_study_id)` and on `legacy_image_id`, and `CREATE POLICY IF NOT EXISTS` ... actually Postgres lacks `CREATE POLICY IF NOT EXISTS`; use a `DO $$ BEGIN ... IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE ...) THEN CREATE POLICY ... END IF; END $$;` block. Policy predicate: `clinic_id = ((select auth.jwt() -> 'app_metadata' ->> 'clinic_id')::uuid)` for `authenticated` SELECT on both tables; service role bypasses RLS. Add `.gitignore` for `node_modules`, `.next`, `.env*`, `*.local`. Run `git init` in the project root.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/supabase/migrate.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add .gitignore scripts/supabase
git commit -m "feat: idempotent Supabase legacy-column migration and RLS policy"
```

---

### Task 2: HData importer with idempotent upsert

**Files:**
- Create: `scripts/import-hdata.ts`
- Create: `scripts/import-hdata.test.ts`

**Interfaces:**
- Consumes: `openHData`, `listStudies`, `listImages` from `web/src/lib/ds-viewer/hdata.ts`; `decodeTLocation` from `web/src/lib/ds-viewer/tlocation.ts`; `applyMigrationSql` interface from Task 1.
- Produces:
  - `importHData(options: ImportOptions): Promise<ImportResult>`
  - `interface ImportOptions { dbPath: string; fixtureRoot: string; supabaseUrl: string; serviceRoleKey: string; clinicId: string; dryRun?: boolean }`
  - `interface ImportResult { studiesUpserted: number; imagesUpserted: number; softDeleted: number; skippedMissingFiles: number }`
  - `buildImageUpsert(image: ResolvedImage, existingAnnotations: unknown): Record<string, unknown>`

- [ ] **Step 1: Write the failing tests**

```ts
test('buildImageUpsert preserves existing annotations_json', () => {
  const image = { ...fakeResolvedImage, TLocation: '000000001100000000000000000000000' };
  const row = buildImageUpsert(image, { calibration: { ratio: 0.12 } });
  assert.equal(row.legacy_image_id, image.ImageID);
  assert.deepEqual(row.teeth_universal, [8, 9]);
  assert.deepEqual(row.annotations_json, { calibration: { ratio: 0.12 } });
});

test('buildImageUpsert decodes deciduous raw without inventing teeth', () => {
  const image = { ...fakeResolvedImage, TLocation: '100000000100000000000' };
  const row = buildImageUpsert(image, {});
  assert.equal(row.t_location_raw, '100000000100000000000');
  assert.deepEqual(row.teeth_universal, []);
  assert.equal(row.dentition, 'legacy-deciduous');
});

test('soft-deleted legacy images are upserted with is_deleted=true', () => {
  const image = { ...fakeResolvedImage, IDeleted: 1, deleted: true };
  assert.equal(buildImageUpsert(image, {}).is_deleted, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/import-hdata.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the importer**

`buildImageUpsert` maps every locked column, calls `decodeTLocation(image.TLocation ?? '')`, sets `dentition` and `teeth_universal` from the result, sets `is_deleted` from `image.deleted`, and copies `existingAnnotations` into `annotations_json` **unchanged**. `importHData` reads the fixture DB read-only, upserts studies with `onConflict: 'legacy_patient_id,legacy_study_id'`, then images with `onConflict: 'legacy_image_id'`. Before each image upsert, select the current `annotations_json` so new-app edits survive. Upload JPEGs to `diamond_xrays` at `clinicId/legacyPatientId/legacyStudyId/fileName`; skip rows with `fileExists === false` and count them in `skippedMissingFiles`. Never delete rows. Support `dryRun` by returning counts without network calls.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/import-hdata.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/import-hdata.ts scripts/import-hdata.test.ts
git commit -m "feat: idempotent HData importer with annotation preservation"
```

---

### Task 3: Web scaffold and shared domain types

**Files:**
- Create: `web/src/lib/ds-viewer/types.ts`
- Create: `web/src/lib/ds-viewer/annotations.ts`
- Create: `web/src/lib/ds-viewer/annotations.test.ts`
- Modify: `web/package.json`, `web/tsconfig.json`
- Create: `web/next.config.ts`, `web/src/app/layout.tsx`, `web/tailwind.config.ts`, `web/postcss.config.mjs`

**Interfaces:**
- Consumes: decisions in the spec.
- Produces:
  - `interface ClinicPatient { legacyPatientId: number; patientNo: string; firstName: string; lastName: string; isDeleted: boolean }`
  - `interface ClinicStudy { studyId: string; clinicId: string; legacyPatientId: number; legacyStudyId: number; patientNo: string; patientName: string; studyDate: string; sAlignment: number; sDescription: string; sComments: string; isDeleted: boolean }`
  - `interface ClinicImage { imageId: string; studyId: string; clinicId: string; legacyImageId: number; iArrayPos: number | null; tLocationRaw: string; teethUniversal: number[]; dentition: 'permanent' | 'legacy-deciduous'; iComments: string; acquireMode: number | null; isDeleted: boolean; annotations: ImageAnnotations; storagePath: string; publicUrl: string | null }`
  - `interface Calibration { pixelDistance: number; mmDistance: number; ratio: number }`
  - `interface RulerLine { id: string; x1: number; y1: number; x2: number; y2: number; mm: number | null }`
  - `interface EnhancementPreset { name: string; brightness: number; contrast: number; gamma: number; clahe: boolean; sharpen: boolean; invert: boolean }`
  - `interface ImageAnnotations { calibration: Calibration | null; rulerLines: RulerLine[]; presets: EnhancementPreset[] }`
  - `emptyAnnotations(): ImageAnnotations`, `normaliseAnnotations(raw: unknown): ImageAnnotations`

- [ ] **Step 1: Write the failing test**

```ts
test('normaliseAnnotations tolerates null, legacy junk and unknown keys', () => {
  assert.deepEqual(normaliseAnnotations(null), emptyAnnotations());
  assert.deepEqual(normaliseAnnotations({ rulerLines: null, presets: 'bad' }), emptyAnnotations());
  const good = { calibration: { pixelDistance: 100, mmDistance: 12, ratio: 0.12 } };
  assert.equal(normaliseAnnotations(good).calibration?.ratio, 0.12);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test web/src/lib/ds-viewer/annotations.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement scaffold and types**

Add Next/React/Dexie/Supabase/Tailwind dependencies and scripts (`dev`, `build`, `test`) to `web/package.json`. Keep the existing `test` script entries. Set `moduleResolution: "Bundler"`, `jsx: "preserve"`, `allowImportingTsExtensions: true` for the app, but keep the Node tests runnable through the existing script. Create the app shell with Tailwind wired and a dark-first body class. Write `types.ts` and `annotations.ts` exactly as specified above; `normaliseAnnotations` returns `emptyAnnotations()` for any malformed field and preserves valid numeric calibration.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && npm test`
Expected: PASS — all Step 1 tests plus the new annotations test.

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat: Next.js scaffold and shared clinical domain types"
```

---

### Task 4: Dexie offline store and on-demand JPEG LRU cache

**Files:**
- Create: `web/src/lib/ds-viewer/db.ts`
- Create: `web/src/lib/ds-viewer/imageCache.ts`
- Create: `web/src/lib/ds-viewer/imageCache.test.ts`

**Interfaces:**
- Consumes: `ClinicStudy`, `ClinicImage`, `ImageAnnotations` from Task 3.
- Produces:
  - `class ViewerDatabase extends Dexie` with tables `patients`, `studies`, `images`, `jpegs`, `pendingSync`; indexes on `studies.legacyPatientId`, `studies.patientNo`, `images.studyId`, `images.[studyId+iArrayPos]`, `jpegs.lastUsed`, `pendingSync.updatedAt`.
  - `openViewerDb(): ViewerDatabase`
  - `pruneImageCache(entries: CacheEntry[], maxBytes: number, protectedIds: ReadonlySet<string>): CacheEntry[]`
  - `interface CacheEntry { imageId: string; bytes: number; lastUsed: number }`
  - `const IMAGE_CACHE_MAX_BYTES = 250 * 1024 * 1024`

- [ ] **Step 1: Write the failing tests**

```ts
test('pruneImageCache evicts oldest first until under budget', () => {
  const entries = [
    { imageId: 'a', bytes: 100, lastUsed: 1 },
    { imageId: 'b', bytes: 100, lastUsed: 2 },
    { imageId: 'c', bytes: 100, lastUsed: 3 },
  ];
  assert.deepEqual(pruneImageCache(entries, 200, new Set()).map(e => e.imageId), ['b', 'c']);
});

test('pruneImageCache never evicts the protected (currently open) image', () => {
  const entries = [
    { imageId: 'open', bytes: 150, lastUsed: 1 },
    { imageId: 'old', bytes: 150, lastUsed: 2 },
    { imageId: 'new', bytes: 150, lastUsed: 3 },
  ];
  const kept = pruneImageCache(entries, 300, new Set(['open']));
  assert.ok(kept.some(e => e.imageId === 'open'));
  assert.ok(kept.reduce((n, e) => n + e.bytes, 0) <= 300);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test web/src/lib/ds-viewer/imageCache.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the store**

`pruneImageCache` sorts by `lastUsed` ascending, removes candidates older than the newest until total bytes fit, skips every id in `protectedIds`, and returns surviving entries in original order. `ViewerDatabase` declares only the schema and typed table interfaces; no IndexedDB is opened at import time. Add a `putImageBlob`/`getImageBlob`/`touchImage` helper pair on the `jpegs` table that calls `pruneImageCache` with `IMAGE_CACHE_MAX_BYTES`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/ds-viewer/db.ts web/src/lib/ds-viewer/imageCache.ts web/src/lib/ds-viewer/imageCache.test.ts
git commit -m "feat: offline Dexie store and capped JPEG LRU cache"
```

---

### Task 5: Supabase browser client, auth and clinic-scoped session

**Files:**
- Create: `web/src/lib/ds-viewer/supabase.ts`
- Create: `web/src/lib/ds-viewer/supabase.test.ts`
- Create: `web/src/app/login/page.tsx`
- Create: `.env.example` (placeholder names only, no values)

**Interfaces:**
- Consumes: Task 3 types.
- Produces:
  - `createBrowserClient(): SupabaseClient | null` (null when env vars are absent so offline dev still boots)
  - `getClinicId(session: Session): string | null`
  - `STORAGE_BUCKET = 'diamond_xrays'`
  - `signInWithPassword(email: string, password: string): Promise<void>`

- [ ] **Step 1: Write the failing test**

```ts
test('getClinicId reads clinic_id from JWT app_metadata only', () => {
  const session = { access_token: 'x', user: { app_metadata: { clinic_id: 'c-1' } } } as unknown as Session;
  assert.equal(getClinicId(session), 'c-1');
  assert.equal(getClinicId({ ...session, user: { app_metadata: {} } } as Session), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test web/src/lib/ds-viewer/supabase.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement client**

Read `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`; return `null` when either is missing. Never import the service-role key into browser code. `getClinicId` returns `session.user.app_metadata.clinic_id` as a string or `null`. Build a minimal email/password sign-in page that redirects to `/`. Add `.env.example` with the two public variable names and `CLINIC_ID` only — no secrets, no values.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web .env.example
git commit -m "feat: clinic-scoped Supabase browser client and sign-in"
```

---

### Task 6: Metadata sync and offline study search

**Files:**
- Create: `web/src/lib/ds-viewer/sync.ts`
- Create: `web/src/lib/ds-viewer/sync.test.ts`
- Create: `web/src/components/studies/StudyList.tsx`
- Create: `web/src/app/page.tsx`

**Interfaces:**
- Consumes: `createBrowserClient` from Task 5, `openViewerDb` from Task 4, `normaliseAnnotations` from Task 3.
- Produces:
  - `pullMetadata(client: SupabaseClient, clinicId: string, db: ViewerDatabase): Promise<{ studies: number; images: number }>`
  - `filterVisibleStudies(studies: readonly ClinicStudy[]): ClinicStudy[]`
  - `filterVisibleImages(images: readonly ClinicImage[]): ClinicImage[]`

- [ ] **Step 1: Write the failing tests (includes Review Focus #3)**

```ts
test('filterVisibleStudies hides soft-deleted studies', () => {
  const rows = [study({ isDeleted: false }), study({ isDeleted: true })];
  assert.equal(filterVisibleStudies(rows).length, 1);
});

test('filterVisibleImages hides soft-deleted images', () => {
  const rows = [image({ isDeleted: false }), image({ isDeleted: true })];
  assert.equal(filterVisibleImages(rows).length, 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test web/src/lib/ds-viewer/sync.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement sync and search page**

`pullMetadata` selects every column on both tables filtered by `clinic_id`, normalises `annotations_json` through `normaliseAnnotations`, and bulk-puts rows into Dexie; it never downloads JPEG bytes. `filterVisible*` are pure predicates on `isDeleted`. `StudyList` renders a searchable, date-sorted list from Dexie with patient name, `SDescription` and study date; the home page uses it and links each row to `/studies/[studyId]`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat: offline metadata sync and patient study search"
```

---

### Task 7: Deep links for Diamond Link

**Files:**
- Create: `web/src/app/patients/[patientNo]/page.tsx`
- Create: `web/src/app/studies/[studyId]/page.tsx`
- Create: `web/src/lib/ds-viewer/deeplinks.test.ts`

**Interfaces:**
- Consumes: `openViewerDb`, Task 6 filter functions.
- Produces: `buildStudyHref(studyId: string): string`, `buildPatientHref(patientNo: string): string`.

- [ ] **Step 1: Write the failing test**

```ts
test('deep links encode path segments', () => {
  assert.equal(buildPatientHref('P/12'), '/patients/P%2F12');
  assert.equal(buildStudyHref('a b'), '/studies/a%20b');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test web/src/lib/ds-viewer/deeplinks.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement pages**

Both helpers use `encodeURIComponent`. `/patients/[patientNo]` lists that patient's visible studies from Dexie, matched by `patientNo`; `/studies/[studyId]` loads the study and its visible images and renders `StudyGrid` from Task 8. Both pages render a readable "not found" state when the metadata has not synced yet.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat: Diamond Link patient and study deep links"
```

---

### Task 8: Study layout grid with retake stacking

**Files:**
- Create: `web/src/components/fmx/StudyGrid.tsx`
- Create: `web/src/components/fmx/RetakeBadge.tsx`
- Create: `web/src/components/fmx/StudyGrid.test.ts`

**Interfaces:**
- Consumes: `resolveLayout`, `groupBySlot`, `FMX_SLOTS` from `web/src/lib/ds-viewer/layouts.ts`; `ClinicImage` from Task 3; `filterVisibleImages` from Task 6.
- Produces: `StudyGrid({ study, images, selectedImageId, onSelect }: StudyGridProps)`, `getSlotImages(images: readonly ClinicImage[], code: number): Array<{ slot: number; images: ClinicImage[] }>`.

- [ ] **Step 1: Write the failing tests (includes Review Focus #2)**

```ts
test('a DB row whose JPEG is missing still gets a placeholder slot', () => {
  const rows = [image({ ImageID: 27, iArrayPos: 1, publicUrl: null })];
  const slots = getSlotImages(rows, 18);
  assert.equal(slots.length, 1);
  assert.equal(slots[0]!.images[0]!.publicUrl, null);
});

test('exact layouts keep their slot count and stack retakes', () => {
  const rows = [image({ iArrayPos: 8 }), image({ iArrayPos: 8 }), image({ iArrayPos: 9 })];
  const slots = getSlotImages(rows, 18);
  assert.equal(slots.length, 2);
  assert.equal(slots[0]!.images.length, 2);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test web/src/components/fmx/StudyGrid.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the grid**

`getSlotImages` filters through `filterVisibleImages`, then calls `groupBySlot(rows, resolveLayout(code))`. `StudyGrid` renders one cell per slot: for `fmx` use `FMX_SLOTS` labels, for `grid`/`split` use CSS grid with the resolved rows/cols (first cell spans 4 columns for `split`), for `responsive` use `grid-cols-auto-fill`. A cell with two or more images shows `RetakeBadge` with `index/total` and left/right arrows that call `onSelect`; a cell whose `publicUrl` is null shows a "Image unavailable" placeholder instead of an `<img>`. Dark-first styling, high contrast.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/fmx
git commit -m "feat: SAlignment study grid with retake stacking"
```

---

### Task 9: Odontogram with FDI toggle and tooth-selection editing

**Files:**
- Create: `web/src/components/teeth/Odontogram.tsx`
- Create: `web/src/components/teeth/Odontogram.test.ts`

**Interfaces:**
- Consumes: `decodeTLocation`, `encodeTLocation` from Step 1; `formatTooth`, `ToothNotation` from Step 1; `ClinicImage` from Task 3.
- Produces: `Odontogram({ tLocationRaw, notation, onCommit }: { tLocationRaw: string; notation: ToothNotation; onCommit: (raw: string, teeth: number[]) => void })`, `displayTeeth(raw: string): Array<{ tooth: number; label: string }>`.

- [ ] **Step 1: Write the failing tests (includes Review Focus #1)**

```ts
test('deciduous 21-character string produces no teeth and no guessed labels', () => {
  assert.deepEqual(displayTeeth('100000000100000000000'), []);
});

test('permanent string displays Universal and FDI labels for the same tooth', () => {
  const raw = '000000001100000000000000000000000'; // teeth 8,9
  assert.deepEqual(displayTeeth(raw).map(t => t.label), ['8', '9']);
  // component switches to notation="fdi" via formatTooth -> ['18','21']
  assert.deepEqual(displayTeeth(raw).map(t => formatTooth(t.tooth, 'fdi')), ['18', '21']);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test web/src/components/teeth/Odontogram.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the odontogram**

`displayTeeth` calls `decodeTLocation` and returns `[]` for `legacy-deciduous`, with `label = formatTooth(tooth, notation)`; the component passes `notation` through. Render four quadrants of clickable tooth cells in Universal screen-quadrant order; clicking toggles a tooth only for permanent selections, then `encodeTLocation` produces the new raw string passed to `onCommit`. Deciduous selections render a labelled read-only badge showing the raw string. The FDI/Universal toggle changes only `notation`, never `raw`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/teeth
git commit -m "feat: odontogram with FDI toggle and verbatim deciduous handling"
```

---

### Task 10: Pure Canvas filter pipeline

**Files:**
- Create: `web/src/components/editor/filters.ts`
- Create: `web/src/components/editor/filters.test.ts`

**Interfaces:**
- Consumes: nothing beyond typed arrays.
- Produces:
  - `applyBrightnessContrast(gray: Uint8ClampedArray, brightness: number, contrast: number): Uint8ClampedArray`
  - `applyGamma(gray: Uint8ClampedArray, gamma: number): Uint8ClampedArray`
  - `applyInvert(gray: Uint8ClampedArray): Uint8ClampedArray`
  - `applyClahe(gray: Uint8ClampedArray, width: number, height: number, tiles?: number, clipLimit?: number): Uint8ClampedArray` — defaults `9`, `2`
  - `applyUnsharpMask(gray: Uint8ClampedArray, width: number, height: number, amount: number, radius: number): Uint8ClampedArray`
  - `rotate90(gray, width, height): { data: Uint8ClampedArray; width: number; height: number }`

- [ ] **Step 1: Write the failing tests**

```ts
test('invert maps 0->255 and 255->0', () => {
  assert.deepEqual([...applyInvert(new Uint8ClampedArray([0, 128, 255]))], [255, 127, 0]);
});

test('gamma 1 is identity and gamma 2 darkens midtones', () => {
  const input = new Uint8ClampedArray([0, 128, 255]);
  assert.deepEqual([...applyGamma(input, 1)], [0, 128, 255]);
  assert.ok(applyGamma(input, 2)[1] < 128);
});

test('CLAHE with a flat image leaves it unchanged', () => {
  const gray = new Uint8ClampedArray(9 * 9).fill(100);
  assert.deepEqual([...applyClahe(gray, 9, 9)], [...gray]);
});

test('rotate90 swaps dimensions', () => {
  const r = rotate90(new Uint8ClampedArray(6), 3, 2);
  assert.equal(r.width, 2);
  assert.equal(r.height, 3);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test web/src/components/editor/filters.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the filters**

All functions are pure and return a new array. Brightness/contrast and gamma operate per sample with clamping. CLAHE builds per-tile histograms, clips at `clipLimit`, builds CDF LUTs and bilinearly interpolates; a flat histogram must map to itself. Unsharp mask subtracts a box-blurred copy scaled by `amount`. `rotate90` handles the 1200×1600 portrait images. Keep 3×3 tile minimums valid for small test images.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/editor/filters.ts web/src/components/editor/filters.test.ts
git commit -m "feat: pure non-destructive X-ray filter functions"
```

---

### Task 11: Editor canvas, calibration, ruler and annotation persistence

**Files:**
- Create: `web/src/components/editor/calibration.ts`
- Create: `web/src/components/editor/calibration.test.ts`
- Create: `web/src/components/editor/XrayCanvas.tsx`
- Create: `web/src/components/editor/CalibrationDialog.tsx`
- Create: `web/src/lib/ds-viewer/syncAnnotations.ts`
- Create: `web/src/lib/ds-viewer/syncAnnotations.test.ts`

**Interfaces:**
- Consumes: all Task 10 filters; `ImageAnnotations`, `Calibration`, `RulerLine`, `normaliseAnnotations` from Task 3; `openViewerDb` from Task 4.
- Produces:
  - `measureMm(line: RulerLine, calibration: Calibration | null): number | null`
  - `buildCalibration(pixelDistance: number, mmDistance: number): Calibration`
  - `queueAnnotationSave(db: ViewerDatabase, imageId: string, annotations: ImageAnnotations): Promise<void>`
  - `XrayCanvas({ image, annotations, onChange }: XrayCanvasProps)`

- [ ] **Step 1: Write the failing tests**

```ts
test('buildCalibration stores mm per pixel', () => {
  assert.deepEqual(buildCalibration(100, 12), { pixelDistance: 100, mmDistance: 12, ratio: 0.12 });
});

test('measurement is null until calibration exists', () => {
  const line = { id: 'l', x1: 0, y1: 0, x2: 50, y2: 0, mm: null };
  assert.equal(measureMm(line, null), null);
  assert.equal(measureMm(line, buildCalibration(100, 12)), 6);
});

test('queueAnnotationSave writes through Dexie and marks pending sync', async () => {
  const db = fakeDb();
  await queueAnnotationSave(db, 'img-1', emptyAnnotations());
  assert.equal(await db.pendingSync.count(), 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test web/src/components/editor/calibration.test.ts web/src/lib/ds-viewer/syncAnnotations.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement editor and persistence**

`measureMm` uses Euclidean pixel distance × `ratio`, returning `null` when uncalibrated. `XrayCanvas` draws the JPEG into an offscreen canvas, extracts grayscale, chains the Task 10 filters, writes back to the visible canvas, and keeps pan/zoom/filter slider values in local React state only (transient). The calibration dialog takes a known mm distance and a two-point pixel distance and calls `buildCalibration`. Ruler overlay draws lines and labels from `measureMm`. Every committed calibration, ruler line, tooth selection and comment calls `queueAnnotationSave`, which writes `annotations` to the Dexie `images` row and appends a `pendingSync` record; a flush task pushes those to `annotations_json` via Supabase. Presets are saved into `annotations.presets` and can be re-applied.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/editor web/src/lib/ds-viewer/syncAnnotations*
git commit -m "feat: X-ray editor with calibration, ruler and persisted annotations"
```

---

### Task 12: Pending-sync flush and end-to-end verification

**Files:**
- Create: `web/src/lib/ds-viewer/flushSync.ts`
- Create: `web/src/lib/ds-viewer/flushSync.test.ts`
- Modify: `web/src/app/studies/[studyId]/page.tsx`

**Interfaces:**
- Consumes: `createBrowserClient` from Task 5, `openViewerDb` from Task 4, `queueAnnotationSave` from Task 11.
- Produces: `flushPendingSync(client: SupabaseClient, db: ViewerDatabase): Promise<{ pushed: number; failed: number }>`.

- [ ] **Step 1: Write the failing test (includes Review Focus #4 implicitly, verified here end to end)**

```ts
test('flushPendingSync updates only annotations_json and clears the queue on success', async () => {
  const { client, db } = fakeClientAndDb();
  await db.pendingSync.put({ id: 'p1', imageId: 'img-1', annotations: { rulerLines: [] }, updatedAt: 1 });
  const result = await flushPendingSync(client, db);
  assert.equal(result.pushed, 1);
  assert.equal(await db.pendingSync.count(), 0);
  assert.deepEqual(client.lastUpdatePayload, { annotations_json: { rulerLines: [] } });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test web/src/lib/ds-viewer/flushSync.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement flush**

`flushPendingSync` reads `pendingSync` oldest first, issues one `.update({ annotations_json: annotations })` per image, and deletes the queue entry only on success; failures increment `failed` and stay queued. Wire it to run on online events and on study page mount. Verify manually against fixtures: open `/studies/3`, confirm 18 slots with the seven missing-file placeholders, switch a retake, toggle FDI, draw a calibrated ruler line, reload, and confirm the annotation is still present and the queue drains when Supabase is reachable.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd web && npm test && npm run build`
Expected: PASS (all tests) and a successful production build.

- [ ] **Step 5: Commit**

```bash
git add web
git commit -m "feat: annotation sync flush and verified viewer build"
```

---

## Self-review notes

- **Spec coverage:** all locked decisions 1–7 have a task; Windows bridge is explicitly deferred by decision, not omitted accidentally.
- **Types:** `ClinicStudy`, `ClinicImage`, `ImageAnnotations`, `Calibration`, `RulerLine`, `ViewerDatabase`, `createBrowserClient`, `resolveLayout`, `groupBySlot`, `decodeTLocation`, `encodeTLocation` keep the exact names defined in Tasks 1–4 and Step 1.
- **Review Focus pinned:** deciduous (#1) Task 9, missing JPEG (#2) Task 8, soft delete (#3) Task 6, annotation preservation on re-import (#4) Task 2, LRU cap with protected image (#5) Task 4.
- **Deferred by decision:** Capacitor packaging, DICOM export, pseudo-color/emboss/LSD filters, Windows bridge, exact vendor raw→JPEG formula, `AcquireMode` enum, primary-tooth grid.
