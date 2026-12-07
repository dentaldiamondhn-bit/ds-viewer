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

test('authenticated cockpit pulls metadata via the anon-key dental client', () => {
  const page = source('../../components/cockpit/AuthenticatedCockpit.tsx');
  assert.match(page, /createDentalClient/);
  assert.match(page, /pullMetadata\(client, openViewerDb\(\)\)/);
  const clientCheck = page.indexOf('const client = createDentalClient()');
  const pull = page.indexOf('pullMetadata(client, openViewerDb())');
  assert.notEqual(clientCheck, -1);
  assert.notEqual(pull, -1);
  assert.ok(clientCheck < pull, 'client must be created before pullMetadata');
  assert.doesNotMatch(page, /getDentalSupabaseAccessToken/);
});

test('home page selects local fixture mode without calling Clerk auth', () => {
  const page = source('../../app/page.tsx');
  assert.match(page, /isLocalFixtureMode\(\)/);
  assert.doesNotMatch(page, /useAuth\(/);
});

test('sign-in page short-circuits local fixture mode', () => {
  const page = source('../../app/sign-in/[[...rest]]/page.tsx');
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
  assert.match(layout, /shell\(\)/);
  assert.match(layout, /ServiceWorkerRegistrar/);
});

test('app shell declares Spanish language and clinical metadata', () => {
  const layout = source('../../app/layout.tsx');
  assert.match(layout, /<html lang="es"/);
  assert.match(layout, /description: 'Visor clínico de radiografías dentales'/);
});

test('sign-in shell exposes the Spanish offline-mode copy', () => {
  const page = source('../../app/sign-in/[[...rest]]/page.tsx');
  assert.match(page, /Modo sin conexión/);
  assert.match(page, /El modo local de prueba está activo\. No se requiere iniciar sesión\./);
  assert.match(page, /Abrir visor/);
  assert.match(page, /Iniciar sesión/);
});

test('standalone route pages use Spanish clinical copy', () => {
  const patient = source('../../app/patients/[patientNo]/page.tsx');
  assert.match(patient, /Cargando…/);
  assert.match(patient, /No disponible/);
  assert.match(patient, /Sin descripción/);
  assert.match(patient, /Volver/);
  assert.match(patient, /Todos los estudios/);

  const study = source('../../app/studies/[studyId]/page.tsx');
  assert.match(study, /Cargando…/);
  assert.match(study, /No disponible/);
  assert.match(study, /Sin descripción/);
  assert.match(study, /Volver/);
  assert.match(study, /Todos los estudios/);
});

test('standalone lists render clinical timestamps through formatClinicalDateTime', () => {
  const list = source('../../components/studies/StudyList.tsx');
  assert.match(list, /formatClinicalDateTime/);
  assert.match(list, /Sin descripción/);
  const patient = source('../../app/patients/[patientNo]/page.tsx');
  assert.match(patient, /formatClinicalDateTime/);
  const study = source('../../app/studies/[studyId]/page.tsx');
  assert.match(study, /formatClinicalDateTime/);
});

test('StudyList has no clinicId identifier', () => {
  const list = source('../../components/studies/StudyList.tsx');
  assert.doesNotMatch(list, /clinicId/);
});

test('study detail page flushes via the dental client', () => {
  const page = source('../../app/studies/[studyId]/page.tsx');
  assert.match(page, /createDentalClient/);
  assert.doesNotMatch(page, /getDentalSupabaseAccessToken/);
  assert.doesNotMatch(page, /createBrowserClient/);
  assert.doesNotMatch(page, /auth\.getSession/);
});
