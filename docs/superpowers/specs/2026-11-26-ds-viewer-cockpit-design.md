# DS Viewer Clinical Cockpit — Design

## Intent and why

`localhost:3000` currently opens an auth-gated, empty study index. The user wants the local developer to see the real DS Viewer workstation immediately, using the checked-in `fixtures/HData.db` and its 34 copied JPEGs, with no Supabase or Clerk credentials. The same route must remain the entry point in configured deployments, where data still arrives through Clerk → Supabase → Dexie.

## Goals

- `/` renders a four-pane clinical cockpit: toolbar, `Recent History` tree, odontogram + study grid, `ImageInfo` inspector.
- Local/offline dev boots from fixtures with zero setup; the nine studies with copied JPEGs are pinned and badged.
- Existing tested components and the offline-first Dexie/Sync architecture are reused, not replaced.
- All existing tests stay green; new tests cover fixture mapping, path safety and local seeding.

## Non-goals

- No live Supabase migration, reset or import; no new backend writes.
- No per-user clinic gating changes; RLS remains single-tenant Clerk `authenticated`.
- No new npm dependencies and no new service-worker library.
- The read-only source tree `C:\opencode\DS Viewer` is never touched.
- New Study, Edit Patient, Delete, Import, Export and Delete Image are rendered but disabled in local fixture mode with an explanatory tooltip; they are not wired to destructive operations.

## Constraints and decisions

- **Security first:** restore `web/.env.local.example` to its committed empty placeholders. The locally edited copy contains real credentials; never print or commit them.
- **Local mode (builder call):** active only when `NODE_ENV !== 'production'` and `NEXT_PUBLIC_SUPABASE_URL` is empty, or when `NEXT_PUBLIC_LOCAL_FIXTURES=1` is explicitly set in dev. Production never auto-enables fixtures. This keeps public deployments auth-gated even if misconfigured.
- In local mode middleware skips Clerk, `layout.tsx` omits `ClerkProvider` and `ClerkSupabaseBridge`, and `/` skips the sync effect. `/sign-in` redirects to `/` in local mode so no page renders Clerk UI without a provider.
- Fixture metadata is read from `fixtures/HData.db` with the existing `node:sqlite` reader. The image route serves only files under `fixtures/images`, rejects traversal and absolute paths, and returns `image/jpeg`.
- Stable IDs mirror the importer: `studyId = legacy-<PatientID>-<StudyID>`, `imageId = legacy-<PatientID>-<StudyID>-<ImageID>`.
- `publicUrl` for local rows points at `/api/local-fixtures/image?path=<encoded relative image path>`; rows with no copied JPEG keep `publicUrl: null` so `StudyGrid` shows `Image unavailable`.
- Nine fixture studies have at least one copied JPEG; they are badged `Fixture ready` and sorted above other studies in `Recent History`.
- `template.ini` contributes the four keys `TP_CARIES`, `TP_ABSCESS`, `TP_ROOTCANAL`, `TP_FILLING`; the `-- Insert` menu maps them to `Caries`, `Abscess`, `Root Canal`, `Filling` text snippets.
- Tooth storage stays the 33-character Universal `TLocation` codec. CH/Palmer, FDI and Universal are display notations only; 21-character deciduous strings remain verbatim and read-only.
- Seeding covers every non-deleted `HData.db` study/image row (~345 studies, ~2,229 images), not only the nine copied ones. Rows without a copied JPEG carry `publicUrl: null` and show `Image unavailable`; the nine fixture-backed studies are badged and pinned first.
- Seeding is a no-op when Dexie already contains studies or images: it neither clears nor merges with previously synced clinic data. This protects existing offline records; a clean checkout has an empty Dexie and seeds immediately.
- The editor opens as a full-screen overlay from the grid; the grid stays mounted behind it. Local-mode clinical edits (annotations, teeth, comments) commit to Dexie only and never create Supabase pending-sync work. Remote mode keeps the existing `queueAnnotationSave` path.
- `-- Insert` snippets append to the image `iComments` draft in the inspector and are enabled in local mode. The toolbar inventory is the twelve actions named in the request; destructive/backend actions are disabled in local mode with tooltips.
- Zero setup assumes a clean checkout: the CLI-only root `.env.local` is not read by Next, and `web/.env.local` does not exist. If a developer later supplies a Supabase URL there, `NEXT_PUBLIC_LOCAL_FIXTURES=1` restores local mode.
- Responsive breakpoint is Tailwind `lg` (1024px): below it the left and right panes become glassmorphic slide-over drawers.

## Approaches considered

1. **Runtime fixture API (selected):** Next route handlers read `HData.db` and stream the copied JPEGs; boot seeding fills Dexie. Zero setup and closest to the real data path.
2. **Generated public fixtures (rejected):** a predev script would emit JSON and copy JPEGs into `public/`. Simpler runtime but requires a generation step or duplicated committed bytes.

## Resulting structure

- `web/src/lib/ds-viewer/localMode.ts` — shared dev-mode predicate.
- `web/src/lib/ds-viewer/fixtureRows.ts` — pure row → `ClinicStudy`/`ClinicImage` mapping and fixture study pinning.
- `web/src/lib/ds-viewer/fixturePaths.ts` — pure, tested image-path validation.
- `web/src/app/api/local-fixtures/route.ts` and `image/route.ts` — fixture metadata and JPEG endpoints.
- `web/src/lib/ds-viewer/localFixtures.ts` — idempotent Dexie seed and comment write.
- `web/src/components/cockpit/*` — shell, toolbar, tree, odontogram bar, viewport, inspector, drawers, editor wrapper.
- `web/src/app/page.tsx` — server-mode switch; `AuthenticatedCockpit.tsx` keeps the existing Clerk token → `pullMetadata` sequence.

## What remains with the builder

Exact component styling, icon glyphs, copy and small state names are builder choices as long as the tested interfaces and the four-pane behavior hold. No unlisted dependency may be added.
