import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_VIEW_SETTINGS,
  PREFERENCES_DEBOUNCE_MS,
  VIEW_SETTINGS_STORAGE_KEY,
  defaultPreferences,
  parseViewSettings,
} from './preferences.ts';

function source(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

test('default preferences keep dark-first view settings and default panel sizes', () => {
  assert.equal(PREFERENCES_DEBOUNCE_MS, 500);
  assert.equal(VIEW_SETTINGS_STORAGE_KEY, 'ds-viewer.view-settings.v1');
  assert.deepEqual(DEFAULT_VIEW_SETTINGS, {
    theme: 'dark',
    reverseOrder: false,
    notation: 'fdi',
    dentition: 'permanent',
    imageInspectorCollapsed: false,
    leftVisible: true,
    rightVisible: true,
    odontogramVisible: true,
    tiled: false,
  });
  const prefs = defaultPreferences();
  assert.deepEqual(prefs.viewSettings, DEFAULT_VIEW_SETTINGS);
  assert.deepEqual(prefs.panelSizes, { left: 272, right: 300 });
});

test('parseViewSettings tolerates bad json and clamps to known values', () => {
  assert.deepEqual(parseViewSettings('not json').notation, 'fdi');
  const parsed = parseViewSettings(JSON.stringify({
    theme: 'light',
    reverseOrder: true,
    notation: 'UNIVERSAL',
    dentition: 'deciduous',
    imageInspectorCollapsed: true,
    leftVisible: false,
    rightVisible: false,
    odontogramVisible: false,
    tiled: true,
  }));
  // unknown notation falls back; known booleans load
  assert.equal(parsed.theme, 'light');
  assert.equal(parsed.reverseOrder, true);
  assert.equal(parsed.notation, 'fdi');
  assert.equal(parsed.dentition, 'permanent');
  assert.equal(parsed.imageInspectorCollapsed, true);
  assert.equal(parsed.leftVisible, false);
  assert.equal(parsed.tiled, true);
});

test('preferences module stays local-first and uses ds_viewer_user_preferences mirror', () => {
  const text = source('./preferences.ts');
  assert.ok(text.includes('localStorage'));
  assert.ok(text.includes("from('ds_viewer_user_preferences')"));
  assert.ok(text.includes('upsert'));
  assert.ok(text.includes('PREFERENCES_DEBOUNCE_MS'));
  assert.ok(!text.includes('SUPABASE_SERVICE_ROLE_KEY'));
  assert.ok(!text.includes(".from('patients')"));
});

test('Cockpit wires preference hydration and debounce save', () => {
  const cockpit = source('../../components/cockpit/Cockpit.tsx');
  const auth = source('../../components/cockpit/AuthenticatedCockpit.tsx');
  const inspector = source('../../components/cockpit/ImageInspector.tsx');
  assert.ok(cockpit.includes('preferences'), 'cockpit imports preferences');
  assert.ok(cockpit.includes('createPreferencesSaver') || cockpit.includes('saveUserPreferences'), 'cockpit schedules saves');
  assert.ok(cockpit.includes('imageInspectorCollapsed'), 'collapsed state controlled');
  assert.ok(auth.includes('useAuth'), 'auth has user');
  assert.ok(auth.includes('preferences') || auth.includes('PREFERENCES'), 'auth passes prefs');
  assert.ok(inspector.includes('collapsed'), 'inspector accepts collapsed');
});
