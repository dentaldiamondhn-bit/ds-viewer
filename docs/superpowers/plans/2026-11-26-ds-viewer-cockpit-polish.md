# DS Viewer cockpit polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make local fixture thumbnails always resolve, and compact the cockpit Odontogram into a labelled 2×2 quadrant grid.

**Architecture:** Reconcile the local Dexie mirror against the fixture payload on every local seed — upsert rows with fresh `publicUrl`, delete absent rows, carry forward clinical edits — then reshape the cockpit's `OdontogramBar` around a pure quadrant table so the layout is testable without a DOM.

**Tech Stack:** Next.js 15/React/TypeScript, Dexie, Tailwind, Node's built-in test runner.

**Spec:** `docs/superpowers/specs/2026-11-26-ds-viewer-cockpit-polish-design.md`

## Global Constraints

- Tests: Node built-ins only, `.ts` not `.tsx`, no third-party test packages.
- `npm test` from `web/` must pass; `npx tsc --noEmit` must exit 0.
- Local fixture mode only; production never auto-enables fixtures.
- `jpegs` and `pendingSync` tables must never be cleared by the seeder.
- 33-character Universal `TLocation` storage stays verbatim; notations are display-only.
- `C:\opencode\DS Viewer` (source tree with a space) is read-only.

## Review Focus

- Stale Supabase URL in a reused mirror → must be replaced by the local fixture URL.
- Rows left from a prior sync that are absent from the payload → must be deleted.
- Locally saved comments, tooth selections and annotations on surviving rows → must survive.
- `publicUrl: null` rows (missing JPEG) → must stay null, not be given a fake URL.
- Quadrant order/coverage → exactly the four labelled screen quadrants, 32 unique teeth, no duplicates.

---

### Task 1: Reconcile the local fixture mirror

**Files:**
- Modify: `web/src/lib/ds-viewer/localFixtures.ts`
- Modify: `web/src/lib/ds-viewer/localFixtures.test.ts`
- Modify: `web/src/components/cockpit/LocalCockpit.tsx`

**Interfaces:**
- Consumes: `LocalFixturePayload` (`fixtureRows.ts`), `ViewerDatabase` (`db.ts`), `ClinicImage` (`types.ts`).
- Produces: `seedLocalFixtures(db, payload): Promise<LocalSeedResult>` with `removed: number` added to the result; never skips.

- [ ] **Step 1: Extend the test fake with `toArray` and `bulkDelete`**

Add both methods to `fakeTable<T>` in `localFixtures.test.ts`; `bulkDelete(ids)` removes keys, `toArray()` returns clones.

- [ ] **Step 2: Write failing tests**

Replace the old "second seed is skipped" assertion with tests proving:
- a second seed with a stale `publicUrl` on an existing fixture row ends with the payload URL and `removed === 0`;
- a row whose `imageId` is absent from the payload is deleted, as are absent study and patient rows, while `jpegs`/`pendingSync` counts stay unchanged;
- `iComments`, `tLocationRaw`, `teethUniversal`, `dentition` and `annotations` on an existing row survive the reconcile;
- a payload image with `publicUrl: null` stays null.

- [ ] **Step 3: Verify the tests fail**

Run: `npm test -- --test-name-pattern="seed"`. Expected: failures.

- [ ] **Step 4: Implement the reconcile**

In `localFixtures.ts`, read existing images/studies/patients, merge only the five edit fields from matching existing image rows, `bulkPut` all payload rows, `bulkDelete` keys absent from the payload, all inside the existing `db.transaction`, and return `{ studies, images, fixtureStudyIds, skipped: false, removed }`.

- [ ] **Step 5: Update the status line**

In `LocalCockpit.tsx`, show one message `Loaded ${result.studies} studies and ${result.images} images from local fixtures (${result.removed} stale rows removed)`.

- [ ] **Step 6: Verify and commit**

Run `npm test` (all pass) and `npx tsc --noEmit` (exit 0), then commit.

---

### Task 2: Compact 2×2 odontogram grid

**Files:**
- Create: `web/src/components/cockpit/odontogramQuadrants.ts`
- Create: `web/src/components/cockpit/odontogramQuadrants.test.ts`
- Modify: `web/src/components/cockpit/OdontogramBar.tsx`
- Modify: `web/package.json`

**Interfaces:**
- Consumes: `PERMANENT_SLOTS` from `tlocation.ts`, `displayTeeth` from `Odontogram.teeth.ts`.
- Produces: `ODONTOGRAM_QUADRANTS: readonly { id, label, teeth }[]` with labels `Upper right`, `Upper left`, `Lower right`, `Lower left` and teeth from `PERMANENT_SLOTS` slices 1–8, 9–16, 17–24, 25–32.

- [ ] **Step 1: Write the failing quadrant test**

Assert the four labels in that order, 32 unique teeth overall, and that every tooth's index in `PERMANENT_SLOTS` matches its slice (no reordering by the UI).

- [ ] **Step 2: Verify it fails**

Run: `npm test -- --test-name-pattern="quadrant"`. Expected: module-not-found.

- [ ] **Step 3: Create the quadrant table**

Add `odontogramQuadrants.ts` using the four `PERMANENT_SLOTS` slices above and add its test to the `web/package.json` test script.

- [ ] **Step 4: Reshape `OdontogramBar`**

Keep the single header `CH / FDI / Universal` pill and dentition select. Replace the four stacked rows, R/L markers and occlusal divider with `grid grid-cols-2 gap-2` of labelled quadrants, each a `grid-cols-4 gap-1` of compact 7-unit-height tooth buttons. Preserve `aria-label`, `aria-pressed`, labels and `toggle()` semantics.

- [ ] **Step 5: Verify and commit**

Run `npm test`, `npx tsc --noEmit`, then commit.

---

### Task 3: Docs, push and final verification

**Files:**
- Commit: `docs/superpowers/specs/2026-11-26-ds-viewer-cockpit-design.md`, `docs/superpowers/plans/2026-11-26-ds-viewer-cockpit.md`, the new polish spec and this plan.

- [ ] **Step 1: Full verification**

Run `npm test`, `npx tsc --noEmit`, and a browser check that the cockpit still renders four panels, the fixture URL loads, and the odontogram shows exactly one notation toggle.

- [ ] **Step 2: Commit the docs and push**

Commit the four docs together, verify `git status`, then `git push origin main`.
