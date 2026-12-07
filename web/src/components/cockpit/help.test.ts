import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function source(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

const shortcuts = () => source('../../components/cockpit/ShortcutsInfoModal.tsx');
const about = () => source('../../components/cockpit/AboutModal.tsx');

test('shortcuts modal lists the clinical keyboard shortcuts', () => {
  const text = shortcuts();
  for (const key of ['F1', 'F / Ctrl+F', 'N', 'E', 'Delete', 'P', 'R', 'O', 'Z / Shift+Z', 'Escape']) {
    assert.ok(text.includes(key), `shortcut ${key} should be listed`);
  }
});

test('shortcuts modal exposes live diagnostics (Dexie + outbox + Supabase)', () => {
  const text = shortcuts();
  assert.match(text, /Estudios \(Dexie\)/);
  assert.match(text, /Imágenes \(Dexie\)/);
  assert.match(text, /Blobs de captura \(Dexie\)/);
  assert.match(text, /Cola de salida pendiente/);
  assert.match(text, /Cola de salida fallida/);
  assert.match(text, /Cliente Supabase/);
  assert.match(text, /ds-glash|ds-glass/);
  assert.match(text, /ds-rim/);
});

test('shortcuts modal reads diagnostics from Dexie and the capture outbox', () => {
  const text = shortcuts();
  assert.ok(text.includes('openViewerDb'));
  assert.ok(text.includes('captureQueueCounts'));
  assert.ok(text.includes('createDentalClient'));
});

test('about modal displays version, workstation and Handy(UK) hardware ids', () => {
  const text = about();
  assert.ok(text.includes('DS Viewer'));
  assert.ok(text.includes('Clínica Dental Diamond'));
  assert.ok(text.includes('Handy(UK)'));
  assert.ok(text.includes('0x04b4'));
  assert.ok(text.includes('0x0042'));
});

test('about modal describes the local-first architecture and the patients constraint', () => {
  const text = about();
  assert.ok(text.includes('dental_studies'));
  assert.ok(text.includes('dental_images'));
  assert.ok(text.includes('diamond_xrays'));
  assert.ok(text.includes('patients'));
  assert.ok(text.includes('service-role key'));
});

test('about modal retains glassmorphism', () => {
  const text = about();
  assert.match(text, /ds-glass/);
  assert.match(text, /ds-rim/);
});
