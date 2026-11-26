# DS Viewer cockpit viewport scroll — short design

Date: 2026-11-26
Status: Approved by partner.

## Intent

On desktop (`lg`, >= 1024px), scrolling the long patient list must not scroll the
odontogram, radiographs, or `ImageInfo` inspector out of view. Each pane needs
its own scroll region inside a viewport-height workstation. Mobile/tablet keeps
normal page flow because it uses drawers.

## Goals

- Desktop shell is `lg:h-dvh lg:flex lg:flex-col lg:overflow-hidden`.
- Toolbar is pinned with `shrink-0`; the three-column workspace fills remaining
  height with `lg:min-h-0 lg:flex-1`.
- Left sidebar is `lg:h-full lg:flex lg:flex-col lg:min-h-0`; its header and
  search input are pinned; its patient/study tree scrolls independently.
- Center column pins the odontogram with `shrink-0`; the `Radiographs` card
  flexes and scrolls independently.
- Right sidebar is `lg:h-full lg:overflow-y-auto`.
- Below `lg`, layout remains the current document-flow + drawers experience.

## Non-goals / anti-goals

- No new dependencies, component library, or CSS framework changes.
- No change to selection, search, pinning, annotation, or sync behaviour.
- No change to drawer contents or mobile layout.

## Constraints

- Existing stack: Next.js 15, React, TypeScript, Tailwind.
- Tests use Node built-ins only, `.ts` files only, and no third-party test
  packages.
- `npm test` and `npx tsc --noEmit` must pass.
- `C:\opencode\DS Viewer` remains untouched.

## Approaches considered

- **Direct responsive utility edits on the existing components (chosen).**
  Minimal diff, preserves component boundaries, easiest to verify with class
  contract tests.
- **New shared CSS layout class or grid-area abstraction.** More indirection
  than this change warrants and would obscure which pane owns which scroll.
- **`position: sticky` panes.** Would not give independent scroll containers and
  could conflict with the toolbar and drawer layers.

## Builder latitude

Exact placement of `lg:` prefixes and small wrapper elements is left to the
implementer, provided the scroll ownership and mobile flow above hold.
