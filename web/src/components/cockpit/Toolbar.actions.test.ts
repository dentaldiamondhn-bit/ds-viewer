import test from 'node:test';
import assert from 'node:assert/strict';
import { toolbarActions } from './Toolbar.actions.ts';

const ALL_IDS = [
  'new-study', 'search', 'edit-patient', 'delete', 'tile-grid', 'slideshow',
  'edit-image', 'delete-image', 'import', 'export', 'refresh', 'print',
];
const LOCAL_DISABLED = [
  'new-study', 'edit-patient', 'delete', 'delete-image', 'import', 'export',
];

test('toolbar contains all twelve requested clinical actions', () => {
  assert.deepEqual(toolbarActions('local', false).map(action => action.id), ALL_IDS);
});

test('local fixture mode disables backend and destructive actions', () => {
  const actions = toolbarActions('local', true);
  for (const id of LOCAL_DISABLED) {
    const action = actions.find(item => item.id === id);
    assert.ok(action, `${id} should exist`);
    assert.equal(action.disabled, true, `${id} should be disabled locally`);
    assert.match(action.title, /local/i);
  }
});

test('remote mode enables backend and destructive actions', () => {
  const actions = toolbarActions('remote', true);
  for (const id of LOCAL_DISABLED) {
    assert.equal(actions.find(item => item.id === id)?.disabled, false);
  }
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
