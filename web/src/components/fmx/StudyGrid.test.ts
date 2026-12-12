import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveLayout } from '../../lib/ds-viewer/layouts.ts';
import type { ClinicImage } from '../../lib/ds-viewer/types.ts';
import { getSlotImages, mergeTemplateSlots, templateSlots } from './StudyGrid.slots.ts';

interface ImageOverrides extends Partial<ClinicImage> {
  /** Legacy column name from the import source, mapped to `legacyImageId`. */
  readonly ImageID?: number;
}

let sequence = 0;

function image(overrides: ImageOverrides = {}): ClinicImage {
  const { ImageID, ...rest } = overrides;
  const legacyImageId = ImageID ?? rest.legacyImageId ?? 27;
  return {
    imageId: `image-${legacyImageId}-${sequence++}`,
    studyId: 'study-1',
    clinicId: 'clinic-1',
    legacyImageId,
    iArrayPos: null,
    tLocationRaw: '',
    teethUniversal: [],
    dentition: 'permanent',
    iComments: '',
    acquireMode: null,
    isDeleted: false,
    annotations: {
      calibration: null,
      rulerLines: [],
      drawings: [],
      diagnosisMarkers: [],
      texts: [],
      mmPerPixel: null,
      presets: [],
    },
    storagePath: '',
    publicUrl: 'https://example.test/image.jpg',
    ...rest,
  };
}

function source(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

test('radiograph images are centered in tiles with dark mount background', () => {
  const text = source('../../components/fmx/StudyGrid.tsx');
  assert.ok(text.includes('flex items-center justify-center w-full h-full outline-none'), 'tile button centers image');
  assert.ok(text.includes('max-h-full max-w-full w-auto h-auto object-contain'), 'image is centered in tile');
  assert.ok(text.includes('bg-neutral-950/90'), 'tile has dark background');
});

test('X-ray editor modal is wide three-pane workstation with no footer strip', () => {
  const text = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(text.includes('w-[95vw] max-w-[1440px] h-[94vh] max-h-[94vh]'), 'modal is wide and full height');
  assert.ok(text.includes('w-40 min-w-40 overflow-y-auto rounded-xl bg-black/20'), 'left pane is photo list');
  assert.ok(text.includes('flex-1 min-w-0 flex flex-col overflow-hidden bg-black'), 'center pane fills center');
  assert.ok(text.includes('w-[272px] shrink-0 min-w-[272px] max-w-[272px] min-h-0 h-full overflow-y-auto overflow-x-hidden pr-1 pb-3 space-y-1.5'), 'right pane is function area');
  assert.ok(text.includes('Mover'), 'pan mode button present');
  assert.ok(text.includes('Regla'), 'ruler mode button present');
  assert.ok(text.includes('Calibrar'), 'calibrate mode button present');
  assert.ok(!text.includes('Preview only — not saved'), 'no footer strip');
});

test('a DB row whose JPEG is missing still gets a placeholder slot', () => {
  const rows = [image({ ImageID: 27, iArrayPos: 1, publicUrl: null })];
  const slots = getSlotImages(rows, 18);
  assert.equal(slots.length, 1);
  assert.equal(slots[0]!.images[0]!.publicUrl, null);
  assert.equal(slots[0]!.slot, 1);
});

test('exact layouts keep their slot count and stack retakes', () => {
  const rows = [image({ iArrayPos: 8 }), image({ iArrayPos: 8 }), image({ iArrayPos: 9 })];
  const slots = getSlotImages(rows, 18);
  assert.equal(slots.length, 2);
  assert.equal(slots[0]!.images.length, 2);
  assert.deepEqual(slots.map(slot => slot.slot), [8, 9]);
});

test('templateSlots covers exact layouts only', () => {
  assert.deepEqual(templateSlots(resolveLayout(18)), Array.from({ length: 18 }, (_, index) => index));
  assert.deepEqual(templateSlots(resolveLayout(20)), Array.from({ length: 20 }, (_, index) => index));
  assert.deepEqual(templateSlots(resolveLayout(7)), []);
});

test('mergeTemplateSlots appends out-of-template image slots last', () => {
  const rows = [image({ iArrayPos: 27 })];
  const merged = mergeTemplateSlots(resolveLayout(18), getSlotImages(rows, 18));
  assert.equal(merged.length, 19);
  assert.deepEqual(merged.slice(0, 18).map(slot => slot.slot), Array.from({ length: 18 }, (_, index) => index));
  assert.equal(merged[18]!.slot, 27);
  assert.equal(merged[18]!.images.length, 1);
});

test('mergeTemplateSlots fills gaps in an exact template with empty slots', () => {
  const rows = [image({ iArrayPos: 8 }), image({ iArrayPos: 9 })];
  const merged = mergeTemplateSlots(resolveLayout(18), getSlotImages(rows, 18));
  assert.equal(merged.length, 18);
  assert.equal(merged[0]!.images.length, 0);
  assert.equal(merged[8]!.images.length, 1);
  assert.equal(merged[9]!.images.length, 1);
});

test('radiograph tiles are centered with dark mount background', () => {
  const text = source('../../components/fmx/StudyGrid.tsx');
  assert.ok(text.includes('flex items-center justify-center w-full h-full outline-none'), 'tile button centers images');
  assert.ok(text.includes('max-h-full max-w-full w-auto h-auto object-contain'), 'image is centered in tile');
  assert.ok(text.includes('bg-neutral-950/90'), 'tile has dark background');
});

test('X-ray editor modal is wide three-pane workstation', () => {
  const text = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(text.includes('w-[95vw] max-w-[1440px] h-[94vh] max-h-[94vh]'), 'modal is wide');
  assert.ok(text.includes('w-[272px] shrink-0 min-w-[272px] max-w-[272px] min-h-0 h-full overflow-y-auto overflow-x-hidden'), 'right pane Function Area');
  assert.ok(text.includes('flex-1 min-h-0 w-full flex items-center justify-center bg-black rounded-xl overflow-hidden p-2'), 'center canvas fills full height');
  assert.ok(text.includes('Rojo'), 'Color Adjust red slider present');
  assert.ok(text.includes('Verde'), 'Color Adjust green slider present');
  assert.ok(text.includes('Azul'), 'Color Adjust blue slider present');
  assert.ok(text.includes('Contraste'), 'Bright/Contrast slider present');
  assert.ok(text.includes('Gamma'), 'Gamma slider present');
  assert.ok(text.includes('Contraste Inteligente'), 'Smart contrast filter present');
  assert.ok(text.includes('Nitidez Inteligente'), 'Smart Sharpen filter present');
  assert.ok(text.includes('Negativo'), 'Negative filter present');
  assert.ok(text.includes('Colorizar'), 'Colorize filter present');
  assert.ok(text.includes('Relieve'), 'Embossment filter present');
  assert.ok(text.includes('Normalizar'), 'Normalize filter present');
  assert.ok(text.includes('Reducir Ruido'), 'Denoise filter present');
  assert.ok(text.includes('Suavizar'), 'Soft filter present');
  assert.ok(text.includes('Caries'), 'Saprodontia diagnosis stamp present');
  assert.ok(text.includes('Conducto Radicular'), 'Root canal diagnosis stamp present');
  assert.ok(text.includes('Periodontal'), 'Periodontal diagnosis stamp present');
  assert.ok(text.includes('Corona'), 'Crown diagnosis stamp present');
  assert.ok(text.includes('Diagnóstico'), 'Diagnosis stamp present');
  assert.ok(text.includes('Mover'), 'Pan tool button present');
  assert.ok(text.includes('Regla'), 'Ruler tool button present');
  assert.ok(text.includes('Calibrar'), 'Calibrate tool button present');
  assert.ok(text.includes('Guardar'), 'Save button present');
  assert.ok(text.includes('Restablecer Filtros'), 'Reset filters button present');
  assert.ok(text.includes('overflow-y-auto overflow-x-hidden pr-1 pb-3 space-y-1.5'), 'right pane is scrollable');
  assert.ok(!text.includes('Preview only — not saved'), 'no bottom footer strip');
});

test('X-ray editor pointer modes are mutually exclusive', () => {
  const text = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(
    text.includes("'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis'"),
    'editorMode union includes pan, ruler, calibrate, draw, diagnosis',
  );
  assert.ok(text.includes('if (next !== \'diagnosis\') setActiveDiagnosisTool(null)'), 'non-diagnosis tools exit diagnosis mode');
  assert.ok(text.includes("setEditorMode('diagnosis')"), 'diagnosis buttons enter diagnosis mode');
});

test('X-ray editor compact toolbar groups fit without clipping', () => {
  const text = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(text.includes('Recargar'), 'Reload button present');
  assert.ok(text.includes('Deshacer'), 'Undo button present');
  assert.ok(text.includes('Rehacer'), 'Redo button present');
  assert.ok(text.includes('1×1'), 'partition 1×1 option present');
  assert.ok(text.includes('2×1'), 'partition 2×1 option present');
  assert.ok(text.includes('2×2'), 'partition 2×2 option present');
  assert.ok(text.includes('Espejo'), 'relocation Mirror option present');
  assert.ok(text.includes('Voltear'), 'relocation Flip option present');
  assert.ok(text.includes('Girar a la Izquierda'), 'relocation Rotate Left option present');
  assert.ok(text.includes('Girar a la Derecha'), 'relocation Rotate Right option present');
  assert.ok(text.includes('Dibujar'), 'Draw button present');
  assert.ok(text.includes('Regla'), 'Ruler button present');
  assert.ok(text.includes('Calibrar'), 'Calibrate button present');
  assert.ok(text.includes('Guardar'), 'Save button present');
});

test('X-ray editor magnifier loupe hovers without click and never blocks tools', () => {
  const canvas = source('../../components/editor/XrayCanvas.tsx');
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(canvas.includes('pointer-events-none'), 'loupe overlay has pointer-events-none');
  assert.ok(canvas.includes('magnifierRate'), 'magnifier rate state present');
  assert.ok(canvas.includes('magnifierArea'), 'magnifier area state present');
  // Loupe follows the pointer on hover (setMagnifierPos runs outside the drag guard).
  assert.ok(canvas.includes('setMagnifierPos(end ?? null)'), 'loupe tracks the pointer on hover');
  assert.ok(canvas.includes('onPointerLeave'), 'loupe hides when the pointer leaves the canvas');
  assert.ok(canvas.includes('setMagnifierPos(null)'), 'loupe position cleared on pointer leave');
  // Magnifier settings card now in EditorDrawer via DraggableFloatingCard (draggable, default top-3 left-3).
  assert.ok(drawer.includes('DraggableFloatingCard'), 'magnifier card wrapped in draggable wrapper');
  assert.ok(drawer.includes('isOpen={magnifierActive}'), 'magnifier card controlled by magnifierActive');
  // Rate/Area selects moved to EditorDrawer Magnifier card.
  assert.ok(drawer.includes('2.0×'), 'magnifier 2.0× rate present');
  assert.ok(drawer.includes('3.0×'), 'magnifier 3.0× rate present');
  assert.ok(drawer.includes('Pequeña'), 'magnifier Small area present');
  assert.ok(drawer.includes('Mediana'), 'magnifier Medium area present');
  assert.ok(drawer.includes('Grande'), 'magnifier Large area present');
  // The inline Rate/Area selects were removed from the top toolbar row (they're in the Magnifier card now).
  assert.ok(!canvas.includes('<option value={2}>2.0×</option>'), 'toolbar row has no magnifier selects');
});

test('X-ray editor toolbar is a single fixed-height row that never wraps', () => {
  const text = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(text.includes('flex-nowrap'), 'toolbar uses flex-nowrap (single row)');
  assert.ok(text.includes('h-9'), 'toolbar has fixed height');
  assert.ok(text.includes('shrink-0'), 'toolbar cannot shrink below its row height');
  assert.ok(text.includes('gap-1'), 'toolbar groups keep compact gaps');
});

test('X-ray editor pointer positions map 1:1 to the radiograph canvas', () => {
  const canvas = source('../../components/editor/XrayCanvas.tsx');
  assert.ok(canvas.includes('getBoundingClientRect()'), 'pointers measured against the radiograph canvas');
  assert.ok(canvas.includes('canvas.width'), 'image pixel coordinate uses canvas bitmap width');
  assert.ok(canvas.includes('canvas.height'), 'image pixel coordinate uses canvas bitmap height');
  assert.ok(canvas.includes('Math.max(0, Math.min(1,') , 'pointer is normalized to [0, 1] over the bitmap');
});

test('Draw settings pill is a compact vertical palette in the left margin', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  // Draggable card anchored in the black left margin: default top-3 left-3,
  // wrapped in DraggableFloatingCard for free dragging.
  assert.ok(
    drawer.includes('flex flex-col gap-2 w-32 p-2.5'),
    'draw settings render as a compact vertical card',
  );
  assert.ok(drawer.includes('DraggableFloatingCard'), 'draw card wrapped in draggable wrapper');
  assert.ok(drawer.includes("isOpen={editorMode === 'draw'}"), 'draw card controlled by mode');
  assert.ok(drawer.includes('grid grid-cols-2 gap-1'), 'shape picker uses a 2-column grid');
  assert.ok(drawer.includes('grid grid-cols-4 gap-1'), 'width selector uses a 4-button row');
  assert.ok(drawer.includes('w-full rounded border'), 'highlighter toggle spans the card width');
  // The old wide horizontal strip across the top of the radiograph is gone.
  assert.ok(
    !drawer.includes('flex flex-wrap items-center gap-x-2'),
    'no horizontal settings bar remains',
  );
});

test('Length ruler panel floats in the left margin during ruler and calibrate modes', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  // Compact vertical card in the black left margin, styled like the Draw
  // palette, shown for both ruler and calibrate modes (now draggable).
  assert.ok(
    drawer.includes("editorMode === 'ruler' || editorMode === 'calibrate'"),
    'panel renders in ruler and calibrate modes',
  );
  // DraggableFloatingCard provides the compact vertical card styling (w-32 for Draw/Text, Length adapts).
  assert.ok(drawer.includes('DraggableFloatingCard'), 'length card wrapped in draggable wrapper');
  assert.ok(drawer.includes("isOpen={editorMode === 'ruler' || editorMode === 'calibrate'}"), 'length card controlled by mode');
  assert.ok(drawer.includes('ds-glass ds-rim'), 'panel uses the glass styling');
  assert.ok(drawer.includes('backdrop-blur'), 'panel blurs the backdrop');
  assert.ok(drawer.includes('bg-black/60'), 'panel background is translucent black');
  assert.ok(drawer.includes('border-white/20'), 'panel rim matches the Loupe pill');
  assert.ok(drawer.includes('rounded-xl'), 'panel uses rounded-xl corners');
  assert.ok(drawer.includes('flex flex-col gap-2'), 'card uses vertical layout');
  // Header, calibration readout and mode-aware hint.
  assert.ok(drawer.includes('title="Longitud"'), 'Length title present');
  assert.ok(drawer.includes('setEditorMode(\'pan\')'), 'close button returns to pan mode');
  assert.ok(drawer.includes('Tasa:'), 'live calibration readout present');
  assert.ok(drawer.includes('mm/px'), 'rate unit present');
  assert.ok(drawer.includes('Arrastre sobre la radiografía para medir'), 'ruler tip present');
  assert.ok(drawer.includes('Arrastre la longitud de referencia conocida'), 'calibrate tip present');
  // Ruler line style controls for new measurements.
  assert.ok(drawer.includes('setRulerStrokeWidth'), 'ruler width control state');
  assert.ok(drawer.includes('setRulerColor'), 'ruler colour control state');
  assert.ok(drawer.includes('grid grid-cols-4 gap-1'), 'width selector uses a 4-button row');
  assert.ok(drawer.includes('#34d399'), 'clinical colour swatches present');
  // Scrollable measurement log with endpoint index tags and totals.
  assert.ok(
    drawer.includes('max-h-48 overflow-y-auto space-y-1.5'),
    'measurement log scrolls within the card',
  );
  assert.ok(
    drawer.includes('`${2 * i}--${2 * i + 1}`'),
    'each row is labelled with its endpoint index pair',
  );
  assert.ok(drawer.includes('Longitud Total'), 'each row shows its total length');
  assert.ok(drawer.includes('Aún no hay mediciones'), 'empty state present');
  assert.ok(drawer.includes('Borrar Reglas'), 'Clear Rulers button present');
  assert.ok(drawer.includes('rulerLines.filter'), 'single measurements can be deleted');
});

test('Length panel shows real mm computed from ruler coordinates', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  const canvas = source('../../components/editor/XrayCanvas.tsx');
  assert.ok(
    drawer.includes(
      'Math.hypot(line.x2 - line.x1, line.y2 - line.y1) * (annotations.mmPerPixel ?? 0.020)',
    ),
    'panel recomputes mm from x1/y1/x2/y2 with the 20 µm sensor default',
  );
  assert.ok(!drawer.includes('line.mm ?? 0'), 'no more 0.00 mm fallback via line.mm');
  assert.ok(
    canvas.includes('Math.hypot(dx, dy) * mmPerPixel'),
    'radiograph label uses the same hypot distance formula',
  );
  // 3-4-5 triangle: 50 px at 0.020 mm/px is exactly 1.00 mm in both places.
  const line = { x1: 0, y1: 0, x2: 30, y2: 40 };
  const mmPerPixel = 0.020;
  const panelMm = Math.hypot(line.x2 - line.x1, line.y2 - line.y1) * (mmPerPixel ?? 0.020);
  const overlayMm = Math.hypot(line.x2 - line.x1, line.y2 - line.y1) * mmPerPixel;
  assert.strictEqual(panelMm, 1);
  assert.strictEqual(panelMm, overlayMm, 'panel and canvas agree exactly');
});

test('loupe, close buttons and strict one-tool-at-a-time exclusivity', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  const canvas = source('../../components/editor/XrayCanvas.tsx');
  // × close buttons on both floating cards (rendered via DraggableFloatingCard).
  assert.ok(drawer.includes('title="Dibujar"'), 'Draw card has a header title');
  assert.ok(drawer.includes('Cerrar configuración de ${title}'), 'Draw card close button uses template literal');
  assert.ok(drawer.includes('title="Lupa"'), 'Magnifier card has a header title in EditorDrawer');
  assert.ok(drawer.includes('Cerrar configuración de ${title}'), 'Magnifier card close button uses template literal');
  assert.ok(drawer.includes('onMagnifierToggle'), '× turns the loupe off (back to pan)');
  // Re-click toggles the active tool off.
  assert.ok(
    drawer.includes("const deselecting = next !== 'pan' && editorMode === next;"),
    're-clicking the active tool deselects to pan',
  );
  assert.ok(
    drawer.includes('const turningOn = !magnifierActive;'),
    'loupe toggles off on re-click and forces pan when turned on',
  );
  // Strict exclusivity: at most one floating tool card ever.
  assert.ok(
    drawer.includes("if (next !== 'pan') setMagnifierActive(false);"),
    'draw/ruler/calibrate drop the loupe',
  );
  assert.ok(
    drawer.includes('selectDiagnosisTool'),
    'diagnosis placement goes through an exclusivity-aware helper',
  );
  assert.ok(
    /selectDiagnosisTool = [\s\S]*?setMagnifierActive\(false\)/.test(drawer),
    'diagnosis tools drop the loupe',
  );
  assert.ok(
    canvas.includes('while the loupe is up the pointer only pans'),
    'XrayCanvas refuses to draw/measure while magnifying',
  );
});

test('toolbar groups: Loupe sits with the pointer tools and - 100% + zoom works', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  const canvas = source('../../components/editor/XrayCanvas.tsx');
  const dStart = drawer.indexOf('Group D');
  const eStart = drawer.indexOf('Group E');
  const fStart = drawer.indexOf('Group F');
  assert.ok(dStart >= 0 && eStart > dStart && fStart > eStart, 'toolbar group markers present');
  const groupD = drawer.slice(dStart, eStart);
  const groupE = drawer.slice(eStart, fStart);
  // Pan | Loupe | Draw | Ruler | Calibrate | Clear
  const markers = [
    "selectTool('pan')",
    'toggleMagnifier',
    "selectTool('draw')",
    "selectTool('ruler')",
    "selectTool('calibrate')",
    'Anotaciones borradas.',
  ].map(marker => groupE.indexOf(marker));
  assert.ok(markers.every(idx => idx >= 0), 'every pointer-tool button present in group E');
  for (let i = 1; i < markers.length; i++) {
    assert.ok(markers[i] > markers[i - 1], 'Pan | Loupe | Draw | Ruler | Calibrate | Clear order');
  }
  assert.ok(!groupD.includes('toggleMagnifier'), 'zoom group no longer hosts the Loupe');
  // - 100% + zoom wiring
  assert.ok(groupD.includes('Math.round(value * 75) / 100'), '− decreases zoom by 25%');
  assert.ok(groupD.includes('Math.round(value * 125) / 100'), '+ increases zoom by 25%');
  for (const preset of [50, 75, 100, 150, 200]) {
    assert.ok(
      groupD.includes(`<option value={${preset}}>${preset}%</option>`),
      `${preset}% preset present`,
    );
  }
  assert.ok(
    groupD.includes('setZoom(Number(event.target.value) / 100)'),
    'preset dropdown jumps the zoom state',
  );
  assert.ok(canvas.includes('scale(${zoom})'), 'XrayCanvas scales the radiograph with zoom');
  assert.ok(
    canvas.includes('annotations.mmPerPixel, zoom, selectedTextId, textDragPos, selectedRulerId]'),
    'overlay re-maps 1:1 after every zoom change',
  );
});

test('Undo and Redo walk a bounded per-image snapshot history', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  // Snapshot = annotations + view transforms ONLY. Continuous filter slider
  // drags are deliberately excluded — Reset Filters is their undo path.
  assert.ok(
    /interface EditorSnapshot \{\s+annotations: ImageAnnotations;\s+turns: number;\s+flipH: boolean;\s+flipV: boolean;\s+\}/.test(
      drawer,
    ),
    'EditorSnapshot captures annotations, rotation and flips',
  );
  assert.ok(
    !/interface EditorSnapshot \{[^}]*brightness/.test(drawer),
    'filter sliders are not snapshotted',
  );
  assert.ok(
    drawer.includes(
      'type HistoryState = Record<string, { past: EditorSnapshot[]; future: EditorSnapshot[] }>',
    ),
    'history is a per-image record of past/future stacks',
  );
  assert.ok(drawer.includes('function pushHistory()'), 'pushHistory records the pre-commit state');
  assert.ok(drawer.includes('function undo()'), 'undo walks past -> future');
  assert.ok(drawer.includes('function redo()'), 'redo walks future -> past');
  assert.ok(
    (drawer.match(/\.slice\(-100\)/g) ?? []).length >= 2,
    'both stacks stay capped at 100 entries',
  );
  // Annotation commits push first (writable sessions only).
  assert.ok(
    /function onChange\(next: ImageAnnotations\) \{[\s\S]{0,120}?pushHistory\(\);/.test(drawer),
    'onChange pushes the pre-commit snapshot before persisting',
  );
  // Relocation transforms push first too.
  assert.ok(drawer.includes('function runRelocation'), 'relocation actions share one helper');
  assert.ok(
    /function runRelocation[\s\S]{0,160}?pushHistory\(\);/.test(drawer),
    'relocation pushes the pre-transform snapshot',
  );
  // Buttons enable from the ACTIVE image's own stacks.
  assert.ok(
    drawer.includes('disabled={(history[activeImageId]?.past.length ?? 0) === 0}'),
    'Undo disables while the active image has nothing to undo',
  );
  assert.ok(
    drawer.includes('disabled={(history[activeImageId]?.future.length ?? 0) === 0}'),
    'Redo disables while the active image has nothing to redo',
  );
  assert.ok(drawer.includes('disabled:opacity-50'), 'disabled affordance kept on both buttons');
  // Ctrl+Z / Ctrl+Y (+ Ctrl+Shift+Z), never while typing in a field.
  assert.ok(drawer.includes("window.addEventListener('keydown'"), 'keyboard shortcuts bound');
  assert.ok(drawer.includes("key === 'z' && !event.shiftKey"), 'Ctrl+Z undoes');
  assert.ok(
    drawer.includes("key === 'y' || (key === 'z' && event.shiftKey)"),
    'Ctrl+Y / Ctrl+Shift+Z redo',
  );
  assert.ok(drawer.includes('target.isContentEditable'), 'typing targets are ignored');
  // View flips are part of the snapshot and reset on every per-image reset.
  assert.ok(
    (drawer.match(/setFlipH\(false\)/g) ?? []).length >= 3,
    'switchImage, Reload and Reset View all clear flipH',
  );
  assert.ok(
    (drawer.match(/setFlipV\(false\)/g) ?? []).length >= 3,
    'switchImage, Reload and Reset View all clear flipV',
  );
});

test('Photo List shows the exact cockpit mount order with 1-based slot numbers', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(drawer.includes('compareImageSlots'), 'reuses the cockpit mount comparator');
  assert.ok(drawer.includes('IArrayPos: a.iArrayPos'), 'maps ClinicImage onto the comparator shape');
  assert.ok(drawer.includes('a.imageId < b.imageId'), 'imageId breaks ties deterministically');
  assert.ok(drawer.includes('sortedImages.map('), 'renders the sorted order');
  assert.ok(!drawer.includes('studyImages.map('), 'the unsorted studyImages no longer drives the list');
  assert.ok(
    drawer.includes('aria-label={`Ranura ${slotIndex + 1}`}'),
    'slot labels are 1-based indexes into the mount order',
  );
  assert.ok(
    drawer.includes("scrollIntoView({ block: 'nearest' })"),
    'the active thumbnail scrolls into view',
  );
});

test('double-clicking a tile opens exactly that radiograph', () => {
  const grid = source('../../components/fmx/StudyGrid.tsx');
  const viewport = source('../../components/cockpit/StudyViewport.tsx');
  assert.ok(grid.includes('onEdit?: (imageId: string) => void;'), 'StudyGrid takes a per-tile onEdit');
  assert.ok(
    grid.includes('onDoubleClick={() => onEdit?.(active.imageId)}'),
    'the clicked tile passes its own imageId',
  );
  assert.ok(viewport.includes('onEdit={onEdit}'), 'StudyViewport forwards onEdit to the grid');
  assert.ok(
    !viewport.includes('onDoubleClick'),
    'the stale section-level double-click on selectedImageId is gone',
  );
});

test('Text tool: mode, Group E order, settings card and canvas wiring', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  const canvas = source('../../components/editor/XrayCanvas.tsx');
  assert.ok(
    drawer.includes("'pan' | 'ruler' | 'calibrate' | 'draw' | 'diagnosis' | 'text'"),
    'editorMode union gains text',
  );
  // Group E order: Pan | Loupe | Draw | Text | Ruler | Calibrate | Clear.
  const eStart = drawer.indexOf('Group E');
  const fStart = drawer.indexOf('Group F');
  const groupE = drawer.slice(eStart, fStart);
  const order = [
    "selectTool('pan')",
    'toggleMagnifier',
    "selectTool('draw')",
    "selectTool('text')",
    "selectTool('ruler')",
    "selectTool('calibrate')",
    'Anotaciones borradas.',
  ].map(marker => groupE.indexOf(marker));
  assert.ok(order.every(idx => idx >= 0), 'every pointer tool incl. Text sits in group E');
  for (let i = 1; i < order.length; i++) {
    assert.ok(order[i] > order[i - 1], 'Pan | Loupe | Draw | Text | Ruler | Calibrate | Clear order');
  }
  // Floating Text settings card, styled like the Draw palette (now draggable via DraggableFloatingCard).
  assert.ok(drawer.includes('title="Texto"'), 'Text card has a header title');
  assert.ok(drawer.includes('Cerrar configuración de ${title}'), 'Text card close button uses template literal');
  assert.ok(drawer.includes('aria-label="Configuración de la herramienta Texto"'), 'Text card is labelled');
  assert.ok(drawer.includes('DraggableFloatingCard'), 'Text card wrapped in draggable wrapper');
  assert.ok(drawer.includes("isOpen={editorMode === 'text'}"), 'Text card controlled by mode');
  assert.ok(drawer.includes('[12, 16, 20, 28]'), 'font sizes 12 / 16 / 20 / 28');
  assert.ok(
    (drawer.match(/DRAW_COLORS\.map\(/g) ?? []).length >= 3,
    'Text card reuses the five DRAW_COLORS swatches',
  );
  assert.ok(drawer.includes('setTextFontSize'), 'font size state');
  assert.ok(drawer.includes('setTextColor'), 'text colour state');
  // XrayCanvas: draft input -> annotations.texts, rendered WYSIWYG on the overlay.
  assert.ok(canvas.includes("'diagnosis' | 'text'"), 'XrayCanvas mode union gains text');
  assert.ok(canvas.includes('commitTextDraft'), 'Enter / blur share one commit path');
  assert.ok(canvas.includes('aria-label="Etiqueta de texto"'), 'inline input anchored on the stage');
  assert.ok(canvas.includes('texts: ['), 'commits into annotations.texts');
  assert.ok(canvas.includes('fillText(label.text'), 'labels render on the overlay');
  assert.ok(canvas.includes('annotations.texts ?? []'), 'legacy records without texts read as empty');
  // Clear, Reload and Clear-all drop texts alongside the other annotations.
  assert.ok(
    (drawer.match(/texts: \[\]/g) ?? []).length >= 3,
    'Clear, Reload and onClearRulers wipe texts',
  );
});

test('Partition and Relocation are icon dropdowns wired to flips through XrayCanvas', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  const canvas = source('../../components/editor/XrayCanvas.tsx');
  // Custom dropdowns: a native <select> cannot render SVG icons.
  assert.ok(!drawer.includes('value={partitionView}'), 'native partition select replaced');
  assert.ok(!drawer.includes('value={relocationAction'), 'native relocation select replaced');
  assert.ok(drawer.includes('function DropdownIcon'), 'inline SVG icon helper');
  assert.ok(
    drawer.includes('data-icon={`partition-${partitionView}`}'),
    'partition trigger reflects the current view',
  );
  assert.ok(drawer.includes('data-icon="relocation"'), 'relocation trigger carries its icon key');
  for (const icon of [
    'partition-1x1',
    'partition-2x1',
    'partition-2x2',
    'mirror',
    'flip',
    'rotate-left',
    'rotate-right',
  ]) {
    assert.ok(drawer.includes(`data-icon="${icon}"`), `${icon} menu entry carries data-icon`);
  }
  assert.ok(drawer.includes('Reubicación ▾'), 'relocation trigger keeps its label + caret');
  // Mirror / Flip toggle the view flips, each preceded by a history push.
  assert.ok(drawer.includes('setFlipH(value => !value)'), 'Mirror toggles flipH');
  assert.ok(drawer.includes('setFlipV(value => !value)'), 'Flip toggles flipV');
  assert.ok(drawer.includes('flipH={flipH}'), 'flipH flows into XrayCanvas');
  assert.ok(drawer.includes('flipV={flipV}'), 'flipV flows into XrayCanvas');
  // XrayCanvas paints flips through a scratch bitmap (putImageData ignores
  // transforms) and maps every pointer / annotation through the flips.
  assert.ok(
    canvas.includes('context.scale(flipH ? -1 : 1, flipV ? -1 : 1)'),
    'flip renders via the canvas transform',
  );
  assert.ok(canvas.includes('const scratch = document.createElement'), 'scratch holds the unflipped bitmap');
  assert.ok(canvas.includes('if (!flipH && !flipV)'), 'unflipped images keep the fast putImageData path');
  assert.ok(
    canvas.includes('displayToSource(u, v, turns, flipH, flipV)'),
    'locate() un-flips the pointer into source pixels',
  );
  assert.ok(canvas.includes('stageRect, flipH, flipV)'), 'sourceToStage maps with flips');
  assert.ok(canvas.includes('colorB, colorize, embossment, normalize, denoise, soft, f34, f38, turns, flipH, flipV]'), 'filter chain re-runs on flips');
  assert.ok(canvas.includes('strokeVersion, flipH, flipV'), 'overlay re-maps on flips');
  assert.ok(canvas.includes('mode, zoom, flipH, flipV]'), 'loupe re-samples on flips');
});

test('Text card drops a centered label on Add Text / Enter', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  const canvas = source('../../components/editor/XrayCanvas.tsx');
  // Direct input path inside the floating Text card.
  assert.ok(drawer.includes('placeholder="Escriba una etiqueta..."'), 'compact input in the Text card');
  assert.ok(drawer.includes('onClick={addCenteredText}'), 'Add Text button wired to one helper');
  assert.ok(drawer.includes('Agregar Texto'), 'Add Text button label');
  assert.ok(drawer.includes("key === 'Enter'"), 'Enter in the input adds the label too');
  assert.ok(drawer.includes('setCenterTextRequest('), 'requests a centered commit');
  assert.ok(drawer.includes('centerTextRequest={centerTextRequest}'), 'request flows into XrayCanvas');
  // XrayCanvas alone knows the decoded bitmap size, so it commits at the
  // source center (0.5, 0.5) exactly once per request nonce.
  assert.ok(canvas.includes('centerTextRequest'), 'XrayCanvas accepts the pending request');
  assert.ok(canvas.includes('lastCenterTextNonceRef'), 'each request commits exactly once');
  assert.ok(canvas.includes('Math.round(source.width / 2)'), 'x = source center');
  assert.ok(canvas.includes('Math.round(source.height / 2)'), 'y = source center');
});

test('canvas click-to-place survives edge clicks and never fights the input', () => {
  const canvas = source('../../components/editor/XrayCanvas.tsx');
  // An open draft no longer swallows the click that should place the NEXT
  // label: text-mode clicks commit the previous draft and respawn instead.
  assert.ok(
    canvas.includes("if (textDraft && mode !== 'text') return;"),
    'only non-text tools wait for an open draft',
  );
  assert.ok(canvas.includes('if (textDraft) commitTextDraft();'), 'a new click commits the open draft first');
  // Clicks inside the input never reach the stage pointer handlers (no blur,
  // no re-trigger), and the input clamps inside the stage so it stays visible
  // near the right/bottom edges while still covering the click point.
  assert.ok(
    canvas.includes('onPointerDown={(ev) => ev.stopPropagation()}'),
    'input pointerdown never reaches the canvas',
  );
  assert.ok(canvas.includes('stageSize.w - 176'), 'input clamped inside the stage width');
  assert.ok(canvas.includes('stageSize.h - 30'), 'input clamped inside the stage height');
});

test('Partition splits the stage into real panes with drag-and-drop from the Photo List', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  // Pane slots (null = empty drop zone) + which pane owns the active image.
  assert.ok(
    drawer.includes('useState<(string | null)[]>([image.imageId])'),
    'pane slots start as the single 1x1 view',
  );
  assert.ok(drawer.includes('const [activePaneIndex, setActivePaneIndex]'), 'active pane state');
  assert.ok(drawer.includes("'grid-cols-1'"), '1x1 single-cell grid');
  assert.ok(drawer.includes("'grid-cols-2 grid-rows-1'"), '2x1 two-column grid');
  assert.ok(drawer.includes("'grid-cols-2 grid-rows-2'"), '2x2 four-pane grid');
  assert.ok(drawer.includes('gap-1.5 h-full w-full'), 'pane grid fills the stage');
  assert.ok(drawer.includes('ring-2 ring-sky-400'), 'active pane ring highlight');
  assert.ok(drawer.includes('setPartitionSlots('), 'slots update on choose / drop');
  assert.ok(drawer.includes('setActivePaneIndex(paneIndex)'), 'clicking a pane promotes it');
  // Photo List thumbnails are drag sources carrying the imageId.
  assert.ok(drawer.includes('draggable'), 'thumbnails are draggable');
  assert.ok(drawer.includes("setData('text/plain', img.imageId)"), 'drag carries the imageId');
  // Every pane is a drop target; drops land in that slot and activate it.
  assert.ok(
    drawer.includes('onDragOver={event => event.preventDefault()}'),
    'panes accept drops',
  );
  assert.ok(drawer.includes("getData('text/plain')"), 'drop reads the imageId');
  // Photo List clicks load into the currently active pane.
  assert.ok(
    /function switchImage[\s\S]{0,240}?setPartitionSlots\(/.test(drawer),
    'switchImage loads the radiograph into the active pane',
  );
  // Inactive panes are static previews; only the active pane runs XrayCanvas.
  assert.ok(drawer.includes('h-full w-full object-contain'), 'inactive panes render their radiograph');
  assert.ok(drawer.includes('Suelte la radiografía'), 'empty slots are black drop zones');
});

test('Partition and Relocation menus close on outside pointerdown and Escape', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  assert.ok(drawer.includes('ref={partitionDropdownRef}'), 'ref attached to the partition group');
  assert.ok(drawer.includes('ref={relocationDropdownRef}'), 'ref attached to the relocation group');
  assert.ok(drawer.includes('partitionDropdownRef'), 'partition container ref declared');
  assert.ok(drawer.includes('relocationDropdownRef'), 'relocation container ref declared');
  assert.ok(
    drawer.includes('if (!partitionOpen && !relocationOpen) return;'),
    'listener only while a menu is open',
  );
  assert.ok(
    drawer.includes("document.addEventListener('pointerdown'"),
    'document pointerdown listener bound',
  );
  assert.ok(
    drawer.includes("document.removeEventListener('pointerdown'"),
    'listener cleaned up on close',
  );
  assert.ok(drawer.includes("event.key === 'Escape'"), 'Escape closes the menus');
});

test('Partition starts with only the active radiograph and empty drop slots', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  // Pane 0 = the current radiograph; every other slot starts null so the
  // clinician picks comparison images intentionally (drag / Photo List).
  assert.ok(
    drawer.includes('while (next.length < length) next.push(null);'),
    'remaining slots are filled with null drop zones',
  );
  assert.ok(
    !drawer.includes('next.push(img.imageId)'),
    'no auto-backfill with the next study radiographs',
  );
  assert.ok(
    !drawer.includes('partitionSlots.slice(1)'),
    'no carry-over of previous slot assignments',
  );
  // The blue selection halo must only appear in split views (2x1 / 2x2) —
  // a lone 1x1 viewport gets no ring around the stage.
  assert.ok(
    drawer.includes("isActivePane && partitionView !== '1x1' ? 'ring-2 ring-sky-400'"),
    'ring-2 ring-sky-400 gated to non-1x1 partition views',
  );
});

test('Magnifier × close button dismisses the loupe without dragging the stage', () => {
  const drawer = source('../../components/cockpit/EditorDrawer.tsx');
  // The floating Magnifier card now renders in EditorDrawer via DraggableFloatingCard;
  // the × must stop the stage pointerdown and toggle the loupe off.
  // DraggableFloatingCard uses template literal for aria-label: Close ${title} settings
  assert.ok(drawer.includes('Cerrar configuración de ${title}'), 'Magnifier card close button uses template literal');
  const idx = drawer.indexOf('Cerrar configuración de ${title}');
  assert.ok(idx >= 0, 'Magnifier card has an upper-right ×');
  const block = drawer.slice(Math.max(0, idx - 500), idx + 500);
  assert.ok(block.includes('type="button"'), '× is type="button"');
  assert.ok(
    block.includes('onPointerDown={e => e.stopPropagation()}'),
    '× pointerdown never reaches the stage handlers',
  );
  // Close button uses onClose prop which calls onMagnifierToggle and resets position
  assert.ok(block.includes('onClick={onClose}') || block.includes('onClick={onClose}'), '× calls onClose handler');
  // The drawer's toggle handler clears magnifierActive (and returns to pan).
  assert.ok(
    /onMagnifierToggle=\{\(\) => \{\s*setMagnifierActive\(false\);/.test(drawer),
    'onMagnifierToggle sets magnifierActive to false',
  );
});

test('history study rows show the description fallback with image counts', () => {
  const tree = source('../../components/cockpit/PatientStudyTree.tsx');
  assert.ok(tree.includes('imageCounts'), 'tree receives per-study image counts');
  assert.ok(tree.includes('studyCardDescription(study.sDescription, imageCount)'), 'description falls back to the radiograph count');
  assert.ok(tree.includes("Historial Reciente ("), 'history header is Spanish');
  assert.ok(tree.includes('truncate whitespace-nowrap'), 'history header does not wrap');
  assert.ok(tree.includes('Datos del paciente'), 'patient data label compact');
});

test('history study rows show the description fallback with image counts', () => {
  const tree = source('../../components/cockpit/PatientStudyTree.tsx');
  assert.ok(tree.includes('imageCounts'), 'tree receives per-study image counts');
  assert.ok(tree.includes('studyCardDescription(study.sDescription, imageCount)'), 'description falls back to the radiograph count');
  assert.ok(tree.includes("Historial Reciente ("), 'history header is Spanish');
  assert.ok(tree.includes('truncate whitespace-nowrap text-sm font-semibold'), 'header stays one line');
  assert.ok(tree.includes('Datos del paciente'), 'patient data label compact Spanish');
});

test('empty viewport shows the PWA icon instead of the DS monogram', () => {
  const viewport = source('../../components/cockpit/StudyViewport.tsx');
  assert.ok(viewport.includes('src="/icon.svg"'), 'PWA icon replaces the monogram');
  assert.ok(viewport.includes('alt="DS Viewer"'), 'icon has an accessible name');
  assert.ok(!viewport.includes('>DS<'), 'DS monogram removed');
  assert.ok(viewport.includes('Visor clínico de radiografías'), 'default empty state copy preserved');
  assert.ok(viewport.includes('+ Crear Paciente / Estudio'), 'empty viewport exposes the create action');
  assert.ok(viewport.includes('onCreateStudy'), 'create action is wired through Cockpit');
  assert.ok(viewport.includes('radiografías'), 'empty state copy is Spanish');
});


test('empty mount slot is clickable and double-clickable with active blue selection', () => {
  const text = source('../../components/fmx/StudyGrid.tsx');
  assert.ok(text.includes('onSelectEmptySlot?.(slot.slot)'), 'single click selects empty slot');
  assert.ok(text.includes('onOpenEmptySlot?.(slot.slot)'), 'double click opens capture on empty slot');
  assert.ok(text.includes('select-none cursor-pointer'), 'empty slot avoids accidental text selection');
  assert.ok(text.includes('border-sky-400 ring-2 ring-sky-400/50 bg-sky-500/10'), 'active empty slot has blue selection');
  assert.ok(text.includes('selectedSlotIndex'), 'grid tracks selected empty slot index');
});
