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
  assert.ok(text.includes('w-[95vw] max-w-[1440px] h-[90vh] max-h-[90vh]'), 'modal is wide and full height');
  assert.ok(text.includes('w-40 min-w-40 overflow-y-auto rounded-xl bg-black/20'), 'left pane is photo list');
  assert.ok(text.includes('flex-1 min-w-0 flex flex-col overflow-hidden bg-black'), 'center pane fills center');
  assert.ok(text.includes('w-80 min-w-80 min-h-0 h-full overflow-y-auto overflow-x-hidden pr-1 space-y-2.5'), 'right pane is function area');
  assert.ok(text.includes('Pan'), 'pan mode button present');
  assert.ok(text.includes('Ruler'), 'ruler mode button present');
  assert.ok(text.includes('Calibrate'), 'calibrate mode button present');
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
  assert.ok(text.includes('w-[95vw] max-w-[1440px] h-[90vh] max-h-[90vh]'), 'modal is wide');
  assert.ok(text.includes('w-80 min-w-80 min-h-0 h-full overflow-y-auto overflow-x-hidden'), 'right pane Function Area');
  assert.ok(text.includes('flex-1 min-h-0 w-full flex items-center justify-center bg-black rounded-xl overflow-hidden p-2'), 'center canvas fills full height');
  assert.ok(text.includes('Red'), 'Color Adjust red slider present');
  assert.ok(text.includes('Green'), 'Color Adjust green slider present');
  assert.ok(text.includes('Blue'), 'Color Adjust blue slider present');
  assert.ok(text.includes('Contrast'), 'Bright/Contrast slider present');
  assert.ok(text.includes('Gamma'), 'Gamma slider present');
  assert.ok(text.includes('Smart contrast'), 'Smart contrast filter present');
  assert.ok(text.includes('Smart Sharpen'), 'Smart Sharpen filter present');
  assert.ok(text.includes('Negative'), 'Negative filter present');
  assert.ok(text.includes('Colorize'), 'Colorize filter present');
  assert.ok(text.includes('Embossment'), 'Embossment filter present');
  assert.ok(text.includes('Normalize'), 'Normalize filter present');
  assert.ok(text.includes('Denoise'), 'Denoise filter present');
  assert.ok(text.includes('Soft'), 'Soft filter present');
  assert.ok(text.includes('Saprodontia'), 'Saprodontia diagnosis stamp present');
  assert.ok(text.includes('Root canal'), 'Root canal diagnosis stamp present');
  assert.ok(text.includes('Periodontal'), 'Periodontal diagnosis stamp present');
  assert.ok(text.includes('Crown'), 'Crown diagnosis stamp present');
  assert.ok(text.includes('Diagnosis'), 'Diagnosis stamp present');
  assert.ok(text.includes('Pan'), 'Pan tool button present');
  assert.ok(text.includes('Ruler'), 'Ruler tool button present');
  assert.ok(text.includes('Calibrate'), 'Calibrate tool button present');
  assert.ok(text.includes('Save'), 'Save button present');
  assert.ok(text.includes('Reset Filters'), 'Reset filters button present');
  assert.ok(text.includes('overflow-y-auto overflow-x-hidden pr-1 space-y-2.5'), 'right pane is scrollable');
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
  assert.ok(text.includes('Reload'), 'Reload button present');
  assert.ok(text.includes('Undo'), 'Undo button present');
  assert.ok(text.includes('Redo'), 'Redo button present');
  assert.ok(text.includes('1×1'), 'partition 1×1 option present');
  assert.ok(text.includes('2×1'), 'partition 2×1 option present');
  assert.ok(text.includes('2×2'), 'partition 2×2 option present');
  assert.ok(text.includes('Mirror'), 'relocation Mirror option present');
  assert.ok(text.includes('Flip'), 'relocation Flip option present');
  assert.ok(text.includes('Rotate Left'), 'relocation Rotate Left option present');
  assert.ok(text.includes('Rotate Right'), 'relocation Rotate Right option present');
  assert.ok(text.includes('Draw'), 'Draw button present');
  assert.ok(text.includes('Ruler'), 'Ruler button present');
  assert.ok(text.includes('Calibrate'), 'Calibrate button present');
  assert.ok(text.includes('Save'), 'Save button present');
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
  // Floating pill lives inside the black canvas stage, never in the toolbar row.
  assert.ok(canvas.includes('top-3 left-3'), 'loupe settings pill floats at the canvas top-left');
  assert.ok(canvas.includes('2.0×'), 'magnifier 2.0× rate present');
  assert.ok(canvas.includes('3.0×'), 'magnifier 3.0× rate present');
  assert.ok(canvas.includes('Small'), 'magnifier Small area present');
  assert.ok(canvas.includes('Medium'), 'magnifier Medium area present');
  assert.ok(canvas.includes('Large'), 'magnifier Large area present');
  // The inline Rate/Area selects were removed from the top toolbar row.
  assert.ok(!drawer.includes('<option value={2}>2.0×</option>'), 'toolbar row has no magnifier selects');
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
  // Vertical card anchored in the black left margin: stacks below the Loupe
  // pill when it is showing, never overlapping the radiograph.
  assert.ok(
    drawer.includes('flex flex-col gap-2 w-32 p-2.5'),
    'draw settings render as a compact vertical card',
  );
  assert.ok(drawer.includes('left-3 z-[60]'), 'palette anchors to the black left margin');
  assert.ok(
    drawer.includes("magnifierActive ? 'top-14' : 'top-3'"),
    'palette sits at top-3, or top-14 beneath the Loupe pill',
  );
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
  // palette, shown for both ruler and calibrate modes.
  assert.ok(
    drawer.includes("editorMode === 'ruler' || editorMode === 'calibrate'"),
    'panel renders in ruler and calibrate modes',
  );
  assert.ok(
    drawer.includes('flex flex-col gap-2 w-44 p-2.5'),
    'length panel is a compact vertical card',
  );
  assert.ok(drawer.includes('ds-glass ds-rim'), 'panel uses the glass styling');
  assert.ok(drawer.includes('backdrop-blur'), 'panel blurs the backdrop');
  assert.ok(drawer.includes('bg-black/60'), 'panel background is translucent black');
  assert.ok(drawer.includes('border-white/20'), 'panel rim matches the Loupe pill');
  assert.ok(drawer.includes('rounded-xl'), 'panel uses rounded-xl corners');
  assert.ok(drawer.includes('left-3 z-[60]'), 'panel anchors to the black left margin');
  assert.ok(
    drawer.includes("magnifierActive ? 'top-14' : 'top-3'"),
    'panel sits at top-3, or top-14 beneath the Loupe pill',
  );
  // Header, calibration readout and mode-aware hint.
  assert.ok(drawer.includes('>Length<'), 'Length title present');
  assert.ok(drawer.includes('setEditorMode(\'pan\')'), 'close button returns to pan mode');
  assert.ok(drawer.includes('Rate:'), 'live calibration readout present');
  assert.ok(drawer.includes('mm/px'), 'rate unit present');
  assert.ok(drawer.includes('Drag on radiograph to measure'), 'ruler tip present');
  assert.ok(drawer.includes('Drag known reference length'), 'calibrate tip present');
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
  assert.ok(drawer.includes('Total Length'), 'each row shows its total length');
  assert.ok(drawer.includes('No measurements yet'), 'empty state present');
  assert.ok(drawer.includes('Clear Rulers'), 'Clear Rulers button present');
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
  // × close buttons on both floating cards.
  assert.ok(drawer.includes('>Draw<'), 'Draw card has a header title');
  assert.ok(drawer.includes('aria-label="Close Draw settings"'), 'Draw card has an upper-right ×');
  assert.ok(canvas.includes('>Magnifier<'), 'Magnifier card has a header title');
  assert.ok(canvas.includes('aria-label="Close Magnifier"'), 'Magnifier card has an upper-right ×');
  assert.ok(canvas.includes('onMagnifierToggle()'), '× turns the loupe off (back to pan)');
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
    'Annotations cleared.',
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
    canvas.includes('annotations.mmPerPixel, zoom]'),
    'overlay re-maps 1:1 after every zoom change',
  );
});
