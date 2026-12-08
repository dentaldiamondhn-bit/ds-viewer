import test from 'node:test';
import assert from 'node:assert/strict';
import { allCommands } from './Toolbar.actions.ts';
import { MENUS } from './MenuBar.commands.ts';

const REQUIRED_LABELS = [
  'Nuevo Paciente / Estudio', 'Buscar Paciente', 'Editar Paciente', 'Eliminar Estudio',
  'Papelera de Reciclaje', 'Pretratamiento', 'Filtros Preestablecidos',
  'Sensor de Rayos X Intraoral', 'C\u00e1mara de Video', 'SCAN', 'Panor\u00e1mica',
  'Mostrar/Ocultar \u00c1rbol Izquierdo', 'Mostrar/Ocultar Info de Imagen',
  'Mostrar/Ocultar Odontograma', 'Restablecer Vista',
  'Calibraci\u00f3n', 'Notaci\u00f3n Predeterminada', 'Tema', 'Atajos e Informaci\u00f3n',
  'Acerca de DS Viewer',
];

test('menu bar exposes the six DS Viewer menus in order', () => {
  assert.deepEqual(MENUS.map(menu => menu.label), [
    'Operación', 'Operación de Imagen', 'Fuente de Imagen', 'Ver', 'Herramientas', 'Ayuda',
  ]);
});

test('every menu item maps to a command in the shared registry', () => {
  const ids = new Set(allCommands('remote', true).map(action => action.id));
  for (const menu of MENUS) {
    for (const item of menu.items) {
      if (item.actionId.startsWith('preset:')) continue;
      assert.ok(ids.has(item.actionId), `${menu.label} / ${item.label} maps to ${item.actionId}`);
    }
  }
});

test('menu bar keeps the exact clinical item labels visible', () => {
  const labels = MENUS.flatMap(menu => menu.items.map(item => item.label));
  for (const label of REQUIRED_LABELS) {
    assert.ok(labels.includes(label), `${label} should be visible`);
  }
  for (const preset of ['Original', 'Endo Alto Contraste', 'Detalle \u00d3seo Perio', 'Dentina / Caries', 'Invertir', 'Enfocar']) {
    assert.ok(labels.includes(preset), `${preset} preset should be visible`);
  }
});

test('Tools options are flat items under an Options heading', () => {
  const tools = MENUS.find(menu => menu.label === 'Herramientas');
  assert.ok(tools, 'Tools menu should exist');
  assert.deepEqual(tools.items.map(item => item.label), ['Calibración', 'Notación Predeterminada', 'Tema']);
  for (const item of tools.items) {
    assert.equal(item.section, 'Opciones');
  }
});

test('Operation and Image Source keep their exact item order', () => {
  const operation = MENUS.find(menu => menu.label === 'Operación');
  const source = MENUS.find(menu => menu.label === 'Fuente de Imagen');
  assert.deepEqual(operation?.items.map(item => item.label), [
    'Nuevo Paciente / Estudio', 'Buscar Paciente', 'Editar Paciente', 'Eliminar Estudio',
    'Papelera de Reciclaje',
  ]);
  assert.deepEqual(source?.items.map(item => item.label), [
    'Sensor de Rayos X Intraoral', 'Cámara de Video', 'SCAN', 'Panorámica',
  ]);
});
