import test from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listImages, listPatients, listStudies, openHData } from './hdata.ts';
import type { PatientRow, ResolvedImage } from './hdata.ts';
import { buildLocalFixturePayload, mapFixtureImage, mapFixturePatient, mapFixtureStudy } from './fixtureRows.ts';
import { resolveFixtureImagePath } from './fixturePaths.ts';

const fixtureRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../fixtures',
);
const db = openHData(path.join(fixtureRoot, 'HData.db'));

function one<T>(rows: readonly T[], description: string): T {
  const row = rows[0];
  assert.ok(row, `expected ${description}`);
  return row;
}

test('listPatients returns the real patient row used by fixture study 21', () => {
  const patient = one(
    listPatients(db).filter(row => row.PatientID === 14),
    'patient 14',
  );
  assert.equal(patient.FirstName, 'PAOLA LISBETH');
  assert.equal(patient.PatientNo, '1801-1992-00696');
});

test('patient and study mapping preserve stable legacy ids and Last, First display', () => {
  const patient = one(
    db.prepare('SELECT * FROM Patient WHERE PatientID = 14').all() as unknown as PatientRow[],
    'patient 14',
  );
  const study = one(listStudies(db, { patientId: 14 }).filter(row => row.StudyID === 21), 'study 21');

  const mappedPatient = mapFixturePatient(patient);
  const mappedStudy = mapFixtureStudy(study);

  assert.equal(mappedPatient.legacyPatientId, 14);
  assert.equal(mappedStudy.studyId, 'legacy-14-21');
  assert.equal(mappedStudy.legacyPatientId, 14);
  assert.equal(mappedStudy.legacyStudyId, 21);
  assert.equal(mappedStudy.patientName, 'JIMENEZ ZUNIGA, PAOLA LISBETH');
  assert.equal(mappedStudy.patientNo, '1801-1992-00696');
  assert.equal(mappedStudy.sAlignment, 2);
});

test('image mapping uses a local URL only when the copied JPEG exists', () => {
  const study = mapFixtureStudy(one(listStudies(db, { patientId: 14 }).filter(row => row.StudyID === 21), 'study 21'));
  const rows = listImages(db, { studyId: 21, fixturesRoot: fixtureRoot });
  const present = one(rows.filter(row => row.ImageID === 133), 'image 133');
  const absent: ResolvedImage = { ...present, fileExists: false };

  const mapped = mapFixtureImage(present, study);
  const missing = mapFixtureImage(absent, study);

  assert.equal(mapped.imageId, 'legacy-14-21-133');
  assert.equal(mapped.studyId, 'legacy-14-21');
  assert.equal(mapped.storagePath, '14/21/14-21-133.jpg');
  assert.ok(mapped.publicUrl?.startsWith('/api/local-fixtures/image?path='));
  assert.equal(missing.publicUrl, null);
});

test('deciduous TLocation stays verbatim with no invented teeth', () => {
  const study = mapFixtureStudy(one(listStudies(db, { patientId: 63 }).filter(row => row.StudyID === 94), 'study 94'));
  const image = one(
    listImages(db, { studyId: 94, fixturesRoot: fixtureRoot }).filter(row => row.ImageID === 1223),
    'image 1223',
  );
  const mapped = mapFixtureImage(image, study);

  assert.equal(mapped.tLocationRaw, '100000000100000000000');
  assert.deepEqual(mapped.teethUniversal, []);
  assert.equal(mapped.dentition, 'legacy-deciduous');
});

test('fixture payload pins exactly the nine studies with copied JPEGs', () => {
  const patients = db.prepare('SELECT * FROM Patient WHERE COALESCE(PDeleted,0)=0 ORDER BY PatientID').all() as unknown as PatientRow[];
  const payload = buildLocalFixturePayload(listStudies(db), listImages(db, { fixturesRoot: fixtureRoot }), patients);

  assert.deepEqual(payload.fixtureStudyIds, [
    'legacy-3-3',
    'legacy-6-6',
    'legacy-8-9',
    'legacy-14-21',
    'legacy-16-24',
    'legacy-27-39',
    'legacy-63-94',
    'legacy-10-311',
    'legacy-243-352',
  ]);
  assert.equal(payload.studies.length, listStudies(db).length);
  assert.equal(payload.images.length, listImages(db, { fixturesRoot: fixtureRoot }).length);
});

test('fixture path resolver rejects traversal and absolute paths', () => {
  assert.equal(resolveFixtureImagePath('../HData.db', fixtureRoot), null);
  assert.equal(resolveFixtureImagePath('/etc/passwd', fixtureRoot), null);
});

test('fixture path resolver accepts a legacy patient/study/image path', () => {
  const resolved = resolveFixtureImagePath('14/21/14-21-133.jpg', fixtureRoot);
  assert.ok(resolved);
  assert.ok(resolved.startsWith(path.join(fixtureRoot, 'images') + path.sep));
  assert.equal(path.basename(resolved), '14-21-133.jpg');
});
