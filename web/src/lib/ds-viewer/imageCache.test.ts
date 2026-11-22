import test from 'node:test';
import assert from 'node:assert/strict';
import { pruneImageCache, shouldCacheLoadedImage } from './imageCache.ts';

test('pruneImageCache evicts oldest first until under budget', () => {
  const entries = [
    { imageId: 'a', bytes: 100, lastUsed: 1 },
    { imageId: 'b', bytes: 100, lastUsed: 2 },
    { imageId: 'c', bytes: 100, lastUsed: 3 },
  ];
  assert.deepEqual(pruneImageCache(entries, 200, new Set()).map(e => e.imageId), ['b', 'c']);
});

test('pruneImageCache never evicts the protected (currently open) image', () => {
  const entries = [
    { imageId: 'open', bytes: 150, lastUsed: 1 },
    { imageId: 'old', bytes: 150, lastUsed: 2 },
    { imageId: 'new', bytes: 150, lastUsed: 3 },
  ];
  const kept = pruneImageCache(entries, 300, new Set(['open']));
  assert.ok(kept.some(e => e.imageId === 'open'));
  assert.ok(kept.reduce((n, e) => n + e.bytes, 0) <= 300);
});

test('on-demand caching fetches bytes only for a decoded network image', () => {
  assert.equal(shouldCacheLoadedImage({ fromCache: false, decoded: true, hasPublicUrl: true }), true);
  // Bytes already read from the LRU must not be fetched and re-written.
  assert.equal(shouldCacheLoadedImage({ fromCache: true, decoded: true, hasPublicUrl: true }), false);
  // Tainted/undecodable JPEGs must never enter the cache.
  assert.equal(shouldCacheLoadedImage({ fromCache: false, decoded: false, hasPublicUrl: true }), false);
  // Offline-first rows have no URL to fetch bytes from.
  assert.equal(shouldCacheLoadedImage({ fromCache: false, decoded: true, hasPublicUrl: false }), false);
});
