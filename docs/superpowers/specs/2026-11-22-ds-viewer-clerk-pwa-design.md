# DS Viewer — Clerk + PWA device rollout design

Status: **draft for approval** · Date: 2026-11-22

## Goal and context

Turn the already-built Web Viewer MVP into a fifth sibling of Diamond Link,
Diamond Calendar, Diamond Contacts and Diamond Chat:

- same **Clerk instance** (no second login, no Supabase Auth),
- own subdomain and own Vercel project,
- installable PWA so the same DS Viewer experience works on other devices,
- fed from the real DS Viewer data on disk, not the 40-image demo fixture.

The existing Supabase dental rows are disposable Diamond Link reference data.
The source of truth is the read-only `C:\opencode\DS Viewer` tree (`Data\HData.db`
and `Images\`). Nothing in that tree is ever written to.

## Decisions confirmed with the user

| Topic | Decision |
|---|---|
| Delivery | PWA first; Capacitor/Android later, only after data path is proven |
| Auth | Diamond Link's Clerk instance; no Supabase Auth |
| App topology | Separate repo/subdomain/Vercel project, same pattern as the other 4 apps |
| Tenancy | No clinic/multitenancy yet — single clinic, scoped to "signed in via Clerk" |
| Reset | Wipe existing x-ray images and related metadata; source of truth is the DS Viewer directory |
| Import source | Stage the full `HData.db` + `Images` tree from the read-only source |
| Sign-in | Local `/sign-in` route with `ClerkProvider` + `clerkMiddleware`, like siblings |
| Offline shell | Hand-rolled service worker; no new service-worker dependency |

### Decisions superseded

These earlier locked decisions are explicitly replaced by this design:

1. ~~Clinic-scoped `clinic_id` RLS~~ → single-tenant RLS gated on Clerk
   `authenticated` role. `clinic_id` stays as a nullable, unused column so a
   future multitenancy migration is additive.
2. ~~`getClinicId(session)` from Supabase `app_metadata`~~ → Clerk `sub`/session
   token via a dedicated Supabase client.
3. ~~`clinicId` required by the importer and Storage path prefix~~ → no tenant
   prefix; object keys are `<PatientID>/<StudyID>/<file>`.
4. ~~Supabase `/login` page~~ → Clerk `/sign-in` route.

Everything else in the original design stays: additive idempotent migrations,
`annotations_json` as the only annotation round-trip payload, Dexie + Supabase
annotation persistence, 250 MB JPEG LRU cache, Windows bridge as scaffold only,
and Diamond Link deep links.

## Architecture

```
Clerk (shared instance)
  └─ signed-in user on ds-viewer.<domain>
       ├─ clerkMiddleware protects routes
       ├─ ClerkProvider supplies getToken()
       └─ dedicated Supabase client (anon key + Clerk bearer token)
            ├─ REST: dental_studies / dental_images (RLS: authenticated)
            └─ Storage: public diamond_xrays objects

CLI only (service-role key, never in web bundle)
  ├─ staging copy of read-only HData.db + Images
  ├─ reset script (backup → delete dental rows + bucket objects)
  └─ import-hdata.ts (upload JPEGs + upsert metadata)

Browser offline
  ├─ Dexie: studies/images/annotations mirror (full metadata)
  ├─ Cache API/IndexedDB: 250 MB LRU of JPEGs (unchanged)
  └─ service worker: app shell + navigation fallback
```

## Detailed changes

### 1. Clerk authentication

- Add `@clerk/nextjs` pinned to the same version Diamond Link uses (7.5.20),
  with `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and server-only `CLERK_SECRET_KEY`.
- `web/src/app/layout.tsx` wraps the app in `<ClerkProvider publishableKey=…>`
  with `signInUrl="/sign-in"`; keep the existing dark-first theme tokens and
  `ThemeToggle`.
- Add `web/src/middleware.ts` using `clerkMiddleware` + `createRouteMatcher` (Next 15 only discovers middleware under `src/` when the app lives in `src/app`).
  Public: `/sign-in(.*)`, `/api/health(.*)`, manifest/icon/service-worker files.
  Everything else requires sign-in.
- Replace `web/src/app/login/page.tsx` with `web/src/app/sign-in/page.tsx`
  built on Clerk's `<SignIn />`, styled with the existing glassmorphic tokens.
  Add a signed-in header with `<UserButton />` and sign-out.
- Add a client component equivalent to Diamond Link's
  `ContactsSupabaseBridge`, e.g. `ClerkSupabaseBridge`, which registers a
  `getToken()` getter for the **dental** Supabase client only. Do not attach the
  token globally: Diamond Link already documented that doing so blanks anon-only
  tables.
- Delete `signInWithPassword`, `getClinicId`, and the Supabase Auth session
  handling from `web/src/lib/ds-viewer/supabase.ts`. The dedicated client is
  created with `global.headers.Authorization = Bearer <Clerk token>` and a
  token-refreshing getter, matching Diamond Link's proven third-party auth
  pattern (Clerk JWKS already registered in this Supabase project).
- `page.tsx`, `studies/[studyId]/page.tsx`, `patients/[patientNo]/page.tsx` use
  Clerk's `useAuth()` / `auth()` gate instead of a Supabase session.

### 2. Data model and RLS

- Keep `scripts/supabase/001_legacy_columns.sql` additive columns as-is; add a
  new idempotent `002_single_tenant_clerk.sql` that:
  - drops the four `clinic_scoped_*` policies created by `001`,
  - creates `clerk_authenticated_*_select` / `*_update` policies for
    `dental_studies` and `dental_images` with
    `TO authenticated USING (auth.role() = 'authenticated')` (plus `WITH CHECK`
    for UPDATE),
  - leaves `clinic_id` nullable and untouched,
  - enables RLS on both tables.
- Confirm live that a Clerk token is accepted as `authenticated` and that
  `auth.jwt() ->> 'sub'` is the Clerk user ID before relying on the policies.
  If Clerk's default token does not carry a usable `role`, adjust to the exact
  claim set verified live rather than guessing.
- Storage: keep the existing public `diamond_xrays` bucket; public reads need no
  browser-side token. No new bucket is created.

### 3. One-time reset (CLI, service role only)

- Add `scripts/supabase/reset-dental.ts` with `dryRun` defaulting to `true`.
- Steps: (1) fetch and write a timestamped local backup JSON of every
  `dental_studies` / `dental_images` row; (2) list and write every
  `diamond_xrays` object key; (3) delete those objects; (4) delete rows from
  `dental_images` then `dental_studies`; (5) print counts.
- Scope is strictly these two tables and this one bucket. Contacts, chat,
  calendar, inventory and every other Supabase table are untouched.
- No separate dental-annotation table exists in Diamond Link; annotations live
  in `dental_images.annotations_json`, which is cleared with the rows.

### 4. Importer against the full source tree

- Add a staging step that copies the read-only `Data\HData.db` and the full
  `Images\` tree (~2,424 JPEGs, ~0.74 GB) into a local `staging/` folder with
  the importer's expected `images/<PatientID>/<StudyID>/<file>` layout. Source
  files are read only; copies are MD5-verified.
- Remove `clinicId` from `ImportOptions`, `ImageDisplayContext` and
  `buildImageObjectPath`. Object keys become
  `<PatientID>/<StudyID>/<file>`, and `public_url` is derived from that path.
- `buildStudyUpsert` no longer sets `clinic_id`; unique reconciliation keys
  (`legacy_patient_id`, `legacy_study_id`, `legacy_image_id`) are unchanged.
- Preserve `annotations_json` on upsert (already implemented) — after the reset
  there are none, but re-runs stay safe.
- Run `dryRun: true` first, compare expected counts to the staged tree, then
  run for real. Expected outcome is roughly 238 studies / 1,761 published
  images, with skipped missing files and soft-deleted rows reported explicitly.

### 5. Viewer sync changes

- `sync.ts`: remove `.eq('clinic_id', clinicId)` from `fetchAllRows`, remove the
  `clinicId` argument from `pullMetadata`, and drop `filterStudiesForClinic` (or
  keep it as an unused pure helper only if tests still serve a purpose).
  `clinicId` can remain on the in-memory types as an empty string for now.
- `flushSync.ts` / annotation writes use the Clerk-token Supabase client.
- All viewer features (calibration, rulers, odontogram, TLocation grid, FMX
  layouts, retakes, dark/light parity) stay unchanged.

### 6. PWA

- Add `web/public/manifest.json` with name "DS Viewer" (Spanish copy where the
  rest of the suite uses Spanish), `display: standalone`, theme colour matching
  the app, and icons.
- Add `web/public/sw.js`, hand-rolled:
  - precache the app shell (`/`, `/sign-in`, `/manifest.json`, icon files) on
    install;
  - cache-first for same-origin static assets and navigation fallback to `/`;
  - **never** intercept Supabase Storage or REST URLs — the existing image LRU
    owns radiograph caching and Dexie owns metadata;
  - versioned cache name, delete old caches on activate, `skipWaiting` +
    `clients.claim` with a simple "update available" reload affordance.
- Register the service worker from a small client component in production only.
- Add `<link rel="manifest">`, `theme-color`, and iOS meta tags to the layout.

### 7. Subdomain / Vercel deployment

- New GitHub repo under `dentaldiamondhn-bit`, named **`ds-viewer`**, pushed
  from this branch once approved.
- New Vercel project with subdomain **`xray.dentaldiamondhn.com`** and the same
  Clerk instance.
- Web env vars: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`,
  `CLERK_SECRET_KEY`, `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_BUCKET=diamond_xrays`.
  The service-role key stays in CLI-only local env and is never deployed.
- Register the new subdomain in Clerk's allowed origins / multi-domain settings
  if the dashboard requires it; verify a signed-in Diamond Link session is
  recognised on the viewer subdomain.
- Embedding later stays possible because auth comes from Clerk and the viewer
  has no Supabase-Auth-specific state; an iframe/embedded mode can inject the token
  without redesigning data access.

## Verification

- `npm test` (all suites, Node built-ins only), `npx tsc --noEmit`, `npm run build`
  from `web/`.
- Importer tests updated for the path change; migrate tests cover `002`.
- Live, after reset: sign in on the viewer subdomain, confirm ~238 studies and
  the full image set, open an 18-image FMX, edit annotations on one radiograph,
  reload on a second device, confirm offline open of a cached study.
- Read-only checks before/after: row counts, bucket object count, RLS policies.

## Risks and accepted limitations

- Wiping Storage is destructive; the backup JSON protects metadata but not
  image bytes — the bytes remain on disk in the source tree, so they are
  recoverable by re-running the importer.
- Cross-subdomain Clerk cookie behaviour must be verified live; if the session
  is not shared, the local `/sign-in` still works as a fallback.
- Tooth/comment fields still do not round-trip to Supabase; only
  `annotations_json` does (documented MVP limitation).
- Capacitor/iOS packaging, native bridge, PWA push, and advanced filters remain
  out of scope for this pass.

## Approved scope notes

- The design is **approved**. Repo `ds-viewer`, subdomain
  `xray.dentaldiamondhn.com`.
- Single-tenant access ("any signed-in Clerk user in the instance can view the
  dental data") is acceptable for now, with **no per-user gating**. This is
  recorded as design documentation only: the app has not been run against live
  Clerk yet, so no user-level authorization layer is built in this pass.
- **No changes to the Diamond Link main app** are made as part of this work.
