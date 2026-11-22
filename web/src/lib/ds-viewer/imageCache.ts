/** Metadata for one cached on-demand JPEG. Deliberately free of Dexie and browser globals. */
export interface CacheEntry {
  imageId: string;
  bytes: number;
  lastUsed: number;
}

/** Hard cap for the on-demand JPEG cache (250 MiB). */
export const IMAGE_CACHE_MAX_BYTES = 250 * 1024 * 1024;

/**
 * Evict least-recently-used entries until the cache fits `maxBytes`.
 * Protected ids are never evicted — even when they alone exceed the budget —
 * and survivors are returned in their original order.
 */
export function pruneImageCache(
  entries: CacheEntry[],
  maxBytes: number,
  protectedIds: ReadonlySet<string>,
): CacheEntry[] {
  const evicted = new Set<number>();
  let totalBytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);

  const oldestFirst = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.lastUsed - b.entry.lastUsed || a.index - b.index);

  for (const { entry, index } of oldestFirst) {
    if (totalBytes <= maxBytes) break;
    if (protectedIds.has(entry.imageId)) continue;
    evicted.add(index);
    totalBytes -= entry.bytes;
  }

  return entries.filter((_, index) => !evicted.has(index));
}
