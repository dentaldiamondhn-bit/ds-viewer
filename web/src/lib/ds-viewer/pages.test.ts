import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function source(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

test('home page uses Clerk auth with the dental client and clinic-free sync', () => {
  const page = source('../../app/page.tsx');
  assert.match(page, /useAuth/);
  assert.match(page, /createDentalClient/);
  assert.match(page, /pullMetadata\(client, openViewerDb\(\)\)/);
  assert.doesNotMatch(page, /getClinicId/);
  assert.doesNotMatch(page, /filterStudiesForClinic/);
});

test('home page verifies a fresh Clerk token before touching the offline mirror', () => {
  const page = source('../../app/page.tsx');
  assert.match(page, /getDentalSupabaseAccessToken/);
  const tokenCheck = page.indexOf('await getDentalSupabaseAccessToken()');
  const pull = page.indexOf('pullMetadata(client, openViewerDb())');
  assert.notEqual(tokenCheck, -1);
  assert.notEqual(pull, -1);
  assert.ok(tokenCheck < pull, 'token must be checked before pullMetadata');
  assert.match(page, /if \(!token\) return offline\(/);
});

test('StudyList has no clinicId identifier', () => {
  const list = source('../../components/studies/StudyList.tsx');
  assert.doesNotMatch(list, /clinicId/);
});

test('study detail page flushes via the Clerk-backed dental client', () => {
  const page = source('../../app/studies/[studyId]/page.tsx');
  assert.match(page, /createDentalClient/);
  assert.match(page, /getDentalSupabaseAccessToken/);
  assert.doesNotMatch(page, /createBrowserClient/);
  assert.doesNotMatch(page, /auth\.getSession/);
});
