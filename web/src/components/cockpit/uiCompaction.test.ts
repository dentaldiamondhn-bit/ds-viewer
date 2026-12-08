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

test('odontogram bar uses Spanish dentition labels', () => {
  const s = source('./OdontogramBar.tsx');
  assert.ok(s.includes('Permanente'));
  assert.ok(s.includes('Temporal'));
  assert.ok(s.includes('Valor original'));
  assert.doesNotMatch(s, />Dentition</);
  assert.doesNotMatch(s, />Permanent</);
  assert.doesNotMatch(s, />Deciduous</);
});
