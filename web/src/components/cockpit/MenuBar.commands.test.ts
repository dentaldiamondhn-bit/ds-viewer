import test from 'node:test';
import assert from 'node:assert/strict';
import { allCommands } from './Toolbar.actions.ts';
import { MENUS } from './MenuBar.commands.ts';

const REQUIRED_LABELS = [
  'New Patient / Study', 'Search Patient', 'Edit Patient', 'Delete Study', 'Recycle Bin',
  'Pretreatment', 'Filter Presets',
  'Intraoral X-Ray Sensor', 'Video Camera', 'SCAN', 'Panorama',
  'Toggle Left Tree', 'Toggle ImageInfo', 'Toggle Odontogram', 'Reset View',
  'Calibration', 'Notation Default', 'Theme', 'Shortcuts & Info', 'About DS Viewer',
];

test('menu bar exposes the six DS Viewer menus in order', () => {
  assert.deepEqual(MENUS.map(menu => menu.label), [
    'Operation', 'Image Operation', 'Image Source', 'View', 'Tools', 'Help',
  ]);
});

test('every menu item maps to a command in the shared registry', () => {
  const ids = new Set(allCommands('remote', true).map(action => action.id));
  for (const menu of MENUS) {
    for (const item of menu.items) {
      assert.ok(ids.has(item.actionId), `${menu.label} / ${item.label} maps to ${item.actionId}`);
    }
  }
});

test('menu bar keeps the exact clinical item labels visible', () => {
  const labels = MENUS.flatMap(menu => menu.items.map(item => item.label));
  for (const label of REQUIRED_LABELS) {
    assert.ok(labels.includes(label), `${label} should be visible`);
  }
});

test('Tools options are flat items under an Options heading', () => {
  const tools = MENUS.find(menu => menu.label === 'Tools');
  assert.ok(tools, 'Tools menu should exist');
  assert.deepEqual(tools.items.map(item => item.label), ['Calibration', 'Notation Default', 'Theme']);
  for (const item of tools.items) {
    assert.equal(item.section, 'Options');
  }
});

test('Operation and Image Source keep their exact item order', () => {
  const operation = MENUS.find(menu => menu.label === 'Operation');
  const source = MENUS.find(menu => menu.label === 'Image Source');
  assert.deepEqual(operation?.items.map(item => item.label), [
    'New Patient / Study', 'Search Patient', 'Edit Patient', 'Delete Study', 'Recycle Bin',
  ]);
  assert.deepEqual(source?.items.map(item => item.label), [
    'Intraoral X-Ray Sensor', 'Video Camera', 'SCAN', 'Panorama',
  ]);
});
