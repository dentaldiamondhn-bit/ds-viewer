import test from 'node:test';
import assert from 'node:assert/strict';
import { formatClinicalDateTime, studyCardDescription } from './format.ts';

test('clinical timestamps render in stable 12-hour AM/PM form', () => {
  assert.equal(formatClinicalDateTime('2026-01-02T03:04:05'), '2026-01-02 03:04:05 AM');
  assert.equal(formatClinicalDateTime('2026-01-02 15:04:05'), '2026-01-02 03:04:05 PM');
  assert.equal(formatClinicalDateTime('2026-01-02T00:00:00'), '2026-01-02 12:00:00 AM');
  assert.equal(formatClinicalDateTime('2026-01-02T12:30:00'), '2026-01-02 12:30:00 PM');
  assert.equal(formatClinicalDateTime('2021-09-11 09:34'), '2021-09-11 09:34:00 AM');
  assert.equal(formatClinicalDateTime('2026-01-02'), '2026-01-02');
});

test('clinical timestamps keep empty and unknown values readable', () => {
  assert.equal(formatClinicalDateTime(''), '');
  assert.equal(formatClinicalDateTime('   '), '');
  assert.equal(formatClinicalDateTime('not a date'), 'not a date');
});

test('study descriptions fall back to the non-deleted radiograph count', () => {
  assert.equal(studyCardDescription('', 1), '1 radiografía');
  assert.equal(studyCardDescription('   ', 0), '0 radiografías');
  assert.equal(studyCardDescription(null, 2), '2 radiografías');
  assert.equal(studyCardDescription('  Control  ', 4), 'Control');
});
