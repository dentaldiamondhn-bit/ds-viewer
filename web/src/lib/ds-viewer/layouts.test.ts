import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FMX_SLOTS,
  compareImageSlots,
  groupBySlot,
  resolveLayout,
  type SortableImage,
} from './layouts.ts';

test('exact layouts resolve to the verified geometry', () => {
  const expected = new Map([
    [2,  { kind: 'grid', rows: 1, cols: 2, slots: 2 }],
    [4,  { kind: 'grid', rows: 2, cols: 2, slots: 4 }],
    [5,  { kind: 'split', rows: 2, cols: 4, slots: 5 }],
    [6,  { kind: 'grid', rows: 1, cols: 4, slots: 4 }],
    [18, { kind: 'fmx', rows: 3, cols: 6, slots: 18 }],
    [20, { kind: 'grid', rows: 4, cols: 5, slots: 20 }],
  ]);
  for (const [code, shape] of expected) {
    const layout = resolveLayout(code);
    assert.equal(layout.kind, shape.kind, `code ${code}`);
    assert.equal(layout.rows, shape.rows, `code ${code}`);
    assert.equal(layout.cols, shape.cols, `code ${code}`);
    assert.equal(layout.slots, shape.slots, `code ${code}`);
  }
});

test('code 7 and unknown codes use the geometry-free responsive fallback', () => {
  for (const code of [7, 8, 999, null, undefined]) {
    const layout = resolveLayout(code);
    assert.equal(layout.kind, 'responsive');
    assert.equal(layout.slots, 0);
  }
  assert.equal(resolveLayout(7).label, '+');
});

test('FMX slot metadata carries the anatomical and bitewing groups', () => {
  assert.equal(FMX_SLOTS.length, 18);
  assert.deepEqual([...FMX_SLOTS[14]!.teeth], [1, 2, 3, 32, 31, 30]);
  assert.deepEqual([...FMX_SLOTS[17]!.teeth], [14, 15, 16, 19, 18, 17]);
  for (const slot of FMX_SLOTS) {
    assert.equal(slot.pos, FMX_SLOTS.indexOf(slot));
  }
});

test('fallback sort is deterministic by IArrayPos then date then id', () => {
  const rows: SortableImage[] = [
    { ImageID: 9, IArrayPos: null, ImageDate: '2020-01-01' },
    { ImageID: 2, IArrayPos: 3, ImageDate: '2020-01-02' },
    { ImageID: 1, IArrayPos: 3, ImageDate: '2020-01-01' },
    { ImageID: 8, IArrayPos: 1, ImageDate: '2020-01-01' },
  ];
  const sorted = [...rows].sort(compareImageSlots).map((r) => r.ImageID);
  assert.deepEqual(sorted, [8, 1, 2, 9]);
});

test('retakes sharing IArrayPos stack into one slot', () => {
  const rows = [
    { ImageID: 35, IArrayPos: 8, ImageDate: '2021-06-12 08:49:59' },
    { ImageID: 37, IArrayPos: 8, ImageDate: '2021-06-12 08:52:09' },
    { ImageID: 36, IArrayPos: 9, ImageDate: '2021-06-12 08:50:37' },
  ];
  const slots = groupBySlot(rows, resolveLayout(18));
  assert.equal(slots.length, 2);
  assert.deepEqual(slots[0]!.images.map((i) => i.ImageID), [35, 37]);
  assert.deepEqual(slots[1]!.images.map((i) => i.ImageID), [36]);
});

test('responsive fallback gives every image its own ordered slot', () => {
  const rows = [
    { ImageID: 47, IArrayPos: 2, ImageDate: '2016-02-18' },
    { ImageID: 45, IArrayPos: 0, ImageDate: '2016-02-18' },
    { ImageID: 46, IArrayPos: 1, ImageDate: '2016-02-18' },
  ];
  const slots = groupBySlot(rows, resolveLayout(7));
  assert.deepEqual(slots.map((s) => s.images[0]!.ImageID), [45, 46, 47]);
  assert.deepEqual(slots.map((s) => s.slot), [0, 1, 2]);
});
