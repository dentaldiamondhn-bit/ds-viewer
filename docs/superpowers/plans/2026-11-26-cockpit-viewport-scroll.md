# DS Viewer cockpit viewport scroll Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lock the desktop cockpit to the viewport and give the history tree, radiographs, and inspector independent scroll regions while preserving mobile flow.

**Architecture:** Export the scroll-owning Tailwind class strings from one cockpit module so they can be pinned by Node tests, then apply those constants in the existing components. Add an optional `className` override to `StudyGrid` so the cockpit radiograph card can flex and scroll without changing the legacy study page.

**Tech Stack:** Next.js 15, React 19, TypeScript, Tailwind 3.4, Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-11-26-cockpit-viewport-scroll-design.md`

## Global Constraints

- Tests: Node built-ins only, `.ts` files only, no third-party test packages.
- `npm test` and `npx tsc --noEmit` from `web/` must pass.
- Desktop breakpoint is Tailwind `lg` (>= 1024px).
- Below `lg`, normal document flow and drawer navigation must remain unchanged.
- `C:\opencode\DS Viewer` is read-only.

## Review Focus

- Browser page scroll on desktop after scrolling the long history tree → the odontogram, radiographs, and inspector must stay in view.
- 18- or 20-slot study → only the radiograph card scrolls.
- Long clinical notes → only the right inspector scrolls.
- Narrow viewport (< 1024px) → no unprefixed `h-dvh` or `overflow-hidden` on the shell.
- Legacy `/studies/[studyId]` page → `StudyGrid` default classes unchanged unless the cockpit passes an override.

---

### Task 1: Define and test cockpit scroll class contracts

**Files:**
- Create: `web/src/components/cockpit/layoutClasses.ts`
- Create: `web/src/components/cockpit/layoutClasses.test.ts`
- Modify: `web/package.json`

**Interfaces:**
- Produces: exported string constants `COCKPIT_SHELL_CLASSES`, `COCKPIT_INNER_CLASSES`, `COCKPIT_TOOLBAR_CLASSES`, `COCKPIT_WORKSPACE_CLASSES`, `HISTORY_CARD_CLASSES`, `HISTORY_HEADER_CLASSES`, `HISTORY_SEARCH_CLASSES`, `HISTORY_LIST_CLASSES`, `WORKSTATION_CLASSES`, `ODONTOGRAM_CLASSES`, `STUDY_VIEWPORT_EMPTY_CLASSES`, `STUDY_VIEWPORT_CLASSES`, `RADIOGRAPH_CARD_CLASSES`, `INSPECTOR_CLASSES`.

- [ ] **Step 1: Write the failing class-contract test**

In `layoutClasses.test.ts`, use a local `assertClasses(actual, required, forbidden = [])` helper that splits on whitespace. Assert:
- shell: required `min-h-screen`, `lg:h-dvh`, `lg:flex`, `lg:flex-col`, `lg:overflow-hidden`; forbidden bare `h-dvh`, bare `overflow-hidden`.
- inner/workspace: inner requires `lg:h-full`, `lg:min-h-0`; toolbar requires `shrink-0`; workspace requires `lg:flex-1`, `lg:min-h-0`.
- history: card requires `lg:h-full`, `lg:flex`, `lg:flex-col`, `lg:min-h-0`; header and search require `shrink-0`; list requires `flex-1`, `min-h-0`, `overflow-y-auto`.
- center: odontogram requires `shrink-0`; viewport requires `lg:min-h-0`; radiograph card requires `lg:min-h-0`, `lg:flex-1`, `lg:overflow-y-auto`.
- inspector: requires `lg:h-full`, `lg:overflow-y-auto`; forbids bare `h-full`, bare `overflow-y-auto`.

- [ ] **Step 2: Verify the test fails**

Run: `node --test src/components/cockpit/layoutClasses.test.ts`
Expected: module-not-found.

- [ ] **Step 3: Create the constants**

Add `layoutClasses.ts` with the required/forbidden classes above, preserving existing visual tokens (`ds-glass`, padding, radii, grid template). Add the test file to the `web/package.json` `test` script next to `odontogramQuadrants.test.ts`.

- [ ] **Step 4: Verify the test passes**

Run: `npm test -- --test-name-pattern="scroll class contracts"`. Expected: PASS.

- [ ] **Step 5: Commit**

Commit `layoutClasses.ts`, its test, and `package.json`.

---

### Task 2: Apply the class contracts in the cockpit components

**Files:**
- Modify: `web/src/components/cockpit/Cockpit.tsx`
- Modify: `web/src/components/cockpit/PatientStudyTree.tsx`
- Modify: `web/src/components/cockpit/OdontogramBar.tsx`
- Modify: `web/src/components/cockpit/StudyViewport.tsx`
- Modify: `web/src/components/cockpit/ImageInspector.tsx`
- Modify: `web/src/components/fmx/StudyGrid.tsx`

**Interfaces:**
- Consumes: all constants from Task 1.
- Produces: `StudyGridProps.className?: string`, defaulting to `ds-glass rounded-2xl p-5 sm:p-6`.

- [ ] **Step 1: Use shell constants in `Cockpit.tsx`**

Apply `COCKPIT_SHELL_CLASSES` to `<main>`, `COCKPIT_INNER_CLASSES` to the inner wrapper, `COCKPIT_TOOLBAR_CLASSES` to a wrapping `<div>` around `<Toolbar>` and the `lg:hidden` drawer buttons, and `COCKPIT_WORKSPACE_CLASSES` to the three-column grid.

- [ ] **Step 2: Use history constants in `PatientStudyTree.tsx`**

Apply `HISTORY_CARD_CLASSES`, `HISTORY_HEADER_CLASSES`, `HISTORY_SEARCH_CLASSES`, and `HISTORY_LIST_CLASSES` to the existing card, header row, search input, and tree list. Do not change tree behaviour.

- [ ] **Step 3: Pin the odontogram and flex the center column**

Apply `ODONTOGRAM_CLASSES` to the odontogram section. In `StudyViewport.tsx`, apply `STUDY_VIEWPORT_EMPTY_CLASSES` to the empty section and `STUDY_VIEWPORT_CLASSES` to the normal section; pass `RADIOGRAPH_CARD_CLASSES` through the new `className` prop.

- [ ] **Step 4: Let the inspector scroll**

Apply `INSPECTOR_CLASSES` to the `ImageInfo` section.

- [ ] **Step 5: Add the `StudyGrid` override**

Add `className?: string` to `StudyGridProps`, default it in the component signature, and use it as the card's `className`. Verify `/studies/[studyId]` still renders the default class string.

- [ ] **Step 6: Verify and commit**

Run `npm test` and `npx tsc --noEmit`. Then commit.

---

### Task 3: Browser verification, docs and push

**Files:**
- Commit: `docs/superpowers/specs/2026-11-26-cockpit-viewport-scroll-design.md` and this plan.

- [ ] **Step 1: Browser verification**

At a desktop viewport, confirm `document.scrollingElement.scrollHeight === innerHeight`, the shell has `lg:h-dvh` computed height, the history list is scrollable, the radiograph card is the center scroll region, and the inspector scrolls independently. At a narrow viewport, confirm document flow still works and drawer buttons are visible.

- [ ] **Step 2: Final checks and push**

Run `npm test`, `npx tsc --noEmit`, and `npm run build`. Commit the spec and plan, then `git push origin main`. Report the pushed commit hash.
