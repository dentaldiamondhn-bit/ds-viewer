import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PERMANENT_SLOTS,
  decodeTLocation,
  encodeTLocation,
  isSupportedTLocation,
} from './tlocation.ts';

const fixtureDb = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../fixtures/HData.db',
);

test('permanent slot table follows the verified screen-quadrant order', () => {
  assert.equal(PERMANENT_SLOTS.length, 33);
  assert.equal(PERMANENT_SLOTS[0], 0);
  assert.equal(PERMANENT_SLOTS[1], 1);
  assert.equal(PERMANENT_SLOTS[8], 8);
  assert.equal(PERMANENT_SLOTS[9], 9);
  assert.equal(PERMANENT_SLOTS[16], 16);
  assert.equal(PERMANENT_SLOTS[17], 32);
  assert.equal(PERMANENT_SLOTS[24], 25);
  assert.equal(PERMANENT_SLOTS[25], 24);
  assert.equal(PERMANENT_SLOTS[32], 17);
});

test('decodes real fixture bitstrings to Universal teeth', () => {
  const cases: Array<[string, number[]]> = [
    ['000000001100000000000000000000000', [8, 9]],
    ['000011000000000000000000000000000', [4, 5]],
    ['000000000000001100000000000000000', [14, 15]],
    ['000000000000110000000000000011000', [12, 13, 20, 21]],
    ['000000000000001110000000000000111', [14, 15, 16, 17, 18, 19]],
  ];
  for (const [raw, teeth] of cases) {
    const decoded = decodeTLocation(raw);
    assert.equal(decoded.dentition, 'permanent');
    assert.deepEqual(decoded.teeth, teeth, raw);
    assert.equal(decoded.raw, raw);
    assert.equal(decoded.leadingFlag, '0');
  }
});

test('deciduous string is stored verbatim with no guessed teeth', () => {
  const raw = '100000000100000000000';
  const decoded = decodeTLocation(raw);
  assert.equal(decoded.dentition, 'legacy-deciduous');
  assert.deepEqual(decoded.teeth, []);
  assert.equal(decoded.raw, raw);
  assert.equal(decoded.leadingFlag, '1');
  assert.equal(encodeTLocation(decoded), raw);
});

test('empty selection is a valid permanent no-op', () => {
  assert.deepEqual(decodeTLocation(''), {
    teeth: [], dentition: 'permanent', raw: '', leadingFlag: '0',
  });
});

test('encode preserves the leading flag and round-trips every permanent value in the fixture DB', () => {
  const db = new DatabaseSync(fixtureDb, { readOnly: true });
  const rows = db.prepare(
    "SELECT TLocation FROM Image WHERE LENGTH(TLocation)=33",
  ).all() as Array<{ TLocation: string }>;
  db.close();
  assert.ok(rows.length > 0, 'fixture DB should contain permanent bitstrings');

  for (const { TLocation } of rows) {
    assert.equal(encodeTLocation(decodeTLocation(TLocation)), TLocation);
  }

  const flagged = decodeTLocation('100000000100000000000000000000000');
  flagged.teeth = [1, 32];
  assert.equal(encodeTLocation(flagged)[0], '1');
});

test('invalid inputs are rejected', () => {
  assert.throws(() => decodeTLocation('0000000000002'), /characters other than 0\/1/);
  assert.throws(() => decodeTLocation('10101'), /Unsupported TLocation length 5/);
  assert.throws(() => decodeTLocation(null as unknown as string), /must be a string/);
  assert.throws(() => {
    const sel = decodeTLocation('000000001100000000000000000000000');
    sel.teeth = [33];
    encodeTLocation(sel);
  }, /out of range/);
});

test('isSupportedTLocation accepts only the two known widths plus empty', () => {
  assert.equal(isSupportedTLocation(''), true);
  assert.equal(isSupportedTLocation('0'.repeat(33)), true);
  assert.equal(isSupportedTLocation('1'.repeat(21)), true);
  assert.equal(isSupportedTLocation('0'.repeat(20)), false);
});
