# DS Viewer — subdomain deployment checklist

Date: 2026-11-22 · Branch: `web-viewer-mvp` · Spec: `docs/superpowers/specs/2026-11-22-ds-viewer-clerk-pwa-design.md`

This is a manual, repeatable checklist. Nothing here has been deployed from this
workspace: the GitHub repository, Vercel project, DNS, Clerk dashboard and live
Supabase data changes all require credentials and explicit approval. No changes
are made to the Diamond Link main app.

## Fixed target and auth contract

- GitHub repository: **`dentaldiamondhn-bit/ds-viewer`** (new, separate from Diamond Link).
- Vercel project: new project importing that repository, with domain
  **`xray.dentaldiamondhn.com`**.
- Authentication: the **shared Diamond Link Clerk instance**. DS Viewer has its
  own `/sign-in` route and accepts a session already established with a sibling
  app; the local route remains the fallback if the cookie is not shared.
- **No Supabase Auth user is needed.** The browser sends a Clerk session token
  to Supabase through the dental-only client. **No per-user gating is
  implemented**: any signed-in Clerk user in the instance can read/update the
  dental data (single-tenant by design).
- **Storage bucket is a hard contract.** The viewer and the importer hardcode
  `diamond_xrays` through the shared `STORAGE_BUCKET` constant, and the reset CLI
  rejects any `SUPABASE_BUCKET` value other than exactly `diamond_xrays`. A
  different value makes reset/count checks diverge from what viewer and importer
  actually use; do not rename the bucket in this rollout.
- The service-role key stays **CLI-only** for reset/import. It is never set in
  Vercel, `web/`, or any browser bundle. There is no
  `NEXT_PUBLIC_CLERK_SECRET_KEY` variable; the Clerk secret is server-only.

## 1. GitHub

1. In GitHub (credentialed manual step), create the repository
   `dentaldiamondhn-bit/ds-viewer`. Do not add a README or licence that would
   require a merge before the first push.
2. Push this branch from the worktree root (skip the `remote add` if `origin` is
   already configured):

   ```powershell
   git remote add origin https://github.com/dentaldiamondhn-bit/ds-viewer.git
   git push -u origin web-viewer-mvp
   ```

No repository was created and no push was performed in this workspace.

## 2. Vercel and DNS

1. Create a new Vercel project and import `dentaldiamondhn-bit/ds-viewer`.
2. Build settings: framework **Next.js**, **Root Directory `web`**, build command
   `npm run build` (default output `.next`). The repository is a monorepo-style
   layout; leaving Root Directory at the repo root would fail.
3. Add the domain **`xray.dentaldiamondhn.com`** to the project. Point that
   subdomain at the Vercel-assigned target in DNS (manual, credentialed step;
   not performed here). Wait for the certificate/domain verification to finish.
4. Set the environment variables below for Production (and Preview if desired),
   then redeploy so they are baked into the build:

   | Variable | Scope | Value / purpose |
   |---|---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | public | Supabase project URL used by the viewer |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public | Supabase anon key; RLS still applies |
   | `SUPABASE_BUCKET` | public contract | `diamond_xrays` — keep identical to the CLI reset/import bucket |
   | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | public | Shared Clerk instance publishable key |
   | `CLERK_SECRET_KEY` | **server/edge only** | Shared Clerk instance secret key; never prefix with `NEXT_PUBLIC_` |

   Set each value in the Vercel dashboard from the organisation's credential
   store. Do not paste keys into tickets, logs, screenshots or this repository.
    `SUPABASE_BUCKET` must be exactly `diamond_xrays`: the viewer/importer use
    that literal via the shared constant and the reset CLI fails fast otherwise.
   **`SUPABASE_SERVICE_ROLE_KEY` must not be added to Vercel.** For CLI
   operations it lives in the gitignored root `.env.local` together with
   `SUPABASE_URL`, `SUPABASE_BUCKET` and a required `BACKUP_DIR` for live resets.

## 3. Clerk

1. Use the existing Diamond Link Clerk instance; do not create a second one and
   do not modify the Diamond Link main app. Only register the viewer subdomain
   in the shared Clerk dashboard if step 2 below requires it.
2. If the Clerk dashboard requires it, register `https://xray.dentaldiamondhn.com`
   in Allowed Origins / multi-domain settings so the shared session cookie is
   accepted (manual, credentialed step).
3. Open `https://xray.dentaldiamondhn.com/sign-in` and sign in with a Diamond
   Link account. Then open a sibling app and return to the subdomain to confirm
   the session is recognised without a second login. If it is not, the local
   `/sign-in` remains the supported fallback — report it, but do not add
   per-user gating or Supabase Auth as a workaround.

## 4. Supabase prerequisites and live RLS check

1. Ensure the existing `diamond_xrays` bucket is public and allows browser CORS.
   No new bucket is created.
2. Apply `scripts/supabase/001_legacy_columns.sql` if it has not been applied,
   then `scripts/supabase/002_single_tenant_clerk.sql` (both idempotent). Migration
   `002` enables RLS on `dental_studies` and `dental_images`, drops the old
   `clinic_scoped_*` policies, and creates the `clerk_authenticated_*` SELECT/UPDATE
   policies. `clinic_id` stays nullable and unused. No Supabase Auth user or
   `app_metadata.clinic_id` is required.
3. **Live RLS check (blocking; run at §5 step 7, after the importer has populated
   rows).** Do not run it before the reset/import: an empty table would return
   0 rows even with correct policies. While signed in on the subdomain *after*
   §5 step 6, take a fresh Clerk session token from that browser session and
   issue a direct REST request with `select=id` against `dental_studies`, for
   example from DevTools with the three placeholders filled locally (never
   committed or pasted anywhere):

   ```js
   await fetch(`${SUPABASE_URL}/rest/v1/dental_studies?select=id`, {
     headers: {
       apikey: ANON_KEY,
       Authorization: `Bearer ${CLERK_SESSION_TOKEN}`,
       Prefer: 'count=exact',
       Range: '0-0',
     },
   }).then(async r => ({
     status: r.status,
     contentRange: r.headers.get('content-range'),
     rows: await r.json(),
   }));
   ```

   The response **must return rows**, proving the Clerk token is accepted as
   `authenticated` by RLS. **If it returns 0 rows or 401, stop before step 8,
   final verification and any production use**; inspect the policies, RLS
   enablement and Clerk JWT claim configuration first. Do not substitute the
   service-role key to make this check pass; that would bypass the very policy
   being tested.

## 5. One-time data rollout

Follow the ordered steps and read-only count queries in `HANDOFF.md`:

1. stage the read-only source tree,
2. migrate 001 (if needed) and 002,
3. reset dry run,
4. reset live,
5. importer dry run,
6. importer live,
7. sign in on the subdomain and run the §4.3 RLS check (blocking),
8. verify counts and an 18-image FMX,
9. test on a second device and offline.

The live reset and importer modify Supabase and need explicit go-ahead; the
backup written by the reset protects metadata, and image bytes remain
recoverable from the read-only source tree by re-running the importer.

## 6. Production-readiness gate

Do not call the rollout complete until all of these have been observed manually
in a browser on `xray.dentaldiamondhn.com`:

- `select=id` with the Clerk token returns rows (§4.3, run at §5 step 7); row and object
  counts match the staged source, and a known 18-image FMX renders all images.
- An annotation edit on one radiograph survives reload (`annotations_json` is
  the only round-tripped annotation payload).
- The app installs/updates as a PWA, opens on a second device, and a cached study
  opens while offline. The service worker caches the shell only; Supabase REST
  and Storage traffic stay untouched.
- Dark/light theme and Diamond Link deep links still work.

This workspace verified deterministic code only: `npm test` (71 passing),
`npx tsc --noEmit` (clean), `npm run build` (five routes), and the root script
suite (15 passing). No live Supabase, Clerk, Vercel, DNS or browser E2E check
was executed here.
