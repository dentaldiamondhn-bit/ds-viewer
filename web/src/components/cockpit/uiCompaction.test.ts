import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function source(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

test('sync card uses compact Spanish labels and no-wrap metrics', () => {
  const s = source('./SyncStorageCard.tsx');
  assert.ok(s.includes('Estudios activos'));
  assert.match(s, /Im.genes activas/);
  assert.ok(s.includes('>Cola<'));
  assert.ok(s.includes('en cola'));
  assert.ok(s.includes('whitespace-nowrap'));
  assert.ok(s.includes('Papelera ('));
  assert.doesNotMatch(s, /Estado de Sincronizaci/);
  assert.doesNotMatch(s, /Cola de salida/);
});

test('image inspector uses compact label and controlled collapsed state', () => {
  const s = source('./ImageInspector.tsx');
  assert.ok(s.includes('Info de Imagen'));
  assert.ok(s.includes('collapsed?: boolean'));
  assert.ok(s.includes('onCollapsedChange'));
  assert.doesNotMatch(s, /Informaci.n de Imagen/);
});

test('odontogram bar uses Spanish dentition labels and DENTICION header', () => {
  const s = source('./OdontogramBar.tsx');
  assert.ok(s.includes('Permanente'));
  assert.ok(s.includes('Temporal'));
  assert.ok(s.includes('Valor original'));
  assert.ok(s.includes('DENTICI\u00d3N'));
  assert.doesNotMatch(s, /Dentici\?n/);
  assert.doesNotMatch(s, />Dentition</);
  assert.doesNotMatch(s, />Permanent</);
  assert.doesNotMatch(s, />Deciduous</);
});

test('menu bar renders active checkmarks with fixed column', () => {
  const s = source('./MenuBar.tsx');
  assert.ok(s.includes('activeActionIds'));
  assert.ok(s.includes("checked ? '\\u2713' : ''"));
  assert.ok(s.includes('w-4'));
  assert.ok(s.includes('aria-checked'));
});

test('viewport shows select-all toggle and selection counter inside radiograph card', () => {
  const s = source('../fmx/StudyGrid.tsx');
  assert.ok(s.includes('Seleccionar todo'));
  assert.ok(s.includes('Deseleccionar todo'));
  assert.ok(s.includes('seleccionada'));
  assert.ok(s.includes('seleccionadas'));
  assert.ok(s.includes('aria-live="polite"'));
  assert.ok(s.includes('flex min-h-0 flex-col'));
  assert.ok(s.includes('px-2.5 h-5 min-h-0 py-0 mb-1'));
  assert.ok(s.includes('text-[11px] leading-none'));
  assert.ok(s.includes('h-3.5 w-3.5'));
  assert.ok(s.includes('px-1.5 py-0'));
});
