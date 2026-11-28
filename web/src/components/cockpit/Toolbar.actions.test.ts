import test from 'node:test';
import assert from 'node:assert/strict';
import { allCommands, statusMessageFor, toolbarActions } from './Toolbar.actions.ts';

const TOOLBAR_IDS = [
  'new-study', 'delete', 'search', 'edit-patient', 'flip-order',
  'tile-grid', 'slideshow', 'edit-image', 'delete-image', 'import', 'export', 'refresh',
  'capture-camera', 'capture-sensor', 'capture-twain', 'capture-panorama', 'print',
];
const LOCAL_DISABLED = [
  'new-study', 'edit-patient', 'delete', 'delete-image',
  'capture-camera', 'capture-twain', 'capture-panorama',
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
    assert.match(action.title, /local fixture mode/i);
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

test('delete-image needs a selection in remote mode', () => {
  assert.equal(toolbarActions('remote', false).find(a => a.id === 'delete-image')?.disabled, true);
  assert.equal(toolbarActions('remote', true).find(a => a.id === 'delete-image')?.disabled, false);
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
  for (const id of ['search', 'slideshow', 'edit-image', 'print', 'refresh', 'tile-grid', 'flip-order']) {
    assert.equal(statusMessageFor(id, 'remote', true), '');
  }
});

test('sensor capture is available in both cockpit modes', () => {
  for (const mode of ['local', 'remote'] as const) {
    assert.equal(toolbarActions(mode, false).find(a => a.id === 'capture-sensor')?.disabled, false);
    assert.equal(statusMessageFor('capture-sensor', mode, false), '');
  }
});

test('hardware capture explains that it is unavailable in the web viewer', () => {
  for (const id of ['capture-camera', 'capture-twain', 'capture-scan', 'capture-panorama']) {
    assert.match(statusMessageFor(id, 'remote', true), /not available in web viewer/i);
  }
});

test('patient actions explain that they are unavailable in the web viewer', () => {
  assert.match(statusMessageFor('new-study', 'remote', true), /not available in web viewer/i);
  assert.match(statusMessageFor('delete', 'remote', true), /not available in web viewer/i);
});

test('unavailable help commands explain that they are unavailable in the web viewer', () => {
  assert.match(statusMessageFor('help-about', 'local', true), /not available in web viewer/i);
  assert.match(statusMessageFor('help-shortcuts', 'local', true), /not available in web viewer/i);
});

test('local mode adds the read-only reason to unavailable commands', () => {
  assert.match(statusMessageFor('new-study', 'local', true), /local fixture mode/i);
});

test('image commands without a selection explain what to select first', () => {
  assert.match(statusMessageFor('edit-image', 'remote', false), /select a radiograph/i);
  assert.match(statusMessageFor('export', 'remote', false), /select a radiograph/i);
});
