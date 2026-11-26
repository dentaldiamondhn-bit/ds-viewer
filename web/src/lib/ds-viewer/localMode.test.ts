import test from 'node:test';
import assert from 'node:assert/strict';
import { isLocalFixtureMode } from './localMode.ts';

test('development without a Supabase URL enables local fixture mode', () => {
  assert.equal(isLocalFixtureMode({ NODE_ENV: 'development' }), true);
});

test('a configured Supabase URL disables local fixture mode in development', () => {
  assert.equal(
    isLocalFixtureMode({
      NODE_ENV: 'development',
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
    }),
    false,
  );
});

test('production never auto-enables local fixture mode', () => {
  assert.equal(isLocalFixtureMode({ NODE_ENV: 'production' }), false);
});

test('the explicit local fixture flag cannot override production', () => {
  assert.equal(
    isLocalFixtureMode({ NODE_ENV: 'production', NEXT_PUBLIC_LOCAL_FIXTURES: '1' }),
    false,
  );
});
