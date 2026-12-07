import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLINICAL_PRESETS,
  applyClinicalPreset,
  findClinicalPreset,
  type EnhancementPreset,
} from './clinicalPresets.ts';
import { emptyAnnotations } from './annotations.ts';

test('clinical presets expose the six DS Viewer pretreatment presets', () => {
  const names = CLINICAL_PRESETS.map(p => p.name);
  assert.deepEqual(names, [
    'Original',
    'Endodoncia Alto Contraste',
    'Detalle Óseo Periodontal',
    'Dentina / Caries',
    'Negativo',
    'Nitidez',
  ]);
});

test('original preset is a neutral, non-destructive identity', () => {
  const original = findClinicalPreset('Original')!;
  assert.equal(original.brightness, 0);
  assert.equal(original.contrast, 1);
  assert.equal(original.gamma, 1);
  assert.equal(original.clahe, false);
  assert.equal(original.sharpen, false);
  assert.equal(original.invert, false);
});

test('endo high-contrast raises contrast and lowers gamma with CLAHE', () => {
  const endo = findClinicalPreset('Endodoncia Alto Contraste')!;
  assert.ok(endo.contrast > 1);
  assert.ok(endo.gamma < 1);
  assert.equal(endo.clahe, true);
});

test('invert preset only flips invert', () => {
  const invert = findClinicalPreset('Negativo')!;
  assert.equal(invert.invert, true);
  assert.equal(invert.contrast, 1);
  assert.equal(invert.clahe, false);
});

test('sharpen preset only enables sharpen', () => {
  const sharpen = findClinicalPreset('Nitidez')!;
  assert.equal(sharpen.sharpen, true);
  assert.equal(sharpen.clahe, false);
  assert.equal(sharpen.invert, false);
});

test('applyClinicalPreset appends the preset without mutating the input', () => {
  const annotations = emptyAnnotations();
  const before = structuredClone(annotations);
  const next = applyClinicalPreset(annotations, findClinicalPreset('Nitidez')!);
  assert.notEqual(next, annotations);
  assert.equal(next.presets.length, 1);
  assert.equal(next.presets[0]!.name, 'Nitidez');
  // Input unchanged.
  assert.deepEqual(annotations, before);
});

test('findClinicalPreset returns undefined for an unknown name', () => {
  assert.equal(findClinicalPreset('Not a preset'), undefined);
});
