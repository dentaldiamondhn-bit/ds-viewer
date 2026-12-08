# Phase 13 — Spanish Clinical UI, Compact Odontogram and Clinical Dates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a fully Spanish clinical cockpit with 12-hour clinical timestamps, a compact fixed odontogram strip, and an empty-viewport create-study button.

**Architecture:** Add one shared formatter/fallback module, then translate each UI surface in place. Keep the Phase 12 left/right splitters and protected 520×340 center, but drop the odontogram splitter and its persisted size. Pass per-study image counts into the tree so missing descriptions fall back to a radiograph count.

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript, Tailwind, Dexie, node:test source assertions.

**Spec:** `docs/UI_AND_MENU_PHASE_PLAN.md` (Phases 10–12 precedent), plus the Phase 13 requirements captured in this plan's Global Constraints.

## Global Constraints

- UI language is natural clinical Spanish (`es`). Acronyms and product names stay verbatim: `FDI`, `CH`, `TW`, `RGB`, `CLAHE`, `USB`, `PWA`, `TWAIN`, `SCAN`, `DS Viewer`, `SAlignment`, `0xb5`, `is_deleted`, `dental_studies`, `dental_images`, `diamond_xrays`.
- Dark-first glassmorphism stays: `ds-glass`, `ds-rim`, `backdrop-blur`, `border-white/10`, translucent surfaces.
- Local-first: `createDentalClient()` + anon key only. Zero `SUPABASE_SERVICE_ROLE_KEY` references and zero writes to `patients`.
- Center viewport keeps `minmax(520px, 1fr)` and `lg:min-h-[340px]`.
- Odontogram is fixed compact: no horizontal splitter, no persisted height, `shrink-0`, `py-1.5`, visible range 96–112 px.
- Study-card fallback when `sDescription` is empty or whitespace: `1 radiografía` for exactly 1 non-deleted image, `N radiografías` for 0 and 2+.
- Dates render as `YYYY-MM-DD hh:mm:ss AM/PM`. Date-only values stay `YYYY-MM-DD`. Empty stays empty.
- No new UI dependencies. Tests stay `node:test` source assertions.
- Verification commands run sequentially in `web/`: `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build`.

## Review Focus

- Legacy `studyDate` values can be `YYYY-MM-DD HH:mm:ss`, ISO `T`, seconds omitted, or empty. The formatter must not shift hours or crash on any of them.
- A study with zero visible radiographs must still show `0 radiografías`, not a dangling separator or an English placeholder.
- The odontogram strip must never squeeze the protected center below 520×340, and old stored panel JSON containing `odontogram` must still restore left/right sizes.
- Spanish accents must survive source, tests, and rendering; no mojibake in labels or toasts.
- Technical codes (`0xb8`, `SAlignment`, `TWAIN`, `SCAN`, `RGB`, `CH`) must remain unmodified and searchable.

---

### Task 1: Shared clinical date and description formatter

**Files:**
- Create: `web/src/lib/ds-viewer/format.ts`
- Create: `web/src/lib/ds-viewer/format.test.ts`
- Modify: `web/package.json` test script (append `src/lib/ds-viewer/format.test.ts`)
- Modify: `web/src/components/cockpit/patientTree.ts`

**Interfaces:**
- Produces: `formatClinicalDateTime(value: string): string`
- Produces: `studyCardDescription(sDescription: string | null | undefined, imageCount: number): string`
- Produces: `formatStudyTimestamp` delegates to `formatClinicalDateTime` (import stays valid).

- [x] **Step 1: Write the failing tests**

`format.test.ts` asserts:

```ts
formatClinicalDateTime('2026-01-02T03:04:05') === '2026-01-02 03:04:05 AM'
formatClinicalDateTime('2026-01-02 15:04:05') === '2026-01-02 03:04:05 PM'
formatClinicalDateTime('2026-01-02T00:00:00') === '2026-01-02 12:00:00 AM'
formatClinicalDateTime('2026-01-02T12:30:00') === '2026-01-02 12:30:00 PM'
formatClinicalDateTime('2021-09-11 09:34') === '2021-09-11 09:34:00 AM'
formatClinicalDateTime('2026-01-02') === '2026-01-02'
formatClinicalDateTime('') === ''
formatClinicalDateTime('not a date') === 'not a date'
studyCardDescription('', 1) === '1 radiografía'
studyCardDescription('   ', 0) === '0 radiografías'
studyCardDescription('', 2) === '2 radiografías'
studyCardDescription('  Control  ', 4) === 'Control'
```

- [x] **Step 2: Run test to verify it fails**

Run: `node --test web/src/lib/ds-viewer/format.test.ts`
Expected: FAIL — module missing.

- [x] **Step 3: Implement the formatter**

Regex-parse `^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?`; no `Date` parsing. Convert hour 0→12 AM, 12→12 PM, >12 subtract 12. Return unmatched trimmed input unchanged. `studyCardDescription` trims the description first and otherwise returns the count plus `radiografía` only for 1.

- [x] **Step 4: Delegate `formatStudyTimestamp` and add the test to the npm script**

`patientTree.ts` imports `formatClinicalDateTime` and returns it. `package.json` test list gains the new file.

- [x] **Step 5: Run the formatter test and update `patientTree.test.ts` expectations**

Expected: `formatStudyTimestamp('2026-01-02T03:04:05')` → `'2026-01-02 03:04:05 AM'`; legacy `'2021-09-11 09:34:46'` → `'2021-09-11 09:34:46 AM'`.

- [x] **Step 6: Commit**

```bash
git add web/src/lib/ds-viewer/format.ts web/src/lib/ds-viewer/format.test.ts web/src/components/cockpit/patientTree.ts web/src/components/cockpit/patientTree.test.ts web/package.json
git commit -m "feat: add clinical date and study description formatters"
```

---

### Task 2: Remove the odontogram splitter and lock the compact strip

**Files:**
- Modify: `web/src/components/cockpit/layoutClasses.ts`
- Modify: `web/src/components/cockpit/Cockpit.tsx`
- Test: `web/src/components/cockpit/layoutClasses.test.ts`

**Interfaces:**
- Produces: `PanelName = 'left' | 'right'`
- Produces: `ODONTOGRAM_STRIP_CLASSES` (contains `shrink-0`, `py-1.5`, `min-h-[96px]`, `max-h-28`, `overflow-y-auto`)
- `PanelSizes` no longer has `odontogram`; `parsePanelSizes` ignores old stored `odontogram` keys.

- [x] **Step 1: Write failing assertions**

In `layoutClasses.test.ts`: `PANEL_LIMITS` has only left/right; defaults `{ left: 272, right: 300 }`; `parsePanelSizes` with old JSON `{left:300,right:320,odontogram:200}` yields `{left:300,right:320}`; `ODONTOGRAM_STRIP_CLASSES` has `shrink-0`, `py-1.5`, `min-h-[96px]`, `max-h-28`; `Cockpit.tsx` does not contain `direction="horizontal"`, `panelSizes.odontogram`, or `setOdontogramSize`.

- [x] **Step 2: Run and confirm failure**

Run: `node --test web/src/components/cockpit/layoutClasses.test.ts`
Expected: FAIL on odontogram expectations.

- [x] **Step 3: Implement the contract and cockpit strip**

Delete `odontogram` from `PANEL_LIMITS`, `PanelName`, `PanelSizes`, `DEFAULT_PANEL_SIZES`, `parsePanelSizes`. Remove the odontogram branch from `clampToViewport` and `setOdontogramSize`. Render:

```tsx
{odontogramVisible && (
  <div className={ODONTOGRAM_STRIP_CLASSES}>
    <OdontogramBar ... />
  </div>
)}
```

Keep `toggle-odontogram` visibility state.

- [x] **Step 4: Run the layout test**

Run: `node --test web/src/components/cockpit/layoutClasses.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add web/src/components/cockpit/layoutClasses.ts web/src/components/cockpit/layoutClasses.test.ts web/src/components/cockpit/Cockpit.tsx
git commit -m "feat: lock compact odontogram strip without splitter"
```

---

### Task 3: Translate cockpit chrome, menus and toolbar

**Files:**
- Modify: `web/src/components/cockpit/MenuBar.commands.ts`
- Modify: `web/src/components/cockpit/MenuBar.tsx`
- Modify: `web/src/components/cockpit/Toolbar.actions.ts`
- Modify: `web/src/components/cockpit/Toolbar.tsx`
- Modify: `web/src/components/ThemeToggle.tsx`
- Modify: `web/src/components/cockpit/Cockpit.tsx`
- Test: `web/src/components/cockpit/Toolbar.actions.test.ts`
- Test: `web/src/components/cockpit/MenuBar.commands.test.ts`
- Test: `web/src/lib/ds-viewer/cockpitSync.test.ts`

**Interfaces:**
- Menu labels: `Operación`, `Operación de Imagen`, `Fuente de Imagen`, `Ver`, `Herramientas`, `Ayuda`.
- Section type becomes `'Opciones'`.
- Status text: `Seleccione una radiografía antes de {label}.`, `(seleccione una radiografía primero)`, `(deshabilitado en modo local de prueba)`, `{label} no está disponible en el visor web`.

- [x] **Step 1: Update the assertions**

`MenuBar.commands.test.ts` exact arrays:

```ts
['Operación', 'Operación de Imagen', 'Fuente de Imagen', 'Ver', 'Herramientas', 'Ayuda']
['Nuevo Paciente / Estudio', 'Buscar Paciente', 'Editar Paciente', 'Eliminar Estudio', 'Papelera de Reciclaje']
['Sensor de Rayos X Intraoral', 'Cámara de Video', 'SCAN', 'Panorámica']
['Calibración', 'Notación Predeterminada', 'Tema'] with section 'Opciones'
```

`Toolbar.actions.test.ts` regexes use `/modo local de prueba/i`, `/no está disponible en el visor web/i`, `/seleccione una radiografía/i`.

`cockpitSync.test.ts` expects `/Sincronizar de nuevo/` (or the chosen Retry Sync translation `Reintentar Sincronización`; use this exact string).

- [x] **Step 2: Run and confirm failure**

Run: `node --test web/src/components/cockpit/Toolbar.actions.test.ts web/src/components/cockpit/MenuBar.commands.test.ts web/src/lib/ds-viewer/cockpitSync.test.ts`

- [x] **Step 3: Translate the registries and chrome**

Translate every menu/toolbar label, title and status. Keep IDs and groups unchanged. Translate `aria-label="Menú de la aplicación"`, `"Barra de herramientas clínica"`, group labels, `placeholder="Buscar estudios"`, `aria-label="Buscar estudios"`, `Unavailable` → `No disponible`, theme toggle labels, mobile drawer buttons (`Historial Reciente`, `Información de Imagen`), Drawer titles, and Cockpit toasts (`Estudios actualizados.`, `Seleccione un estudio primero.`, etc.).

- [x] **Step 4: Translate Cockpit status/output messages**

Use natural clinical Spanish for refresh, sensor opened, download, delete, restore, permanent delete, new/updated/deleted study, filter preset, camera snapshot, scan import, import preview, flip order, tile grid, reset view, slideshow. No English sentence remains in the file.

- [x] **Step 5: Run the three test files and a full-string scan**

Run the tests. Then `Select-String` for `Study|Patient|Select|Unavailable|Operation|Search|Delete|Import|Export|Theme|Toggle` on the changed files; remaining hits must be IDs, type names, or technical codes only.

- [x] **Step 6: Commit**

```bash
git add web/src/components/cockpit/MenuBar.commands.ts web/src/components/cockpit/MenuBar.tsx web/src/components/cockpit/Toolbar.actions.ts web/src/components/cockpit/Toolbar.tsx web/src/components/ThemeToggle.tsx web/src/components/cockpit/Cockpit.tsx web/src/components/cockpit/Toolbar.actions.test.ts web/src/components/cockpit/MenuBar.commands.test.ts web/src/lib/ds-viewer/cockpitSync.test.ts
git commit -m "feat: translate cockpit menus, toolbar and status messages"
```

---

### Task 4: Spanish history tree, create button and study-card fallback

**Files:**
- Modify: `web/src/components/cockpit/patientTree.ts`
- Modify: `web/src/components/cockpit/PatientStudyTree.tsx`
- Modify: `web/src/components/cockpit/StudyViewport.tsx`
- Modify: `web/src/components/cockpit/Cockpit.tsx`
- Modify: `web/src/components/fmx/StudyGrid.tsx`
- Modify: `web/src/components/fmx/RetakeBadge.tsx`
- Test: `web/src/components/cockpit/patientTree.test.ts`
- Test: `web/src/components/fmx/StudyGrid.test.ts`
- Test: `web/src/components/cockpit/layoutClasses.test.ts`

**Interfaces:**
- `PatientStudyTreeProps` gains `imageCounts: Readonly<Record<string, number>>`.
- `StudyViewportProps` gains `onCreateStudy: () => void`.
- Produces `studyCardDescription` usage: description line under the date, fallback count.
- Create button text exactly `+ Crear Paciente / Estudio`; calls `onCreateStudy`.

- [x] **Step 1: Add failing assertions**

`patientTree.test.ts`: `studyCardDescription('', 1)`, `(' ', 3)`, `('Control', 3)` cases (already in Task 1 test; add the tree rendering assertion here). `StudyGrid.test.ts`: viewport includes `+ Crear Paciente / Estudio`, `onCreateStudy`, `Historial Reciente`, `radiografía`; tree includes `imageCounts`; no `Date unavailable`, `No matching patients`, `Retake`, `Empty slot`, `Image unavailable`.

- [x] **Step 2: Run and confirm failure**

Run the two test files.

- [x] **Step 3: Implement tree and fallback**

`PatientStudyTree` receives `imageCounts`, passes `imageCounts[study.studyId] ?? 0` into `StudyRow`, shows:

```tsx
<span className="block truncate font-medium">{formatClinicalDateTime(study.studyDate) || 'Fecha no disponible'}</span>
<span className="ds-floating-label block truncate">{resolveLayout(study.sAlignment).label}{pinned ? ' · Datos locales listos' : ''}</span>
<span className="ds-floating-label block truncate">{studyCardDescription(study.sDescription, imageCount)}</span>
```

Header `Historial Reciente ({groups.length})`, label `Datos del Paciente`, empty `No hay pacientes coincidentes.`, aria `Historial reciente`.

- [x] **Step 4: Wire counts and the create button**

In `Cockpit`, build `imageCounts` from `visibleImages` once per render (`Record<string, number>`), pass it to the tree and `onCreateStudy={() => setNewStudyOpen(true)}` to the viewport. In `StudyViewport`, translate aria/heading/subtitle and add the button below the paragraph:

```tsx
<button type="button" onClick={onCreateStudy} className="ds-rim mt-4 rounded-xl bg-clinical-accent/15 px-4 py-2 text-sm font-medium text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent">
  + Crear Paciente / Estudio
</button>
```

- [x] **Step 5: Translate StudyGrid and RetakeBadge**

All aria labels, empty/unavailable text and alt text Spanish; keep structural classes identical. Update the test assertions that reference those strings.

- [x] **Step 6: Run the affected tests**

`node --test web/src/components/cockpit/patientTree.test.ts web/src/components/fmx/StudyGrid.test.ts web/src/components/cockpit/layoutClasses.test.ts`

- [x] **Step 7: Commit**

```bash
git add web/src/components/cockpit/patientTree.ts web/src/components/cockpit/PatientStudyTree.tsx web/src/components/cockpit/StudyViewport.tsx web/src/components/cockpit/Cockpit.tsx web/src/components/fmx/StudyGrid.tsx web/src/components/fmx/RetakeBadge.tsx web/src/components/cockpit/patientTree.test.ts web/src/components/fmx/StudyGrid.test.ts web/src/components/cockpit/layoutClasses.test.ts
git commit -m "feat: translate history and viewport, add create-study button"
```

---

### Task 5: Translate inspector, sync card, recycle bin and drawers

**Files:**
- Modify: `web/src/components/cockpit/ImageInspector.tsx`
- Modify: `web/src/components/cockpit/SyncStorageCard.tsx`
- Modify: `web/src/components/cockpit/RecycleBinView.tsx`
- Modify: `web/src/components/cockpit/Drawer.tsx`
- Modify: `web/src/components/cockpit/Splitter.tsx`
- Test: `web/src/lib/ds-viewer/cockpitSync.test.ts`
- Test: `web/src/components/cockpit/layoutClasses.test.ts`

**Interfaces:**
- Retry button text `Reintentar Sincronización`.
- ImageInfo labels: `Información de Imagen`, `Paciente`, `Estudio`, `Descripción`, `Fecha`, `Notas`, `Guardar notas`.
- Recycle labels: `Papelera de Reciclaje`, `Imágenes`, `Estudios`, `Seleccionar Todo`, `Restaurar`, `Eliminar Permanentemente`, `Sin imagen de vista previa`, `Eliminado`, `Datos heredados`.

- [x] **Step 1: Update source assertions to Spanish labels**

`cockpitSync.test.ts` expects `Reintentar Sincronización`, `pendientes`, `fallidas`, `sincronizando`.

- [x] **Step 2: Translate ImageInspector and apply `formatClinicalDateTime`**

Replace `formatStudyTimestamp` import with `formatClinicalDateTime`; date fallback `—`. Translate every label, help text and button.

- [x] **Step 3: Translate SyncStorageCard**

Translate pending/failed/syncing counts, retry, recycle button, storage labels. Keep numeric counts and data-testids.

- [x] **Step 4: Translate RecycleBinView and use clinical dates**

Replace `toLocaleDateString()` and `'Legacy deleted'` with `formatClinicalDateTime(...)` / `Datos heredados`; translate all tabs, actions, metadata, empty states, aria labels. Keep the Phase 11 layout and placeholder logic.

- [x] **Step 5: Translate Drawer and Splitter accessibility text**

`Drawer` close label `Cerrar`, Splitter `Redimensionar panel`. Keep `role="separator"`, pointer capture, clamp and keyboard math untouched. Update `layoutClasses.test.ts` source assertions if they check text.

- [x] **Step 6: Run affected tests**

Run `cockpitSync.test.ts` and `layoutClasses.test.ts`.

- [x] **Step 7: Commit**

```bash
git add web/src/components/cockpit/ImageInspector.tsx web/src/components/cockpit/SyncStorageCard.tsx web/src/components/cockpit/RecycleBinView.tsx web/src/components/cockpit/Drawer.tsx web/src/components/cockpit/Splitter.tsx web/src/lib/ds-viewer/cockpitSync.test.ts web/src/components/cockpit/layoutClasses.test.ts
git commit -m "feat: translate inspector, sync card and recycle bin"
```

---

### Task 6: Translate modals, series selector and comment templates

**Files:**
- Modify: `web/src/components/cockpit/AboutModal.tsx`
- Modify: `web/src/components/cockpit/DeleteConfirmModal.tsx`
- Modify: `web/src/components/cockpit/DeleteStudyModal.tsx`
- Modify: `web/src/components/cockpit/EditPatientStudyModal.tsx`
- Modify: `web/src/components/cockpit/FilterPresetsModal.tsx`
- Modify: `web/src/components/cockpit/NewPatientStudyModal.tsx`
- Modify: `web/src/components/cockpit/ShortcutsInfoModal.tsx`
- Modify: `web/src/components/cockpit/DentalSeriesSelector.tsx`
- Modify: `web/src/components/cockpit/commentTemplates.ts`
- Modify: `web/src/lib/ds-viewer/dentalSeries.ts`
- Test: `web/src/components/cockpit/commentTemplates.test.ts`
- Test: `web/src/components/cockpit/DentalSeriesSelector.test.ts`
- Test: `web/src/components/cockpit/help.test.ts`

**Interfaces:**
- Series labels: `18 imágenes (FMX)`, `15 imágenes (FMX)`, `2 filas, 2 columnas`, `1 fila, 2 columnas`, `4 filas, 5 columnas`, `1 superior, 4 inferiores`, `Edo-FMX (+ cruz)`, `4-BWW (aletas posteriores)`; `seriesLabel(999)` stays `SAlignment 999`.
- Templates: `Caries`, `Absceso`, `Conducto Radicular`, `Obturación` for both label and snippet.

- [x] **Step 1: Update the assertions**

Update `commentTemplates.test.ts`, `DentalSeriesSelector.test.ts`, and `help.test.ts` (`Estudios (Dexie)`, `Imágenes (Dexie)`, `Blobs de captura (Dexie)`, `Cola de salida pendiente`, `Cola de salida fallida`, `Cliente Supabase`).

- [x] **Step 2: Translate templates and series**

Change labels/snippets and update insertion tests (`'Existing\nCaries'` stays; `'Filling'` becomes `'Obturación'`).

- [x] **Step 3: Translate each modal**

All titles, labels, placeholders, helper text, buttons, confirmations, empty states and errors. Keep `DS Viewer`, `FDI`, `SAlignment`, hardware IDs and table names verbatim. Use `formatClinicalDateTime` wherever a study date is displayed (`DeleteConfirmModal`, `DeleteStudyModal`, lists).

- [x] **Step 4: Translate ShortcutsInfoModal diagnostics**

Use `Atajos e Información`, `Estudios (Dexie)`, `Imágenes (Dexie)`, `Blobs de captura (Dexie)`, `Cola de salida pendiente`, `Cola de salida fallida`, `Cliente Supabase`. Keep key names (`F1`, `F / Ctrl+F`, etc.).

- [x] **Step 5: Translate AboutModal**

Spanish architecture copy; keep `dental_studies`, `dental_images`, `diamond_xrays`, `patients`, `service-role key` verbatim so the existing security assertion still holds.

- [x] **Step 6: Run modal-related tests**

Run `commentTemplates.test.ts`, `DentalSeriesSelector.test.ts`, `help.test.ts`.

- [x] **Step 7: Commit**

```bash
git add web/src/components/cockpit/AboutModal.tsx web/src/components/cockpit/DeleteConfirmModal.tsx web/src/components/cockpit/DeleteStudyModal.tsx web/src/components/cockpit/EditPatientStudyModal.tsx web/src/components/cockpit/FilterPresetsModal.tsx web/src/components/cockpit/NewPatientStudyModal.tsx web/src/components/cockpit/ShortcutsInfoModal.tsx web/src/components/cockpit/DentalSeriesSelector.tsx web/src/components/cockpit/commentTemplates.ts web/src/lib/ds-viewer/dentalSeries.ts web/src/components/cockpit/commentTemplates.test.ts web/src/components/cockpit/DentalSeriesSelector.test.ts web/src/components/cockpit/help.test.ts
git commit -m "feat: translate modals, series and comment templates"
```

---

### Task 7: Translate sensor capture, editor and canvas

**Files:**
- Modify: `web/src/components/cockpit/SensorCapturePanel.tsx`
- Modify: `web/src/components/cockpit/sensorCaptureState.ts`
- Modify: `web/src/components/cockpit/ScanPanoramaModal.tsx`
- Modify: `web/src/components/cockpit/VideoCameraModal.tsx`
- Modify: `web/src/components/cockpit/EditorDrawer.tsx`
- Modify: `web/src/components/editor/XrayCanvas.tsx`
- Modify: `web/src/components/editor/CalibrationDialog.tsx`
- Test: `web/src/components/cockpit/sensorCaptureState.test.ts`
- Test: `web/src/components/fmx/StudyGrid.test.ts`
- Test: `web/src/components/editor/sensorWindow.test.ts` (only if it asserts UI text)

**Interfaces:**
- Status labels: `Inactivo`, `Conectando al sensor...`, `Calibrando línea base...`, `Armado — Esperando disparo de rayos X...`, `Capturando...`, `Listo — Dispare Rayos X`, `Guardado`, `Error`.
- Tools: `Mover`, `Lupa`, `Dibujar`, `Texto`, `Regla`, `Calibrar`, `Borrar`; actions `Recargar`, `Deshacer`, `Rehacer`, `Guardar`; relocation `Espejo`, `Voltear`, `Girar a la Izquierda`, `Girar a la Derecha`; magnifier sizes `Pequeña`, `Mediana`, `Grande`.
- Filters: `Contraste Inteligente`, `Nitidez Inteligente`, `Negativo`, `Colorizar`, `Relieve`, `Normalizar`, `Reducir Ruido`, `Suavizar`.
- Stamps: `Caries`, `Conducto Radicular`, `Periodontal`, `Corona`, `Diagnóstico`.

- [x] **Step 1: Update `sensorCaptureState` and its tests first**

Translate labels/prompts and update the expected values in `sensorCaptureState.test.ts`, including `Capture cancelado.` and `Lectura directa del sensor — dispare la exposición de rayos X ahora...`.

- [x] **Step 2: Translate SensorCapturePanel**

All headings, card labels, sensitivity options, baseline/peak labels, USB debug states, auto-save, save/retake/re-zero buttons, toasts/errors, slot text, and the `SDescription` label → `Descripción`. Apply `formatClinicalDateTime` to any timestamp shown. Keep `0xb5`/`0xb8`/`USB`/`SAlignment` codes.

- [x] **Step 3: Translate ScanPanoramaModal and VideoCameraModal**

Alignment template labels (`1 fila, 2 columnas`, etc.), capture buttons, preview text, save/cancel, errors, file-name placeholders.

- [x] **Step 4: Translate EditorDrawer strings and Photo List dates**

Translate toolbar, floating cards, Photo List (`Lista de Fotos`), partition labels (`1A-1` stays, descriptions Spanish), relocation, zoom, sliders, filters, diagnosis, ruler/length card, Text card, Placed Labels, comments, save/cancel. Replace any date display with `formatClinicalDateTime`. Arithmetic, data attributes, class contracts and icon keys stay unchanged.

- [x] **Step 5: Translate XrayCanvas and CalibrationDialog**

`placeholder="Escriba una etiqueta"`, `aria-label="Etiqueta de texto"`, calibration labels (`Píxeles`, `Milímetros`, `Aplicar`, `Cancelar`).

- [x] **Step 6: Update source-assertion strings in `StudyGrid.test.ts`**

Replace every English UI assertion with the Spanish label/aria text from this task. Structural assertions (classes, function names, data-icon keys, event wiring) stay unchanged. Do not weaken assertions.

- [x] **Step 7: Run the sensor/editor tests**

Run `sensorCaptureState.test.ts`, `StudyGrid.test.ts`, `imageFilters.test.ts`, `filters.test.ts`, `calibration.test.ts`, `sensorWindow.test.ts`.

- [x] **Step 8: Commit**

```bash
git add web/src/components/cockpit/SensorCapturePanel.tsx web/src/components/cockpit/sensorCaptureState.ts web/src/components/cockpit/ScanPanoramaModal.tsx web/src/components/cockpit/VideoCameraModal.tsx web/src/components/cockpit/EditorDrawer.tsx web/src/components/editor/XrayCanvas.tsx web/src/components/editor/CalibrationDialog.tsx web/src/components/cockpit/sensorCaptureState.test.ts web/src/components/fmx/StudyGrid.test.ts web/src/components/editor/sensorWindow.test.ts
git commit -m "feat: translate sensor capture editor and canvas"
```

---

### Task 8: Translate routes, standalone pages and app shell

**Files:**
- Modify: `web/src/app/layout.tsx`
- Modify: `web/src/app/sign-in/[[...rest]]/page.tsx`
- Modify: `web/src/app/patients/[patientNo]/page.tsx`
- Modify: `web/src/app/studies/[studyId]/page.tsx`
- Modify: `web/src/app/sensor-test/page.tsx`
- Modify: `web/src/components/cockpit/AuthenticatedCockpit.tsx`
- Modify: `web/src/components/cockpit/LocalCockpit.tsx`
- Modify: `web/src/components/studies/StudyList.tsx`
- Modify: `web/src/components/ServiceWorkerRegistrar.tsx`
- Test: `web/src/lib/ds-viewer/pages.test.ts`
- Test: `web/src/lib/ds-viewer/pwa.test.ts`

**Interfaces:**
- `<html lang="es">`
- Metadata description `Visor clínico de radiografías dentales`.
- Sign-in offline shell: `Modo sin conexión`, `El modo local de prueba está activo. No se requiere iniciar sesión.`, `Abrir visor`.
- Study/patient route pages: `Cargando...`, `No disponible`, `Sin descripción`, `Volver`, aria labels Spanish.

- [x] **Step 1: Update app shell and metadata**

Set `lang="es"` and translate the metadata description. Keep favicon/manifest wiring untouched.

- [x] **Step 2: Translate sign-in and route pages**

Translate all visible text. If Clerk's `SignIn` supports a Spanish localization object, pass one; otherwise translate the surrounding shell and document the Clerk internal strings as provider-owned in the phase doc.

- [x] **Step 3: Translate standalone lists, sensor-test and service worker prompt**

`StudyList` uses `formatClinicalDateTime` and `Sin descripción`. `sensor-test` logs/status Spanish. Service worker update prompt Spanish (`Nueva versión disponible`, `Actualizar`, `Más tarde`).

- [x] **Step 4: Translate cockpit shells and check for leftover English**

`AuthenticatedCockpit` and `LocalCockpit` messages Spanish. Scan `web/src` for remaining user-facing English sentences; allow only code identifiers, comments-as-code, technical acronyms and test names.

- [x] **Step 5: Run page/PWA tests**

Run `pages.test.ts` and `pwa.test.ts`.

- [x] **Step 6: Commit**

```bash
git add web/src/app/layout.tsx web/src/app/sign-in web/src/app/patients web/src/app/studies web/src/app/sensor-test/page.tsx web/src/components/cockpit/AuthenticatedCockpit.tsx web/src/components/cockpit/LocalCockpit.tsx web/src/components/studies/StudyList.tsx web/src/components/ServiceWorkerRegistrar.tsx web/src/lib/ds-viewer/pages.test.ts web/src/lib/ds-viewer/pwa.test.ts
git commit -m "feat: translate app routes, shell and service worker prompts"
```

---

### Task 9: Phase 13 documentation and verification gate

**Files:**
- Modify: `docs/UI_AND_MENU_PHASE_PLAN.md`
- Modify: `docs/superpowers/plans/2026-12-07-phase-13-spanish-cockpit.md` (check off steps)

- [x] **Step 1: Append the Phase 13 matrix**

Add rows `13.1`–`13.9` covering the formatter, compact odontogram, Spanish chrome, tree fallback/create button, right sidebar, modals/sensor/editor, routes, tests and gate. Mark every row `[x]` and the phase header `[██████████] 100%`.

- [x] **Step 2: Run the full test suite**

Run: `npm.cmd test`
Expected: 0 failures. If an English assertion fails, fix the source or the assertion to the Spanish contract; do not skip it.

- [x] **Step 3: Type-check**

Run: `npx.cmd tsc --noEmit`
Expected: exit 0.

- [x] **Step 4: Production build**

Run: `npm.cmd run build`
Expected: exit 0.

- [x] **Step 5: Security and language audits**

```powershell
Select-String -Path web\src\**\*.ts,web\src\**\*.tsx -Pattern "SUPABASE_SERVICE_ROLE_KEY" -SimpleMatch
Select-String -Path web\src\**\*.ts,web\src\**\*.tsx -Pattern ".from('patients')" -SimpleMatch
```

Expected: 0 usable service-role references; 0 patients writes. Also confirm `+ Crear Paciente / Estudio`, `formatClinicalDateTime`, and `radiografías` appear in source.

- [x] **Step 6: Commit and push**

```bash
git add docs/UI_AND_MENU_PHASE_PLAN.md docs/superpowers/plans/2026-12-07-phase-13-spanish-cockpit.md
git commit -m "docs: record phase 13 spanish clinical UI"
git push origin main
```

- [x] **Step 7: Report the unapplied migrations reminder**

Tell the user that Supabase migrations `006_recycle_bin_rls_delete.sql` and `007_deleted_at_column.sql` still need to be applied to the live database.
