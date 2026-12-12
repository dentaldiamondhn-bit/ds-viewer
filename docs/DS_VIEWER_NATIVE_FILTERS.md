# DS Viewer Native Filter Investigation

## Investigation Brief

**Question:** What are the exact image processing algorithms (color/contrast/gamma, F34/F38 sensor windowing, all 8 Procesamiento de Imagen filters) used by `C:\DS Viewer\DS Viewer.exe`, and how should they be re-implemented in `web/src/lib/ds-viewer/imageFilters.ts`?

**Reason:** All synthetic heuristics (suppressColumnFPN, suppressSensorScanlines, shadow roll-offs) degraded radiograph quality. Need ground truth from the native binary.

**Targets:**
- `C:\DS Viewer\DS Viewer.exe` (5.9MB)
- `C:\DS Viewer\cximagecrtu.dll` (325KB - likely image processing library)
- `C:\DS Viewer\DSViewerImage.exe`
- Existing source: `web/src/lib/ds-viewer/imageFilters.ts`, `web/src/components/editor/XrayCanvas.tsx`

**Output:**
- `docs/DS_VIEWER_NATIVE_FILTERS.md` with exact DLL/function references, formulas, kernels, LUTs, execution order
- Updated `web/src/lib/ds-viewer/imageFilters.ts` matching native behavior
- Updated tests in `imageFilters.test.ts`
- Updated `docs/UI_AND_MENU_PHASE_PLAN.md`

**Constraints:**
- Read-only inspection of `C:\DS Viewer` (no writes to production)
- 0 references to `SUPABASE_SERVICE_ROLE_KEY` in `web/src/**`
- 0 reads/writes to Supabase `patients` table

## Investigation Plan

| # | Task | Status |
|---|------|--------|
| 1 | Open `DS Viewer.exe` target, inventory exports/strings | todo |
| 2 | Open `cximagecrtu.dll` target, inventory exports/strings | todo |
| 3 | Extract Color/RGB adjustment algorithm | todo |
| 4 | Extract Brightness/Contrast/Gamma algorithm | todo |
| 5 | Extract F34/F38 sensor windowing + Auto Window formula | todo |
| 6 | Extract all 8 Procesamiento de Imagen filters | todo |
| 7 | Document XrayCanvas dimensions/rotation/stride handling | todo |
| 8 | Write docs/DS_VIEWER_NATIVE_FILTERS.md | todo |
| 9 | Re-implement imageFilters.ts matching native | todo |
| 10 | Update imageFilters.test.ts | todo |
| 11 | Update docs/UI_AND_MENU_PHASE_PLAN.md | todo |
| 12 | Run gates (test, tsc, build, security audits) | todo |

## Web Implementation Note (2026-04-16)

- web/src/lib/ds-viewer/imageFilters.ts now operates on RGBA buffers (Uint8ClampedArray, 4 bytes/pixel). grayscaleToRgba() expands the sensor gray plane before filtering.
- web/src/components/editor/XrayCanvas.tsx converts decoded Luma8 (gray) to RGBA before pplyImageFilters(...) and writes RGBA back to canvas. This prevents period-4 vertical stripe artifacts caused by byte-stride mismatch.
- suppressColumnFPN / suppressSensorScanlines remain removed; no synthetic line-removal heuristics in the web pipeline.
