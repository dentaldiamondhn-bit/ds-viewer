import test from 'node:test';
import assert from 'node:assert/strict';
import { pruneImageCache } from './imageCache.ts';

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
