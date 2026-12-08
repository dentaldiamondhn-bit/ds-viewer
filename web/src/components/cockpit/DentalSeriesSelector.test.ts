import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DENTAL_SERIES,
  findSeries,
  seriesLabel,
  type DentalSeries,
} from '../../lib/ds-viewer/dentalSeries.ts';

const EXPECTED: Array<[key: string, sAlignment: number, label: string]> = [
  ['18', 18, '18 imágenes (FMX)'],
  ['15', 15, '15 imágenes (FMX)'],
  ['2 * 2', 4, '2 filas, 2 columnas'],
  ['1 * 2', 2, '1 fila, 2 columnas'],
  ['4 * 5', 20, '4 filas, 5 columnas'],
  ['4 + 1', 5, '1 superior, 4 inferiores'],
  ['Edo-FMX', 7, 'Edo-FMX (+ cruz)'],
  ['4-BWW', 6, '4-BWW (aletas posteriores)'],
];

test('DentalSeriesSelector exposes all eight legacy series', () => {
  assert.equal(DENTAL_SERIES.length, EXPECTED.length);
  for (const [key, sAlignment, label] of EXPECTED) {
    const series = DENTAL_SERIES.find((s) => s.key === key);
    assert.ok(series, `${key} series should exist`);
    assert.equal(series!.sAlignment, sAlignment, `${key} SAlignment should be ${sAlignment}`);
    assert.equal(series!.label, label, `${key} label should be ${label}`);
    assert.equal(series!.slots.length, series!.slots.filter(Number.isFinite).length);
  }
});

test('findSeries resolves each SAlignment code to its series', () => {
  for (const [key, sAlignment, label] of EXPECTED) {
    const series = findSeries(sAlignment);
    assert.ok(series, `findSeries(${sAlignment}) should resolve`);
    assert.equal(series!.key, key);
    assert.equal(series!.label, label);
  }
  assert.equal(findSeries(999), undefined);
});

test('seriesLabel returns the label for a known code and falls back otherwise', () => {
  assert.equal(seriesLabel(18), '18 imágenes (FMX)');
  assert.equal(seriesLabel(2), '1 fila, 2 columnas');
  assert.equal(seriesLabel(999), 'SAlignment 999');
});

test('slot counts match declared geometry', () => {
  const cases: Array<[number, number]> = [
    [18, 18],
    [15, 15],
    [4, 4],
    [2, 2],
    [20, 20],
    [5, 5],
    [7, 6],
    [6, 4],
  ];
  for (const [sAlignment, expectedSlots] of cases) {
    const series = findSeries(sAlignment);
    assert.ok(series, `series for SAlignment ${sAlignment} should exist`);
    assert.equal(series!.slots.length, expectedSlots);
  }
});

test('zero writes to patients — selector only reads legacy SAlignment codes', () => {
  const source = readFileSync(
    new URL('./DentalSeriesSelector.tsx', import.meta.url),
    'utf8'
  );
  assert.doesNotMatch(source, /patients/);
  assert.doesNotMatch(source, /SUPABASE_SERVICE_ROLE_KEY/);
});
