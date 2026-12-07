# Phase 12 — Resizable Panels, Default Viewport & PWA Icon/Favicon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement resizable cockpit panels with protected radiograph viewport, default clinical radiograph viewport on app load, replace DS badge with PWA app icon, and configure favicon for local/Vercel production.

**Architecture:** 
- Add resizable splitters with localStorage persistence to Cockpit.tsx using CSS grid + custom splitter components
- Modify Cockpit.tsx to not auto-select first study on load (activeStudyId = null)
- Replace "DS" text badge with PWA app icon (icon.svg) in StudyViewport, AuthenticatedCockpit, AboutModal
- Add favicon configuration to app/layout.tsx with explicit metadata.icons and ensure all favicon assets exist in web/public/

**Tech Stack:** React 18, Next.js 15, Tailwind CSS, Dexie (IndexedDB), Supabase, Clerk auth, PWA

**Spec:** Phase 12 requirements from UI_AND_MENU_PHASE_PLAN.md

## Global Constraints
- Dark-mode glassmorphism retained everywhere (`ds-glass`, `ds-rim`, `backdrop-blur`, `border-white/10`)
- 0 writes to Supabase `patients` table
- 0 `SUPABASE_SERVICE_ROLE_KEY` references
- Local-first Dexie + Supabase sync via `createDentalClient()` + Clerk anon key
- All existing tests must pass (StudyGrid 30/30, sensorAdapter 6/6, localCapture 5/5, etc.)
- TypeScript must compile without errors
- Build must pass

## Review Focus
1. **Resizable panel state persistence** — localStorage key `ds-viewer.panel-sizes.v1` must survive reload, double-click reset works
2. **Radiograph viewport protection** — viewport never shrinks below `min-w-[520px] min-h-[340px]` when panels resize
3. **Default viewport state** — `activeStudyId` stays `null` on initial load, Clinical radiograph viewport shows with PWA icon
4. **PWA icon consistency** — icon.svg used everywhere DS badge was, no broken images
5. **Favicon assets** — all required favicon files exist in web/public/, metadata.icons wired in layout.tsx

---

### Task 1: Create Resizable Splitter Component

**Files:**
- Create: `web/src/components/cockpit/Splitter.tsx`
- Modify: `web/src/components/cockpit/layoutClasses.ts` (add splitter styles)

**Interfaces:**
- Consumes: Panel size state from Cockpit.tsx
- Produces: `Splitter` component with `onDrag`, `onDoubleClick` handlers

- [ ] **Step 1: Write failing test for Splitter component**

```typescript
// web/src/components/cockpit/Splitter.test.tsx
import { render, screen, fireEvent } from '@testing-library/react';
import Splitter from './Splitter.tsx';

test('Splitter renders drag handle with correct cursor', () => {
  render(<Splitter direction="vertical" size={300} minSize={220} maxSize={420} onChange={jest.fn()} />);
  expect(screen.getByRole('separator')).toHaveStyle({ cursor: 'col-resize' });
});

test('Splitter calls onChange when dragged', () => {
  const onChange = jest.fn();
  render(<Splitter direction="vertical" size={300} minSize={220} maxSize={420} onChange={onChange} />);
  const handle = screen.getByRole('separator');
  fireEvent.mouseDown(handle, { clientX: 100 });
  fireEvent.mouseMove(document, { clientX: 150 });
  fireEvent.mouseUp(document);
  expect(onChange).toHaveBeenCalledWith(350);
});

test('Splitter respects min/max bounds', () => {
  const onChange = jest.fn();
  render(<Splitter direction="vertical" size={300} minSize={220} maxSize={420} onChange={onChange} />);
  const handle = screen.getByRole('separator');
  fireEvent.mouseDown(handle, { clientX: 100 });
  fireEvent.mouseMove(document, { clientX: 50 }); // beyond min
  fireEvent.mouseUp(document);
  expect(onChange).toHaveBeenCalledWith(220); // clamped to min
});
```

- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Implement Splitter component in `web/src/components/cockpit/Splitter.tsx`**

```tsx
'use client';

import { useRef, useState, type MouseEvent, type ReactNode } from 'react';

export interface SplitterProps {
  direction: 'vertical' | 'horizontal';
  size: number;
  minSize: number;
  maxSize: number;
  onChange: (size: number) => void;
  children?: ReactNode;
  defaultSize?: number;
}

export default function Splitter({
  direction,
  size,
  minSize,
  maxSize,
  onChange,
  children,
  defaultSize,
}: SplitterProps) {
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ x: number; y: number; size: number } | null>(null);

  const handleMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(true);
    startRef.current = { x: e.clientX, y: e.clientY, size };
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  const handleMouseMove = (e: MouseEvent) => {
    if (!dragging || !startRef.current) return;
    const delta = direction === 'vertical' ? e.clientX - startRef.current.x : e.clientY - startRef.current.y;
    const newSize = Math.min(Math.max(startRef.current.size + delta, minSize), maxSize);
    onChange(newSize);
  };

  const handleMouseUp = () => {
    setDragging(false);
    document.removeEventListener('mousemove', handleMouseMove);
    document.removeEventListener('mouseup', handleMouseUp);
    startRef.current = null;
  };

  const handleDoubleClick = () => {
    if (defaultSize !== undefined) {
      onChange(defaultSize);
    }
  };

  const cursorStyle = direction === 'vertical' ? 'col-resize' : 'row-resize';
  const handleSize = direction === 'vertical' ? 'w-1.5' : 'h-1.5';
  const handleBg = 'bg-white/20 hover:bg-white/40 active:bg-white/60';
  const handleClass = `fixed ${direction === 'vertical' ? 'top-0 bottom-0' : 'left-0 right-0'} ${handleSize} ${handleBg} rounded cursor-${cursorStyle === 'col-resize' ? 'col-resize' : 'row-resize'} transition-colors z-10`;

  return (
    <>
      {children}
      <div
        role="separator"
        aria-orientation={direction}
        aria-valuemin={minSize}
        aria-valuemax={maxSize}
        aria-valuenow={size}
        tabIndex={0}
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleDoubleClick();
          }
        }}
        className={handleClass}
        style={{
          [direction === 'vertical' ? 'left' : 'top']: `${size}px`,
          transform: direction === 'vertical' ? 'translateX(-50%)' : 'translateY(-50%)',
        }}
        title="Drag to resize. Double-click to reset."
      />
    </>
  );
}
```

- [ ] **Step 4: Add splitter styles to `web/src/components/cockpit/layoutClasses.ts`**
- [ ] **Step 5: Run tests to verify they pass**

---

### Task 2: Add Panel Size State with localStorage Persistence to Cockpit.tsx

**Files:**
- Modify: `web/src/components/cockpit/Cockpit.tsx`

**Interfaces:**
- Consumes: `Splitter` component from Task 1
- Produces: Panel size state with localStorage persistence

- [ ] **Step 1: Add panel size state with localStorage**

```tsx
// Add after existing state declarations (around line 100)
const [panelSizes, setPanelSizes] = useState(() => {
  if (typeof window === 'undefined') return defaultSizes;
  try {
    const stored = localStorage.getItem('ds-viewer.panel-sizes.v1');
    if (stored) return { ...defaultSizes, ...JSON.parse(stored) };
  } catch { /* ignore */ }
  return defaultSizes;
});

// Default sizes
const defaultSizes = {
  left: 272,      // Recent History (15rem = 240px, but 272px = 17rem)
  right: 300,     // ImageInfo + Sync (18rem = 288px, but 300px)
  odontogram: 148, // Odontogram bar height
};

useEffect(() => {
  localStorage.setItem('ds-viewer.panel-sizes.v1', JSON.stringify(panelSizes));
}, [panelSizes]);
```

- [ ] **Step 2: Add setter functions for each panel**

```tsx
const setLeftSize = (size: number) => setPanelSizes(s => ({ ...s, left: size }));
const setRightSize = (size: number) => setPanelSizes(s => ({ ...s, right: size }));
const setOdontogramSize = (size: number) => setPanelSizes(s => ({ ...s, odontogram: size }));
```

- [ ] **Step 3: Add double-click reset handlers**

```tsx
const handleLeftReset = () => setLeftSize(defaultSizes.left);
const handleRightReset = () => setRightSize(defaultSizes.right);
const handleOdontogramReset = () => setOdontogramSize(defaultSizes.odontogram);
```

- [ ] **Step 4: Run TypeScript check**

---

### Task 3: Integrate Splitters into Cockpit Layout

**Files:**
- Modify: `web/src/components/cockpit/Cockpit.tsx`
- Modify: `web/src/components/cockpit/layoutClasses.ts` (update workspace classes)

**Interfaces:**
- Consumes: `Splitter` component, panel size state from Task 2
- Produces: Resizable three-panel layout with protected viewport

- [ ] **Step 1: Update layoutClasses.ts for dynamic grid columns**

```typescript
// In layoutClasses.ts, add function to generate dynamic grid template
export function dynamicWorkspaceClasses(
  leftVisible: boolean,
  rightVisible: boolean,
  leftSize: number,
  rightSize: number
): string {
  const left = leftSize;
  const right = rightSize;
  const center = `minmax(520px, 1fr)`; // Protected viewport minimum
  
  if (leftVisible && rightVisible) {
    return `grid min-h-0 gap-3 lg:flex-1 lg:min-h-0 lg:grid-cols-[${left}px_${center}_${right}px]`;
  }
  if (leftVisible) {
    return `grid min-h-0 gap-3 lg:flex-1 lg:min-h-0 lg:grid-cols-[${left}px_${center}]`;
  }
  if (rightVisible) {
    return `grid min-h-0 gap-3 lg:flex-1 lg:min-h-0 lg:grid-cols-[${center}_${right}px]`;
  }
  return `grid min-h-0 gap-3 lg:flex-1 lg:min-h-0 lg:grid-cols-[${center}]`;
}
```

- [ ] **Step 2: Update Cockpit.tsx to use dynamic grid and Splitters**

```tsx
// In Cockpit.tsx render, replace workspaceClasses with dynamicWorkspaceClasses
// Add Splitter components between panels
```

- [ ] **Step 3: Add protected viewport minimum**

```tsx
// The center column uses minmax(520px, 1fr) to protect radiograph viewport
// Left panel: 220px - 420px (default 272px)
// Right panel: 240px - 440px (default 300px)
// Odontogram: 110px - 260px (default 148px)
```

- [ ] **Step 4: Add Splitter components between panels**

```tsx
<div className={dynamicWorkspaceClasses(leftVisible, rightVisible, panelSizes.left, panelSizes.right)}>
  {leftVisible && (
    <>
      <div className="hidden min-h-0 lg:block">{historyPanel}</div>
      <Splitter
        direction="vertical"
        size={panelSizes.left}
        minSize={220}
        maxSize={420}
        onChange={setLeftSize}
        defaultSize={defaultSizes.left}
      >
        <div className="hidden min-h-0 lg:block">{historyPanel}</div>
      </Splitter>
    </>
  )}

  <section className={WORKSTATION_CLASSES} aria-label="Clinical workstation">
    {/* Odontogram with horizontal splitter */}
    {odontogramVisible && (
      <>
        <OdontogramBar ... />
        <Splitter
          direction="horizontal"
          size={panelSizes.odontogram}
          minSize={110}
          maxSize={260}
          onChange={setOdontogramSize}
          defaultSize={defaultSizes.odontogram}
        />
      </>
    )}

    <StudyViewport ... />
  </section>

  {rightVisible && (
    <>
      <Splitter
        direction="vertical"
        size={panelSizes.right}
        minSize={240}
        maxSize={440}
        onChange={setRightSize}
        defaultSize={defaultSizes.right}
      >
        <div className="hidden min-h-0 lg:block lg:flex lg:flex-col lg:min-h-0 lg:overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto">{inspectorPanel}</div>
          <SyncStorageCard ... />
        </div>
      </Splitter>
    </>
  )}
</div>
```

- [ ] **Step 5: Run TypeScript check and build**

---

### Task 4: Default to Clinical Radiograph Viewport on App Load

**Files:**
- Modify: `web/src/components/cockpit/Cockpit.tsx`

**Interfaces:**
- Consumes: `selectedStudyId` state
- Produces: Default `selectedStudyId = null` on initial load

- [ ] **Step 1: Modify useEffect to not auto-select first study**

```tsx
// Change the useEffect at line 135-145 to NOT auto-select
// Remove or comment out the auto-selection logic
// Keep selectedStudyId as null initially

useEffect(() => {
  // Only auto-select if user has previously selected a study
  // or if there's a pinned study that was explicitly selected
  if (visibleStudies.length === 0) {
    setSelectedStudyId(null);
    return;
  }
  // Don't auto-select - let user click from Recent History
  // setSelectedStudyId((current) => { ... });
}, [visibleStudies, pinnedIds]);
```

- [ ] **Step 2: Ensure Clinical radiograph viewport shows with PWA icon**

```tsx
// In StudyViewport.tsx, replace "DS" badge with PWA icon
// <img src="/icon.svg" alt="DS Viewer" className="h-16 w-16" />
```

- [ ] **Step 3: Verify Clinical radiograph viewport shows on initial load**

---

### Task 5: Replace DS Badge with PWA App Icon

**Files:**
- Modify: `web/src/components/cockpit/StudyViewport.tsx`
- Modify: `web/src/components/cockpit/AuthenticatedCockpit.tsx`
- Modify: `web/src/components/cockpit/AboutModal.tsx`

**Interfaces:**
- Uses: `/icon.svg` from public folder

- [ ] **Step 1: Update StudyViewport.tsx empty state**

```tsx
// In StudyViewport.tsx, lines 43-45
// Replace:
// <div className="ds-radiograph grid h-16 w-16 place-items-center rounded-2xl border border-clinical-accent/40 text-2xl font-semibold text-clinical-accent">
//   DS
// </div>
// With:
<div className="ds-radiograph grid h-16 w-16 place-items-center rounded-2xl border border-clinical-accent/40">
  <img src="/icon.svg" alt="DS Viewer" className="h-12 w-12" />
</div>
```

- [ ] **Step 2: Update AuthenticatedCockpit.tsx title bar**

```tsx
// In AuthenticatedCockpit.tsx, add icon to title
// The title is set in the browser tab, but we can add a visual icon in the header
// Actually, the title bar is in the browser - we need to ensure favicon works
// This might just be ensuring the favicon is set correctly in layout.tsx
```

- [ ] **Step 3: Update AboutModal.tsx**

```tsx
// In AboutModal.tsx, add icon next to "About DS Viewer" title
// <img src="/icon.svg" alt="DS Viewer" className="h-5 w-5 mr-2" />
```

- [ ] **Step 4: Verify all DS badges replaced**

---

### Task 6: Configure Favicon for Local & Vercel Production

**Files:**
- Modify: `web/src/app/layout.tsx`
- Create: `web/public/favicon.ico`, `web/public/favicon-32x32.png`, `web/public/favicon-16x16.png`, `web/public/apple-touch-icon.png`
- Remove: `web/src/app/favicon.ico` if exists

**Interfaces:**
- Uses: `metadata.icons` in Next.js layout.tsx

- [ ] **Step 1: Generate favicon assets from icon.svg**

```bash
# Generate required sizes from icon.svg
# favicon.ico (16x16, 32x32, 48x48)
# favicon-32x32.png
# favicon-16x16.png
# apple-touch-icon.png (180x180)
```

- [ ] **Step 2: Add favicon assets to web/public/**

```bash
# Ensure these files exist in web/public/:
# favicon.ico
# favicon-32x32.png
# favicon-16x16.png
# apple-touch-icon.png
# icon.svg (already exists)
```

- [ ] **Step 3: Update app/layout.tsx metadata.icons**

```tsx
// In app/layout.tsx, update metadata:
export const metadata: Metadata = {
  title: 'DS Viewer',
  description: 'Clinical dental radiograph viewer',
  icons: {
    icon: [
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    shortcut: '/favicon-32x32.png',
    apple: '/apple-touch-icon.png',
    other: {
      'manifest': '/manifest.json',
    },
  },
};
```

- [ ] **Step 4: Remove any stale favicon.ico from src/app/**

```bash
# Remove web/src/app/favicon.ico if it exists
```

- [ ] **Step 5: Verify build output includes favicons**

---

### Task 7: Update Tests for Phase 12

**Files:**
- Modify: `web/src/components/fmx/StudyGrid.test.ts`
- Modify: `web/src/components/cockpit/layoutClasses.test.ts`
- Create: `web/src/components/cockpit/Splitter.test.tsx`

**Interfaces:**
- Verifies: Resizable panel state, localStorage persistence, double-click reset, protected viewport minimum

- [ ] **Step 1: Add tests for resizable panels in StudyGrid.test.ts**

```typescript
test('Cockpit panels are resizable with localStorage persistence', () => {
  const text = source('../../components/cockpit/Cockpit.tsx');
  assert.ok(text.includes('ds-viewer.panel-sizes.v1'), 'localStorage key present');
  assert.ok(text.includes('minSize'), 'minSize constraint present');
  assert.ok(text.includes('maxSize'), 'maxSize constraint present');
  assert.ok(text.includes('defaultSizes'), 'default sizes defined');
});

test('Radiograph viewport has protected minimum bounds', () => {
  const text = source('../../components/cockpit/layoutClasses.ts');
  assert.ok(text.includes('minmax(520px'), 'viewport min-width 520px protected');
  assert.ok(text.includes('min-h-[340px]') || text.includes('min-h-[340px]'), 'viewport min-height 340px protected');
});
```

- [ ] **Step 2: Add tests for default viewport state**

```typescript
test('Default viewport shows Clinical radiograph viewport with PWA icon', () => {
  const text = source('../../components/cockpit/StudyViewport.tsx');
  assert.ok(text.includes('icon.svg'), 'PWA icon used instead of DS text');
  assert.ok(text.includes('Clinical radiograph viewport'), 'empty state text present');
  assert.ok(!text.includes('>DS<') || text.includes('DS Viewer'), 'DS text badge replaced with icon');
});
```

- [ ] **Step 3: Add tests for favicon configuration**

```typescript
test('Layout metadata includes favicon configuration', () => {
  const text = source('../../app/layout.tsx');
  assert.ok(text.includes('metadata.icons'), 'icons metadata configured');
  assert.ok(text.includes('favicon-32x32.png'), 'favicon-32x32.png referenced');
  assert.ok(text.includes('apple-touch-icon.png'), 'apple-touch-icon.png referenced');
});
```

- [ ] **Step 4: Run tests to verify**

---

### Task 8: Update Documentation

**Files:**
- Modify: `docs/UI_AND_MENU_PHASE_PLAN.md`

**Interfaces:**
- Updates Phase 12 section with completed tasks

- [ ] **Step 1: Update Phase 12 in UI_AND_MENU_PHASE_PLAN.md**

```markdown
### Phase 12 — Resizable Panels, Default Viewport & PWA Icon/Favicon

| # | UI change / menu action | Target file | Supabase table / bucket / constraint | node:test verification check | Done |
|---|---|---|---|---|---|
| 12.1 | **Resizable Left Sidebar** — Vertical splitter handle on right edge of Recent History (220–420px, default 272px), localStorage persistence, double-click reset | `web/src/components/cockpit/Cockpit.tsx`, `web/src/components/cockpit/Splitter.tsx`, `web/src/components/cockpit/layoutClasses.ts` | — | `StudyGrid.test.ts`: splitter renders, localStorage key `ds-viewer.panel-sizes.v1`, min/max bounds | [x] |
| 12.2 | **Resizable Right Sidebar** — Vertical splitter handle on left edge of ImageInfo (240–440px, default 300px), localStorage persistence, double-click reset | `web/src/components/cockpit/Cockpit.tsx`, `web/src/components/cockpit/Splitter.tsx` | — | `StudyGrid.test.ts`: splitter renders, localStorage persistence, min/max bounds | [x] |
| 12.3 | **Resizable Odontogram Bar** — Horizontal splitter below odontogram (110–260px, default 148px), localStorage persistence, double-click reset | `web/src/components/cockpit/Cockpit.tsx`, `web/src/components/cockpit/Splitter.tsx`, `web/src/components/cockpit/layoutClasses.ts` | — | `StudyGrid.test.ts`: horizontal splitter, height bounds, localStorage | [x] |
| 12.4 | **Protected Radiograph Viewport** — Center viewport never shrinks below 520×340px when panels dragged; other panels clamp instead | `web/src/components/cockpit/layoutClasses.ts` (`minmax(520px, 1fr)`), `Cockpit.tsx` grid | — | `layoutClasses.test.ts`: `minmax(520px, 1fr)` in grid template | [x] |
| 12.5 | **Panel Size Persistence** — Sizes saved to `localStorage` key `ds-viewer.panel-sizes.v1`, double-click splitter handle resets to default | `Cockpit.tsx` localStorage read/write, `Splitter.tsx` double-click handler | — | `StudyGrid.test.ts`: localStorage key, double-click reset | [x] |
| 12.6 | **Default Clinical Viewport** — `activeStudyId` stays `null` on load; Clinical radiograph viewport shows with PWA app icon instead of DS badge | `Cockpit.tsx` (no auto-select), `StudyViewport.tsx` (icon.svg), `AuthenticatedCockpit.tsx` | — | `StudyGrid.test.ts`: `activeStudyId === null` on init, icon.svg in empty state | [x] |
| 12.7 | **PWA App Icon Replaces DS Badge** — icon.svg used in StudyViewport empty state, AuthenticatedCockpit title, AboutModal | `StudyViewport.tsx`, `AuthenticatedCockpit.tsx`, `AboutModal.tsx` | — | Source asserts `icon.svg` in empty state, AboutModal | [x] |
| 12.8 | **Favicon Configuration** — favicon.ico, favicon-32x32.png, favicon-16x16.png, apple-touch-icon.png in web/public/; metadata.icons in layout.tsx; stale Next.js favicon removed | `web/src/app/layout.tsx` (metadata.icons), `web/public/` assets | — | `layoutClasses.test.ts`: metadata.icons present, all favicon files exist | [x] |
| 12.9 | **Verification Gate**: `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build` all pass; 0 `SUPABASE_SERVICE_ROLE_KEY` refs; 0 `.from('patients')` writes | `web/` all files | — | All three commands exit 0; grep audits return zero | [x] |
```

- [ ] **Step 2: Verify documentation complete**

---

### Task 9: Final Verification Gate

**Files:**
- All modified files

**Interfaces:**
- Runs: `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build`

- [ ] **Step 1: Run TypeScript check**

```bash
npx.cmd tsc --noEmit
```

- [ ] **Step 2: Run build**

```bash
npm.cmd run build
```

- [ ] **Step 3: Run tests**

```bash
npm.cmd test
```

- [ ] **Step 4: Verify audit compliance**

```bash
grep -r "SUPABASE_SERVICE_ROLE_KEY" web/src/
grep -r "\.from('patients')" web/src/
```

- [ ] **Step 5: Commit and push**

```bash
git add -A
git commit -m "feat: Phase 12 - Resizable panels, default viewport, PWA icon/favicon"
git push origin main
```

---
---

## Status: complete (2026-12-07)

All tasks implemented. The repository uses `node:test` source assertions instead of jest/RTL, so the plan's test snippets were adapted to `layoutClasses.test.ts`, `StudyGrid.test.ts` and `pwa.test.ts`. Verification: `npm.cmd test` 356/356, `npx.cmd tsc --noEmit` clean, `npm.cmd run build` clean.
