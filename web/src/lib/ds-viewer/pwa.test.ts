import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

function source(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

test('manifest describes an installable DS Viewer app with SVG and raster icons', () => {
  const manifest = JSON.parse(source('../../../public/manifest.json')) as {
    name: string;
    display: string;
    start_url: string;
    icons: Array<{ src: string; sizes: string; type: string }>;
  };

  assert.match(manifest.name, /DS Viewer/);
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.ok(manifest.icons.some(icon => icon.src === '/icon.svg'));
  assert.ok(manifest.icons.some(icon => icon.src === '/icon-192.png' && icon.sizes === '192x192'));
  assert.ok(manifest.icons.some(icon => icon.src === '/icon-512.png' && icon.sizes === '512x512'));
  for (const asset of ['icon.svg', 'icon-192.png', 'icon-512.png']) {
    assert.ok(existsSync(new URL(`../../../public/${asset}`, import.meta.url)), `${asset} exists`);
  }
});

test('browser favicons and the Apple touch icon exist and are wired in metadata', () => {
  const layout = source('../../app/layout.tsx');
  for (const asset of [
    'favicon.ico',
    'favicon-32x32.png',
    'favicon-16x16.png',
    'apple-touch-icon.png',
  ]) {
    assert.ok(existsSync(new URL(`../../../public/${asset}`, import.meta.url)), `${asset} exists`);
    assert.ok(layout.includes(`/${asset}`), `metadata references /${asset}`);
  }
  assert.match(layout, /icons:\s*\{/, 'metadata.icons configured');
  assert.match(layout, /rel="manifest" href="\/manifest\.json"/, 'manifest linked in head');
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

test('service worker update prompt is Spanish', () => {
  const registrar = source('../../components/ServiceWorkerRegistrar.tsx');

  assert.match(registrar, /Nueva versión disponible/);
  assert.match(registrar, /Actualizar/);
  assert.match(registrar, /Más tarde/);
});
