# DS Viewer cockpit polish — short design

Date: 2026-11-26
Status: Approved — partner chose approaches 1(b) and 2(a).

## Intent

Two final fixes before the cockpit commits and the untracked spec/plan docs are
committed and `main` is pushed:

1. Local fixture mode must always show working radiograph thumbnails, even when
   the browser's IndexedDB mirror was previously populated by a Supabase run.
2. The cockpit's Odontogram panel must be compact enough to give the
   `Radiographs` viewport more vertical space.

## Goals

- On every local-fixture seed, every image row present in the fixture payload
  carries `publicUrl = /api/local-fixtures/image?path=<PatientID>/<StudyID>/<PatientID>-<StudyID>-<ImageID>.jpg`.
- Rows absent from the payload are removed from the local mirror.
- Locally saved comments, tooth selections and annotation edits on surviving
  rows are carried forward, as are `jpegs` and `pendingSync`.
- The cockpit Odontogram shows four labelled quadrants in a 2×2 grid —
  `Upper right` + `Upper left` on top, `Lower right` + `Lower left` below —
  with exactly one notation toggle pill in the panel header.

## Non-goals / anti-goals

- No change to Clerk, Supabase Auth, RLS, or the remote sync path.
- No clearing of `jpegs` or `pendingSync`.
- No change to the 33-character Universal `TLocation` storage format or to
  notation labels' display-only role.
- No new dependency, service worker change, or production auto-enabling of
  fixture mode.

## Constraints

- `web/` tests use Node's built-in runner, `.ts` files only, no third-party
  test packages; `npm test` must stay at 109 passing tests or grow intentionally.
- `npx tsc --noEmit` must pass.
- The source tree at `C:\opencode\DS Viewer` stays untouched.

## Approaches considered

### 1. Local mirror seeding

- **(a) Clear `patients`/`studies`/`images`, then reinsert.** Simple, but
  discards locally saved comments, tooth selections and annotation edits.
- **(b) Reconcile:** `bulkPut` every payload row (refreshing `publicUrl`),
  delete rows whose keys are absent from the payload, and merge existing
  `iComments`, `tLocationRaw`, `teethUniversal` and `annotations` into the
  reinserted image rows. **Chosen** — fixes stale URLs and stale rows without
  losing clinical edits.

### 2. Odontogram panel

- **(a) Reshape `OdontogramBar`** into a labelled 2×2 quadrant grid, keeping
  the single header toggle and existing commit wiring. **Chosen.**
- **(b) Reuse `Odontogram.tsx` in the cockpit with its own toggle hidden.**
  Rejected: more churn, different commit signature, and it would touch the
  legacy `/studies/[studyId]` page.

## Builder latitude

Exact Tailwind classes, small helper extraction, and test organisation are left
to the implementer, provided the behaviour and constraints above hold.
