import test from 'node:test';
import assert from 'node:assert/strict';
import { quadrantLabels, toothShape } from './odontogramGrid.ts';

test('CH rows repeat 8..1 on the right and 1..8 on the left', () => {
  const rows = quadrantLabels('ch');
  assert.deepEqual(rows.ur, ['8', '7', '6', '5', '4', '3', '2', '1']);
  assert.deepEqual(rows.ul, ['1', '2', '3', '4', '5', '6', '7', '8']);
  assert.deepEqual(rows.lr, ['8', '7', '6', '5', '4', '3', '2', '1']);
  assert.deepEqual(rows.ll, ['1', '2', '3', '4', '5', '6', '7', '8']);
});

test('FDI rows follow quadrant codes in screen order', () => {
  const rows = quadrantLabels('fdi');
  assert.deepEqual(rows.ur, ['18', '17', '16', '15', '14', '13', '12', '11']);
  assert.deepEqual(rows.ul, ['21', '22', '23', '24', '25', '26', '27', '28']);
  assert.deepEqual(rows.lr, ['48', '47', '46', '45', '44', '43', '42', '41']);
  assert.deepEqual(rows.ll, ['31', '32', '33', '34', '35', '36', '37', '38']);
});

test('Universal rows keep permanent numbers in arch order', () => {
  const rows = quadrantLabels('universal');
  assert.deepEqual(rows.ur, ['8', '7', '6', '5', '4', '3', '2', '1']);
  assert.deepEqual(rows.ul, ['9', '10', '11', '12', '13', '14', '15', '16']);
  assert.deepEqual(rows.lr, ['32', '31', '30', '29', '28', '27', '26', '25']);
  assert.deepEqual(rows.ll, ['17', '18', '19', '20', '21', '22', '23', '24']);
});

test('toothShape maps the four clinical crown groups', () => {
  assert.equal(toothShape(1), 'incisor');
  assert.equal(toothShape(3), 'canine');
  assert.equal(toothShape(4), 'premolar');
  assert.equal(toothShape(6), 'molar');
});
