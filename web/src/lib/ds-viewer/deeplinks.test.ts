import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPatientHref, buildStudyHref, decodeRouteParam } from './deeplinks.ts';

test('deep links encode path segments', () => {
  assert.equal(buildPatientHref('P/12'), '/patients/P%2F12');
  assert.equal(buildStudyHref('a b'), '/studies/a%20b');
});

test('deep links round-trip reserved characters', () => {
  for (const value of ['P/12', 'a b', 'P#1?x', 'Café']) {
    assert.equal(decodeURIComponent(buildPatientHref(value).slice('/patients/'.length)), value);
    assert.equal(decodeURIComponent(buildStudyHref(value).slice('/studies/'.length)), value);
    assert.equal(decodeRouteParam(buildPatientHref(value).slice('/patients/'.length)), value);
    assert.equal(decodeRouteParam(buildStudyHref(value).slice('/studies/'.length)), value);
  }
  assert.equal(decodeRouteParam('100%'), '100%');
});
