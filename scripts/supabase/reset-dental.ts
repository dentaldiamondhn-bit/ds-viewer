/**
 * One-time, CLI-only reset of the disposable dental reference data.
 *
 * Scope is strictly dental_studies, dental_images and the shared
 * STORAGE_BUCKET. A live run requires a backup dir and writes a metadata/
 * object-key backup before it deletes anything; image bytes remain recoverable
 * from the read-only DS Viewer source tree through the importer. Node builtins
 * only.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { STORAGE_BUCKET } from '../../web/src/lib/ds-viewer/storageBucket.ts';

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
/** Stop runaway listings: repeated prefixes (cycles) and implausibly deep paths. */
const MAX_FOLDER_DEPTH = 64;
const MAX_LIST_PAGES_PER_PREFIX = 10_000;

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

  // Both guards are before every fetch/DELETE: a live wipe without a backup or
  // against another bucket must fail without touching Supabase at all.
  if (!dryRun && !options.backupDir) {
    throw new Error('A live reset requires backupDir; refusing to delete without a metadata backup.');
  }
  if (options.bucket !== STORAGE_BUCKET) {
    throw new Error(
      `resetDental only supports the ${STORAGE_BUCKET} bucket (received "${options.bucket}"); ` +
      `SUPABASE_BUCKET must be exactly ${STORAGE_BUCKET}.`,
    );
  }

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

  type StorageEntry = {
    name?: unknown;
    id?: unknown;
  };

  /** Page through one Storage path. Storage lists are shallow, not recursive. */
  async function listPrefix(prefix: string): Promise<StorageEntry[]> {
    const entries: StorageEntry[] = [];
    for (let offset = 0, page = 0; ; offset += OBJECT_PAGE_SIZE, page += 1) {
      if (page >= MAX_LIST_PAGES_PER_PREFIX) {
        throw new Error(`object listing for "${prefix}" did not terminate`);
      }
      const response = await doFetch(`${storageUrl}/list/${options.bucket}`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prefix,
          limit: OBJECT_PAGE_SIZE,
          offset,
          sortBy: { column: 'name', order: 'asc' },
        }),
      });
      await requireOk(response, 'object list');
      const batch = (await response.json()) as StorageEntry[];
      entries.push(...batch);
      if (batch.length < OBJECT_PAGE_SIZE) break;
    }
    return entries;
  }

  /**
   * Walk folders recursively. `id: null` marks a folder: it is a prefix to list
   * next, never a deletable object. Only entries with a string id (files) become
   * backup/delete keys. Visited prefixes and a depth cap stop cyclic listings.
   */
  async function walkPrefix(
    prefix: string,
    depth: number,
    visited: Set<string>,
    keys: Set<string>,
  ): Promise<void> {
    if (visited.has(prefix)) return;
    visited.add(prefix);
    if (depth > MAX_FOLDER_DEPTH) {
      throw new Error(`object listing exceeded ${MAX_FOLDER_DEPTH} folder levels`);
    }

    for (const entry of await listPrefix(prefix)) {
      if (typeof entry.name !== 'string') continue;
      const segments = entry.name.split('/').filter(segment => segment.length > 0);
      if (segments.length === 0) continue;
      const path = `${prefix}${segments.join('/')}`;
      if (entry.id === null) {
        await walkPrefix(`${path}/`, depth + 1, visited, keys);
      } else if (typeof entry.id === 'string' && entry.id.length > 0) {
        keys.add(path);
      }
    }
  }

  async function listObjects(): Promise<string[]> {
    const keys = new Set<string>();
    await walkPrefix('', 0, new Set<string>(), keys);
    return [...keys];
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
