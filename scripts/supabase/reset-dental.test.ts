import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { buildBackupFilename, resetDental } from './reset-dental.ts';

const supabaseUrl = 'https://example.supabase.co';
const bucket = 'diamond_xrays';
const serviceRoleKey = 'test-service-role-key-never-print';

const studiesFixture = [
  { id: 'study-1', legacy_study_id: '56', patient_name: 'Alpha' },
  { id: 'study-2', legacy_study_id: '57', patient_name: 'Beta' },
];
const imagesFixture = [
  { id: 'image-1', legacy_image_id: '1234', annotations_json: { ratio: 0.1 } },
  { id: 'image-2', legacy_image_id: '1235', annotations_json: {} },
  { id: 'image-3', legacy_image_id: '1236', annotations_json: { ratio: 0.2 } },
];
/** Full object keys, matching `<PatientID>/<StudyID>/<file>` from the importer. */
const objectNamesFixture = ['78/56/one.jpg', '79/57/two.jpg'];

interface ListEntry {
  name?: unknown;
  id?: string | null;
}

function fileEntry(name: string): ListEntry {
  return {
    name,
    id: `id-${name}`,
    updated_at: '2026-11-22T00:00:00.000Z',
    created_at: '2026-11-22T00:00:00.000Z',
    last_accessed_at: null,
    metadata: { mimetype: 'image/jpeg' },
  };
}

/** Storage folders come back with id: null and are not deletable objects. */
function folderEntry(name: string): ListEntry {
  return {
    name,
    id: null,
    updated_at: '2026-11-22T00:00:00.000Z',
    created_at: '2026-11-22T00:00:00.000Z',
    last_accessed_at: null,
    prefix: `${name}/`,
  };
}

const listingByPrefix: Record<string, ListEntry[]> = {
  '': [folderEntry('78'), folderEntry('79')],
  '78/': [folderEntry('56')],
  '78/56/': [fileEntry('one.jpg')],
  '79/': [folderEntry('57')],
  '79/57/': [fileEntry('two.jpg')],
};

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function normalizedHeaders(init?: RequestInit): Record<string, string> {
  const result: Record<string, string> = {};
  const headers = init?.headers;
  if (headers && !Array.isArray(headers) && !(headers instanceof Headers)) {
    for (const [name, value] of Object.entries(headers as Record<string, string>)) {
      result[name.toLowerCase()] = String(value);
    }
  }
  return result;
}

function jsonResponse(data: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

function listPrefix(request: RecordedRequest): string {
  return (JSON.parse(request.body ?? '{}') as { prefix?: string }).prefix ?? '';
}

/** Injected fetch: no network, and any unexpected URL fails the test. */
function fakeFetch(
  requests: RecordedRequest[],
  onDelete?: (url: string) => void,
  listing: Record<string, ListEntry[]> | ((prefix: string) => ListEntry[]) = listingByPrefix,
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    requests.push({
      url,
      method,
      headers: normalizedHeaders(init),
      body: typeof init?.body === 'string' ? init.body : undefined,
    });

    if (url === `${supabaseUrl}/rest/v1/dental_studies?select=*` && method === 'GET') {
      return jsonResponse(studiesFixture, { 'content-range': '0-1/2' });
    }
    if (url === `${supabaseUrl}/rest/v1/dental_images?select=*` && method === 'GET') {
      return jsonResponse(imagesFixture, { 'content-range': '0-2/3' });
    }
    if (url === `${supabaseUrl}/storage/v1/object/list/${bucket}` && method === 'POST') {
      const prefix = listPrefix(requests[requests.length - 1]);
      const entries = typeof listing === 'function' ? listing(prefix) : (listing[prefix] ?? []);
      return jsonResponse(entries);
    }
    if (method === 'DELETE') {
      onDelete?.(url);
      if (url.startsWith(`${supabaseUrl}/rest/v1/dental_images`)) {
        return new Response(null, { status: 204, headers: { 'content-range': '0-2/3' } });
      }
      if (url.startsWith(`${supabaseUrl}/rest/v1/dental_studies`)) {
        return new Response(null, { status: 204, headers: { 'content-range': '0-1/2' } });
      }
      if (url.startsWith(`${supabaseUrl}/storage/v1/object/${bucket}/`)) {
        return new Response(null, { status: 204 });
      }
    }
    throw new Error(`Unexpected ${method} ${url}`);
  }) as typeof fetch;
}

function assertServiceRoleAuth(requests: RecordedRequest[]): void {
  assert.ok(requests.length > 0);
  for (const request of requests) {
    // A missing bearer would silently make RLS-scoped reads return zero rows.
    assert.equal(request.headers.authorization, `Bearer ${serviceRoleKey}`, request.url);
    assert.equal(request.headers.apikey, serviceRoleKey, request.url);
  }
}

function captureLog<T>(run: () => Promise<T>): Promise<{ result: T; text: string }> {
  const originalLog = console.log;
  const chunks: string[] = [];
  console.log = (...args: unknown[]): void => {
    chunks.push(args.map(arg => String(arg)).join(' '));
  };
  return run().then(
    result => {
      console.log = originalLog;
      return { result, text: chunks.join('\n') };
    },
    error => {
      console.log = originalLog;
      throw error;
    },
  );
}

test('backup filename uses UTC date and time components', () => {
  assert.equal(
    buildBackupFilename(new Date('2026-11-22T10:30:00Z')),
    'dental-backup-2026-11-22T10-30-00.json',
  );
});

test('dry run counts nested objects without DELETE requests, backup files or credentials in output', async () => {
  const backupDir = mkdtempSync(join(tmpdir(), 'reset-dental-dry-'));
  const requests: RecordedRequest[] = [];
  try {
    const { result, text } = await captureLog(() => resetDental({
      supabaseUrl,
      serviceRoleKey,
      bucket,
      dryRun: true,
      backupDir,
      fetchImpl: fakeFetch(requests),
    }));

    assert.deepEqual(result, {
      studiesBackedUp: 2,
      imagesBackedUp: 3,
      objectsBackedUp: 2,
      studiesDeleted: 0,
      imagesDeleted: 0,
      objectsDeleted: 0,
      backupPath: null,
    });
    assert.equal(requests.some(request => request.method === 'DELETE'), false);
    assert.deepEqual(readdirSync(backupDir), []);
    assert.deepEqual(
      requests.filter(request => request.url.includes('/rest/v1/')).map(request => request.url),
      [
        `${supabaseUrl}/rest/v1/dental_studies?select=*`,
        `${supabaseUrl}/rest/v1/dental_images?select=*`,
      ],
    );
    assert.equal(requests[0].headers.prefer, 'count=exact');
    assert.equal(requests[1].headers.prefer, 'count=exact');
    assert.deepEqual(
      requests.filter(request => request.url.includes('/list/')).map(listPrefix).sort(),
      ['', '78/', '78/56/', '79/', '79/57/'],
    );
    assertServiceRoleAuth(requests);
    assert.equal(text.includes(serviceRoleKey), false);
  } finally {
    rmSync(backupDir, { recursive: true, force: true });
  }
});

test('live reset backs up nested object keys first, then deletes only files in order', async () => {
  const backupDir = mkdtempSync(join(tmpdir(), 'reset-dental-live-'));
  const requests: RecordedRequest[] = [];
  try {
    const { result, text } = await captureLog(() => resetDental({
      supabaseUrl,
      serviceRoleKey,
      bucket,
      dryRun: false,
      backupDir,
      fetchImpl: fakeFetch(requests, () => {
        // A wipe with no recoverable metadata backup is never acceptable.
        assert.equal(readdirSync(backupDir).length, 1, 'backup must exist before first DELETE');
      }),
    }));

    assert.deepEqual(result, {
      studiesBackedUp: 2,
      imagesBackedUp: 3,
      objectsBackedUp: 2,
      studiesDeleted: 2,
      imagesDeleted: 3,
      objectsDeleted: 2,
      backupPath: result.backupPath,
    });
    assert.ok(result.backupPath, 'live run must report the backup path');
    assert.ok(result.backupPath.startsWith(backupDir));
    assert.match(
      basename(result.backupPath),
      /^dental-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.json$/,
    );
    const backup = JSON.parse(readFileSync(result.backupPath, 'utf8')) as Record<string, unknown>;
    assert.deepEqual(backup.studies, studiesFixture);
    assert.deepEqual(backup.images, imagesFixture);
    assert.deepEqual(backup.objects, objectNamesFixture);

    const deletes = requests.filter(request => request.method === 'DELETE');
    // One DELETE per file (2) plus one table-wide DELETE per dental table.
    assert.equal(deletes.length, 4);
    const objectDeletes = deletes.filter(request => request.url.includes('/storage/v1/object/'));
    assert.deepEqual(objectDeletes.map(request => request.url), [
      `${supabaseUrl}/storage/v1/object/${bucket}/78/56/one.jpg`,
      `${supabaseUrl}/storage/v1/object/${bucket}/79/57/two.jpg`,
    ]);
    const allowedPrefixes = [
      `${supabaseUrl}/rest/v1/dental_images`,
      `${supabaseUrl}/rest/v1/dental_studies`,
      `${supabaseUrl}/storage/v1/object/${bucket}/`,
    ];
    const stageOf = (url: string): string => {
      if (url.startsWith(`${supabaseUrl}/storage/v1/object/${bucket}/`)) return 'object';
      if (url.startsWith(`${supabaseUrl}/rest/v1/dental_images`)) return 'image';
      if (url.startsWith(`${supabaseUrl}/rest/v1/dental_studies`)) return 'study';
      return `forbidden:${url}`;
    };
    assert.deepEqual(deletes.map(request => stageOf(request.url)), [
      'object', 'object', 'image', 'study',
    ]);
    for (const request of deletes) {
      assert.ok(
        allowedPrefixes.some(prefix => request.url.startsWith(prefix)),
        `unexpected DELETE target ${request.url}`,
      );
      assert.equal(request.url.endsWith('/78') || request.url.endsWith('/79') || request.url.endsWith('/56') || request.url.endsWith('/57'), false, 'folder entries must never be DELETEd');
    }
    for (const forbidden of ['contacts', 'calendar', 'chat', 'inventory', 'profiles', 'other-bucket']) {
      assert.equal(requests.some(request => request.url.includes(forbidden)), false);
    }
    for (const request of requests) {
      assert.ok(
        request.url.startsWith(`${supabaseUrl}/rest/v1/dental_studies`) ||
        request.url.startsWith(`${supabaseUrl}/rest/v1/dental_images`) ||
        request.url.startsWith(`${supabaseUrl}/storage/v1/object/list/${bucket}`) ||
        request.url.startsWith(`${supabaseUrl}/storage/v1/object/${bucket}/`),
        `request outside the dental scope: ${request.url}`,
      );
    }
    assertServiceRoleAuth(requests);
    assert.equal(text.includes(serviceRoleKey), false);
    assert.deepEqual(JSON.parse(text), {
      studiesBackedUp: 2,
      imagesBackedUp: 3,
      objectsBackedUp: 2,
      studiesDeleted: 2,
      imagesDeleted: 3,
      objectsDeleted: 2,
    });
  } finally {
    rmSync(backupDir, { recursive: true, force: true });
  }
});

test('a self-repeating folder listing is depth-capped and cannot recurse forever', async () => {
  const requests: RecordedRequest[] = [];
  await assert.rejects(
    () => captureLog(() => resetDental({
      supabaseUrl,
      serviceRoleKey,
      bucket,
      dryRun: true,
      fetchImpl: fakeFetch(requests, undefined, () => [folderEntry('loop')]),
    })),
    /folder levels/,
  );

  const prefixes = requests.filter(request => request.url.includes('/list/')).map(listPrefix);
  assert.ok(prefixes.length <= 66, `runaway listing made ${prefixes.length} requests`);
  assert.equal(new Set(prefixes).size, prefixes.length, 'each prefix must be listed at most once');
});

test('live reset without backupDir fails before any request or DELETE', async () => {
  const requests: RecordedRequest[] = [];
  await assert.rejects(
    () => resetDental({
      supabaseUrl,
      serviceRoleKey,
      bucket,
      dryRun: false,
      fetchImpl: fakeFetch(requests),
    }),
    /backupDir/,
  );
  assert.deepEqual(requests, []);
});

test('reset refuses any bucket other than the shared diamond_xrays constant', async () => {
  const requests: RecordedRequest[] = [];
  await assert.rejects(
    () => resetDental({
      supabaseUrl,
      serviceRoleKey,
      bucket: 'other-bucket',
      dryRun: true,
      fetchImpl: fakeFetch(requests),
    }),
    /diamond_xrays/,
  );
  assert.deepEqual(requests, []);

  const source = readFileSync(new URL('./reset-dental.ts', import.meta.url), 'utf8');
  assert.match(source, /STORAGE_BUCKET/);
  assert.doesNotMatch(source, /['"]diamond_xrays['"]/);
});
