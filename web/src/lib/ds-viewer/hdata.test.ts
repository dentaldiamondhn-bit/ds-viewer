import test from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeTLocation } from './tlocation.ts';
import { imageRelativePath, listImages, listStudies, openHData } from './hdata.ts';

const fixtureRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../fixtures',
);
const db = openHData(path.join(fixtureRoot, 'HData.db'));

test('all six exact layout codes and the fallback code are present in the fixture DB', () => {
  const expected = new Map<number, number>([
    [2, 21], [4, 24], [5, 9], [6, 39], [7, 6], [18, 3], [20, 352],
  ]);
  for (const [alignment, studyId] of expected) {
    const studies = listStudies(db, { alignment });
    assert.ok(
      studies.some((s) => s.StudyID === studyId),
      `alignment ${alignment} should include study ${studyId}`,
    );
  }
});

test('soft-deleted images are filtered unless explicitly requested', () => {
  const active = listImages(db, { studyId: 311, fixturesRoot: fixtureRoot });
  assert.deepEqual(active.map((i) => i.ImageID), [2561, 2562]);
  assert.ok(active.every((i) => !i.deleted && i.fileExists));

  const all = listImages(db, { studyId: 311, includeDeleted: true, fixturesRoot: fixtureRoot });
  assert.equal(all.length, 8);
  const deleted = all.filter((i) => i.deleted);
  assert.deepEqual(deleted.map((i) => i.ImageID), [2555, 2556, 2557, 2558, 2559, 2560]);
  assert.ok(deleted.every((i) => i.fileName.endsWith('.del')));
});

test('DB rows without a JPEG are reported, not silently dropped', () => {
  const fmx = listImages(db, { studyId: 3, includeDeleted: true, fixturesRoot: fixtureRoot });
  const missing = fmx.filter((i) => !i.fileExists).map((i) => i.ImageID);
  assert.deepEqual(missing, [27, 34, 35, 36, 37, 38]);
});

test('the deciduous fixture keeps its raw 21-character string', () => {
  const rows = listImages(db, { studyId: 94, fixturesRoot: fixtureRoot });
  const image = rows.find((i) => i.ImageID === 1223);
  assert.ok(image);
  assert.equal(image.TLocation, '100000000100000000000');
  const decoded = decodeTLocation(image.TLocation!);
  assert.equal(decoded.dentition, 'legacy-deciduous');
  assert.deepEqual(decoded.teeth, []);
});

test('legacy relative paths preserve the original folder layout', () => {
  assert.equal(imageRelativePath(243, 352, 2885), 'images/243/352/243-352-2885.jpg');
  assert.equal(imageRelativePath(10, 311, 2555, true), 'images/10/311/10-311-2555.jpg.del');
});

test('the raw-pair JPEG resolves from the fixture root', () => {
  const rows = listImages(db, { studyId: 352, fixturesRoot: fixtureRoot });
  const image = rows.find((i) => i.ImageID === 2885);
  assert.ok(image);
  assert.equal(image.fileExists, true);
  assert.equal(image.relativePath, 'images/243/352/243-352-2885.jpg');
});
