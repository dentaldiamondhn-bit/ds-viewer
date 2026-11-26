import test from 'node:test';
import assert from 'node:assert/strict';
import { quadrantMatrix } from './quadrantMatrix.ts';

test('permanent quadrant matrix keeps 16 synced cells per arch in screen order', () => {
  const ch = quadrantMatrix('ch', 'permanent');
  assert.equal(ch.columns, 8);
  assert.equal(ch.upper.length, 16);
  assert.equal(ch.lower.length, 16);
  assert.deepEqual(ch.upper.map(cell => cell.label), [
    '8', '7', '6', '5', '4', '3', '2', '1',
    '1', '2', '3', '4', '5', '6', '7', '8',
  ]);
  assert.deepEqual(ch.lower.map(cell => cell.label), [
    '8', '7', '6', '5', '4', '3', '2', '1',
    '1', '2', '3', '4', '5', '6', '7', '8',
  ]);
  assert.ok(ch.upper.slice(0, 8).every(cell => cell.side === 'R'));
  assert.ok(ch.upper.slice(8).every(cell => cell.side === 'L'));
  assert.deepEqual(
    ch.upper.map(cell => cell.key),
    ['8', '7', '6', '5', '4', '3', '2', '1', '9', '10', '11', '12', '13', '14', '15', '16'],
  );
  assert.equal(new Set([...ch.upper, ...ch.lower].map(cell => cell.key)).size, 32);
});

test('permanent matrix labels follow the active notation without changing keys', () => {
  const ch = quadrantMatrix('ch', 'permanent');
  const fdi = quadrantMatrix('fdi', 'permanent');
  const universal = quadrantMatrix('universal', 'permanent');

  assert.deepEqual(fdi.upper.map(cell => cell.label), [
    '18', '17', '16', '15', '14', '13', '12', '11',
    '21', '22', '23', '24', '25', '26', '27', '28',
  ]);
  assert.deepEqual(universal.lower.map(cell => cell.label), [
    '32', '31', '30', '29', '28', '27', '26', '25',
    '17', '18', '19', '20', '21', '22', '23', '24',
  ]);
  for (const notation of ['ch', 'fdi', 'universal'] as const) {
    const matrix = quadrantMatrix(notation, 'permanent');
    assert.deepEqual(matrix.upper.map(cell => cell.key), ch.upper.map(cell => cell.key));
    assert.deepEqual(matrix.lower.map(cell => cell.key), ch.lower.map(cell => cell.key));
  }
});

test('deciduous matrix shows 20 primary teeth with CH, FDI and universal labels', () => {
  const ch = quadrantMatrix('ch', 'deciduous');
  assert.equal(ch.columns, 5);
  assert.equal(ch.upper.length, 10);
  assert.equal(ch.lower.length, 10);
  assert.deepEqual(ch.upper.map(cell => cell.label), ['5', '4', '3', '2', '1', '1', '2', '3', '4', '5']);
  assert.deepEqual(ch.lower.map(cell => cell.label), ['5', '4', '3', '2', '1', '1', '2', '3', '4', '5']);

  const fdi = quadrantMatrix('fdi', 'deciduous');
  assert.deepEqual(fdi.upper.map(cell => cell.label), [
    '55', '54', '53', '52', '51', '61', '62', '63', '64', '65',
  ]);
  assert.deepEqual(fdi.lower.map(cell => cell.label), [
    '85', '84', '83', '82', '81', '91', '92', '93', '94', '95',
  ]);

  const universal = quadrantMatrix('universal', 'deciduous');
  assert.deepEqual(universal.upper.map(cell => cell.label), [
    'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J',
  ]);
  assert.deepEqual(universal.lower.map(cell => cell.label), [
    'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T',
  ]);
  assert.deepEqual(universal.upper.map(cell => cell.key), [
    'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J',
  ]);
});
