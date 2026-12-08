import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function source(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

const hook = () => source('../../components/cockpit/useCaptureOutbox.ts');
const cockpit = () => source('../../components/cockpit/AuthenticatedCockpit.tsx');
const toolbar = () => source('../../components/cockpit/Toolbar.tsx');
const syncStorageCard = () => source('../../components/cockpit/SyncStorageCard.tsx');

test('capture outbox hook wires every worker API and cleans up listeners', () => {
  const text = hook();
  assert.match(text, /captureQueueCounts/);
  assert.match(text, /requestCaptureOutboxDrain/);
  assert.match(text, /installCaptureSyncTriggers/);
  assert.match(text, /cleanup\(\)/, 'the trigger cleanup must run on unmount');
  assert.match(text, /return \(\) => \{/, 'the effect must return a cleanup function');
  assert.match(text, /retry/, 'a manual retry callback must be exposed');
});

test('capture outbox hook drains on boot when auth becomes ready', () => {
  const text = hook();
  const boot = text.indexOf('void runDrain()');
  const install = text.indexOf('installCaptureSyncTriggers(');
  assert.notEqual(boot, -1);
  assert.notEqual(install, -1);
  assert.ok(boot < install, 'boot drain happens before listeners are installed');
  assert.match(text, /if \(!enabled\) return/, 'no drain while signed out');
});

test('authenticated cockpit threads the capture outbox into the cockpit', () => {
  const text = cockpit();
  assert.ok(text.includes('useCaptureOutbox(true)'));
  assert.ok(text.includes('outbox={{'), 'AuthenticatedCockpit must pass the outbox to Cockpit');
  assert.match(text, /pending/);
  assert.match(text, /failed/);
  assert.match(text, /syncing/);
});

test('SyncStorageCard docks the outbox badge with a manual retry button', () => {
  const text = syncStorageCard();
  assert.match(text, /Reintentar sincronizaci/);
  assert.match(text, /en cola/);
  assert.match(text, /fallidas/);
  assert.match(text, /Sincronizando/);
  assert.match(text, /Sincronizaci/);
  assert.match(text, /Estudios activos/);
  assert.match(text, /Im.*genes activas/);
});
