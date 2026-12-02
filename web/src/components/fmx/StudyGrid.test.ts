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
    annotations: { calibration: null, rulerLines: [], presets: [] },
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
  assert.ok(text.includes('flex-1 min-w-0 overflow-hidden relative bg-black'), 'center pane fills center');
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
