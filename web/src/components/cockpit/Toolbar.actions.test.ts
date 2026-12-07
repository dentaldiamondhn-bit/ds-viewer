import test from 'node:test';
import assert from 'node:assert/strict';
import { allCommands, statusMessageFor, toolbarActions } from './Toolbar.actions.ts';

const TOOLBAR_IDS = [
  'new-study', 'delete', 'edit-patient', 'flip-order',
  'tile-grid', 'slideshow', 'edit-image', 'delete-selected', 'import', 'export', 'refresh',
  'capture-camera', 'capture-sensor', 'capture-twain', 'capture-panorama', 'print',
];
const LOCAL_DISABLED = [
  'delete-selected',
  'capture-twain',
];

test('toolbar exposes the seventeen grouped clinical actions in order', () => {
  assert.deepEqual(toolbarActions('local', false).map(action => action.id), TOOLBAR_IDS);
});

test('toolbar actions carry their clinical group', () => {
  const byId = new Map(toolbarActions('remote', true).map(action => [action.id, action]));
  assert.equal(byId.get('new-study')?.group, 'patient');
  assert.equal(byId.get('tile-grid')?.group, 'viewing');
  assert.equal(byId.get('capture-sensor')?.group, 'capture');
});

test('local fixture mode disables backend and destructive actions', () => {
  const actions = toolbarActions('local', true);
  for (const id of LOCAL_DISABLED) {
    const action = actions.find(item => item.id === id);
    assert.ok(action, `${id} should exist`);
    assert.equal(action.disabled, true, `${id} should be disabled locally`);
    assert.match(action.title, /modo local de prueba/i);
  }
});

test('remote mode enables backend and destructive actions', () => {
  const actions = toolbarActions('remote', true);
  for (const id of LOCAL_DISABLED) {
    assert.equal(actions.find(item => item.id === id)?.disabled, false);
  }
});

test('browser import and export stay enabled in local fixture mode', () => {
  const actions = toolbarActions('local', true);
  assert.equal(actions.find(item => item.id === 'import')?.disabled, false);
  assert.equal(actions.find(item => item.id === 'export')?.disabled, false);
});

test('edit-image is disabled without a selected radiograph', () => {
  assert.equal(toolbarActions('local', false).find(a => a.id === 'edit-image')?.disabled, true);
  assert.equal(toolbarActions('remote', false).find(a => a.id === 'edit-image')?.disabled, true);
});

test('edit-image is enabled once a radiograph is selected', () => {
  assert.equal(toolbarActions('local', true).find(a => a.id === 'edit-image')?.disabled, false);
  assert.equal(toolbarActions('remote', true).find(a => a.id === 'edit-image')?.disabled, false);
});

test('delete-selected needs a selection in remote mode', () => {
  assert.equal(toolbarActions('remote', false).find(a => a.id === 'delete-selected')?.disabled, true);
  assert.equal(toolbarActions('remote', true).find(a => a.id === 'delete-selected')?.disabled, false);
});

test('all commands include the menu-only clinical workflows', () => {
  const ids = allCommands('remote', true).map(action => action.id);
  for (const id of [
    'pretreatment', 'filter-presets', 'capture-scan', 'toggle-left', 'toggle-right',
    'toggle-odontogram', 'reset-view', 'options-calibration', 'options-notation',
    'options-theme', 'help-shortcuts', 'help-about',
  ]) {
    assert.ok(ids.includes(id), `${id} should be in the shared registry`);
  }
});

test('implemented commands have no unavailable status message', () => {
  for (const id of ['search', 'slideshow', 'edit-image', 'print', 'refresh', 'tile-grid', 'flip-order', 'pretreatment', 'filter-presets', 'new-study', 'edit-patient', 'delete', 'help-shortcuts', 'help-about']) {
    assert.equal(statusMessageFor(id, 'remote', true), '');
    assert.equal(statusMessageFor(id, 'local', true), '');
  }
});

test('sensor capture is available in both cockpit modes', () => {
  for (const mode of ['local', 'remote'] as const) {
    assert.equal(toolbarActions(mode, false).find(a => a.id === 'capture-sensor')?.disabled, false);
    assert.equal(statusMessageFor('capture-sensor', mode, false), '');
  }
});

test('hardware capture explains that it is unavailable in the web viewer', () => {
  assert.match(statusMessageFor('capture-twain', 'remote', true), /no está disponible en el visor web/i);
});

test('camera and scan/panorama capture are implemented clinical commands', () => {
  const byId = new Map(allCommands('remote', true).map(action => [action.id, action]));
  for (const id of ['capture-camera', 'capture-scan', 'capture-panorama']) {
    assert.equal(statusMessageFor(id, 'remote', true), '');
    assert.equal(statusMessageFor(id, 'local', true), '');
    assert.equal(byId.get(id)?.disabled, false);
  }
});

test('patient and study operations are implemented clinical commands', () => {
  for (const id of ['new-study', 'edit-patient', 'delete']) {
    assert.equal(statusMessageFor(id, 'remote', true), '');
    assert.equal(statusMessageFor(id, 'local', true), '');
    assert.equal(toolbarActions('remote', true).find(a => a.id === id)?.disabled, false);
  }
});

test('study deletion needs a selected study (guarded in the cockpit)', () => {
  assert.equal(toolbarActions('remote', true).find(a => a.id === 'delete')?.disabled, false);
});

test('unavailable hardware capture explains that it is unavailable in the web viewer', () => {
  assert.match(statusMessageFor('capture-twain', 'remote', true), /no está disponible en el visor web/i);
});

test('local mode adds the read-only reason to unavailable commands', () => {
  assert.match(statusMessageFor('capture-twain', 'local', true), /modo local de prueba/i);
});

test('image commands without a selection explain what to select first', () => {
  assert.match(statusMessageFor('edit-image', 'remote', false), /seleccione una radiografía/i);
  assert.match(statusMessageFor('export', 'remote', false), /seleccione una radiografía/i);
});
