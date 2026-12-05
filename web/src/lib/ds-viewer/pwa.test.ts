import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

function source(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

test('manifest describes an installable DS Viewer app with an SVG icon', () => {
  const manifest = JSON.parse(source('../../../public/manifest.json')) as {
    name: string;
    display: string;
    start_url: string;
    icons: Array<{ src: string }>;
  };

  assert.match(manifest.name, /DS Viewer/);
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.ok(manifest.icons.some((icon) => icon.src === '/icon.svg'));
  assert.ok(existsSync(new URL('../../../public/icon.svg', import.meta.url)));
});

test('service worker caches only the shell and handles updates', () => {
  const worker = source('../../../public/sw.js');

  // Bumped to v3 to force updates on mobile/tablet clients with broken v2 workers
  assert.match(worker, /const CACHE_NAME = 'ds-viewer-shell-v3'/);
  assert.match(
    worker,
    /addAll\(\['\/', '\/sign-in', '\/manifest\.json', '\/icon\.svg'\]\)/,
  );
  assert.match(worker, /skipWaiting\(\)/);
  assert.match(worker, /addEventListener\(\s*['"]activate['"][\s\S]*?caches\.delete/);
  assert.match(worker, /clients\.claim\(\)/);
  assert.match(worker, /fetch\(/);
  assert.match(worker, /navigation/);
  assert.match(worker, /caches\.match\(\s*['"]\/['"]/);
  assert.match(worker, /request\.method\s*!==\s*['"]GET['"]/);
  assert.match(worker, /url\.origin\s*!==\s*self\.location\.origin/);
  assert.doesNotMatch(worker, /supabase/i);
});

test('service worker bypasses Clerk auth handshakes and auth routes', () => {
  const worker = source('../../../public/sw.js');

  // Bypass function exists and checks for Clerk handshake params
  assert.match(worker, /isClerkAuthHandshake/);
  assert.match(worker, /__clerk_handshake/);
  assert.match(worker, /__clerk_db_jwt/);

  // Early return for Clerk auth handshakes AND navigation requests
  assert.match(worker, /if\s*\(\s*isClerkAuthHandshake\(url\)\s*\|\|\s*request\.mode\s*===\s*['"]navigate['"]\s*\)\s*\{\s*return\s*;\s*\}/);

  // Also bypasses sign-in, sign-up, and API routes
  assert.match(worker, /pathname\.startsWith\(\s*['"]\/sign-in['"]\s*\)/);
  assert.match(worker, /pathname\.startsWith\(\s*['"]\/sign-up['"]\s*\)/);
  assert.match(worker, /pathname\.startsWith\(\s*['"]\/api\/['"]\s*\)/);
});

test('registrar registers the production worker and offers an update reload', () => {
  const registrar = source('../../components/ServiceWorkerRegistrar.tsx');

  assert.match(registrar, /serviceWorker\.register\(\s*['"]\/sw\.js['"]\s*\)/);
  assert.match(registrar, /NODE_ENV/);
  assert.match(registrar, /SKIP_WAITING/);
});
