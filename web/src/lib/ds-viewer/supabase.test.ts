import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { createDentalClient, resetDentalClientForTests } from './supabase.ts';

test('createDentalClient returns null when Supabase env vars are absent', () => {
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  try {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    resetDentalClientForTests();
    assert.equal(createDentalClient(), null);
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    resetDentalClientForTests();
    assert.equal(createDentalClient(), null);
  } finally {
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalKey;
    resetDentalClientForTests();
  }
});

test('createDentalClient does not attach a Clerk accessToken callback', () => {
  const source = readFileSync(new URL('./supabase.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /accessToken/);
  assert.match(source, /NEXT_PUBLIC_SUPABASE_URL/);
  assert.match(source, /NEXT_PUBLIC_SUPABASE_ANON_KEY/);
});

test('env template documents every browser-visible variable without a service-role key', () => {
  const templateUrl = new URL('../../../.env.local.example', import.meta.url);
  assert.ok(existsSync(templateUrl), 'env template must exist');
  const example = readFileSync(templateUrl, 'utf8');
  for (const name of [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY',
    'CLERK_SECRET_KEY',
  ]) {
    assert.match(example, new RegExp(`^${name}=$`, 'm'), `${name} missing from env template`);
  }
  assert.match(example, /diamond_xrays/);
  assert.doesNotMatch(example, /^SUPABASE_SERVICE_ROLE_KEY=/m);
});
