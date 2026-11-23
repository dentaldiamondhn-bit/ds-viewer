/**
 * One-time, CLI-only reset of the disposable dental reference data.
 *
 * Scope is strictly dental_studies, dental_images and the bucket passed in
 * ResetOptions. A live run writes a metadata/object-key backup before it
 * deletes anything; image bytes remain recoverable from the read-only
 * DS Viewer source tree through the importer. Node builtins only.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type ResetOptions = {
  supabaseUrl: string;
  serviceRoleKey: string;
  bucket: string;
  dryRun?: boolean;
  backupDir?: string;
  fetchImpl?: typeof fetch;
};

export type ResetResult = {
  studiesBackedUp: number;
  imagesBackedUp: number;
  objectsBackedUp: number;
  studiesDeleted: number;
  imagesDeleted: number;
  objectsDeleted: number;
  backupPath: string | null;
};

type Row = Record<string, unknown>;

const ROW_PAGE_SIZE = 1000;
const OBJECT_PAGE_SIZE = 1000;
const DELETE_BATCH_SIZE = 100;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** UTC timestamp with colons replaced so the name is portable across filesystems. */
export function buildBackupFilename(now: Date): string {
  const date = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
  ].join('-');
  const time = [now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds()].map(pad).join('-');
  return `dental-backup-${date}T${time}.json`;
}

async function requireOk(response: Response, action: string): Promise<void> {
  if (!response.ok) {
    // Never include headers or request options here: they carry the service key.
    throw new Error(`${action} failed (${response.status}): ${await response.text()}`);
  }
}

function totalFromContentRange(response: Response): number | null {
  const header = response.headers.get('content-range');
  const value = header?.match(/\/(\d+)\s*$/)?.[1];
  return value === undefined ? null : Number(value);
}

function objectKeyPath(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

export async function resetDental(options: ResetOptions): Promise<ResetResult> {
  const baseUrl = options.supabaseUrl.replace(/\/+$/, '');
  const restUrl = `${baseUrl}/rest/v1`;
  const storageUrl = `${baseUrl}/storage/v1/object`;
  const doFetch = options.fetchImpl ?? fetch;
  const authHeaders = {
    apikey: options.serviceRoleKey,
    Authorization: `Bearer ${options.serviceRoleKey}`,
  };
  const dryRun = options.dryRun ?? true;

  async function fetchRows(table: 'dental_studies' | 'dental_images'): Promise<Row[]> {
    const rows: Row[] = [];
    for (let start = 0; ; start += ROW_PAGE_SIZE) {
      const response = await doFetch(`${restUrl}/${table}?select=*`, {
        headers: {
          ...authHeaders,
          Prefer: 'count=exact',
          Range: `${start}-${start + ROW_PAGE_SIZE - 1}`,
        },
      });
      await requireOk(response, `${table} select`);
      const page = (await response.json()) as Row[];
      rows.push(...page);
      const total = totalFromContentRange(response);
      if (page.length === 0 || page.length < ROW_PAGE_SIZE || (total !== null && rows.length >= total)) {
        break;
      }
    }
    return rows;
  }

  async function listObjects(): Promise<string[]> {
    const keys: string[] = [];
    for (let offset = 0; ; offset += OBJECT_PAGE_SIZE) {
      const response = await doFetch(`${storageUrl}/list/${options.bucket}`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prefix: '',
          limit: OBJECT_PAGE_SIZE,
          offset,
          sortBy: { column: 'name', order: 'asc' },
        }),
      });
      await requireOk(response, 'object list');
      const page = (await response.json()) as Array<{ name?: unknown }>;
      const names = page.flatMap(entry => typeof entry.name === 'string' ? [entry.name] : []);
      keys.push(...names);
      if (page.length < OBJECT_PAGE_SIZE) break;
    }
    return keys;
  }

  async function deleteObject(key: string): Promise<void> {
    const response = await doFetch(`${storageUrl}/${options.bucket}/${objectKeyPath(key)}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    await requireOk(response, `delete of object ${key}`);
  }

  async function deleteRows(table: 'dental_studies' | 'dental_images'): Promise<number> {
    const response = await doFetch(`${restUrl}/${table}?id=not.is.null`, {
      method: 'DELETE',
      headers: { ...authHeaders, Prefer: 'return=minimal,count=exact' },
    });
    await requireOk(response, `${table} delete`);
    return totalFromContentRange(response) ?? 0;
  }

  const studies = await fetchRows('dental_studies');
  const images = await fetchRows('dental_images');
  const objects = await listObjects();

  const counts = {
    studiesBackedUp: studies.length,
    imagesBackedUp: images.length,
    objectsBackedUp: objects.length,
    studiesDeleted: 0,
    imagesDeleted: 0,
    objectsDeleted: 0,
  };

  let backupPath: string | null = null;
  if (!dryRun) {
    if (options.backupDir) {
      backupPath = join(options.backupDir, buildBackupFilename(new Date()));
      writeFileSync(backupPath, JSON.stringify({
        generatedAt: new Date().toISOString(),
        bucket: options.bucket,
        studies,
        images,
        objects,
      }, null, 2));
    }

    for (let start = 0; start < objects.length; start += DELETE_BATCH_SIZE) {
      await Promise.all(objects.slice(start, start + DELETE_BATCH_SIZE).map(deleteObject));
      counts.objectsDeleted += Math.min(DELETE_BATCH_SIZE, objects.length - start);
    }
    counts.imagesDeleted = await deleteRows('dental_images');
    counts.studiesDeleted = await deleteRows('dental_studies');
  }

  console.log(JSON.stringify({ ...counts }));
  return { ...counts, backupPath };
}
