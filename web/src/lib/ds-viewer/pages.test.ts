import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function source(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

test('authenticated cockpit uses Clerk auth with the dental client and clinic-free sync', () => {
  const cockpit = source('../../components/cockpit/AuthenticatedCockpit.tsx');
  assert.match(cockpit, /useAuth/);
  assert.match(cockpit, /createDentalClient/);
  assert.match(cockpit, /pullMetadata\(client, openViewerDb\(\)\)/);
  assert.doesNotMatch(cockpit, /getClinicId/);
  assert.doesNotMatch(cockpit, /filterStudiesForClinic/);
});

test('authenticated cockpit verifies a fresh Clerk token before touching the offline mirror', () => {
  const page = source('../../components/cockpit/AuthenticatedCockpit.tsx');
  assert.match(page, /getDentalSupabaseAccessToken/);
  const tokenCheck = page.indexOf('await getDentalSupabaseAccessToken()');
  const pull = page.indexOf('pullMetadata(client, openViewerDb())');
  assert.notEqual(tokenCheck, -1);
  assert.notEqual(pull, -1);
  assert.ok(tokenCheck < pull, 'token must be checked before pullMetadata');
  assert.match(page, /if \(!token\) return offline\(/);
});

test('home page selects local fixture mode without calling Clerk auth', () => {
  const page = source('../../app/page.tsx');
  assert.match(page, /isLocalFixtureMode\(\)/);
  assert.doesNotMatch(page, /useAuth\(/);
});

test('sign-in page short-circuits local fixture mode', () => {
  const page = source('../../app/sign-in/page.tsx');
  assert.match(page, /isLocalFixtureMode\(\)/);
});

test('middleware bypasses Clerk in local mode and keeps the fixture API public', () => {
  const middleware = source('../../middleware.ts');
  assert.match(middleware, /isLocalFixtureMode\(\)/);
  assert.match(middleware, /NextResponse\.next\(\)/);
  assert.match(middleware, /'\/api\/local-fixtures\(\.\*\)'/);
});

test('middleware keeps static calibration assets public', () => {
  const middleware = source('../../middleware.ts');
  assert.match(middleware, /'\/calibration\(\.\*\)'/);
});

test('layout omits the Clerk bridge in local mode but keeps the worker', () => {
  const layout = source('../../app/layout.tsx');
  assert.match(layout, /if \(isLocalFixtureMode\(\)\) return shell\(\);/);
  assert.match(layout, /shell\(<ClerkSupabaseBridge \/>\)/);
  assert.match(layout, /ServiceWorkerRegistrar/);
});

test('Clerk bridge requests the supabase JWT template with a session-token fallback', () => {
  const bridge = source('../../components/ClerkSupabaseBridge.tsx');
  assert.match(bridge, /getToken\(\{\s*template:\s*'supabase'\s*\}\)/);
  assert.match(bridge, /catch/);
  assert.match(bridge, /return getToken\(\);/);
  assert.doesNotMatch(bridge, /registerDentalSupabaseTokenGetter\(\(\) => getToken\(\)\)/);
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
