import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import type { Session } from '@supabase/supabase-js';
import { createBrowserClient, getClinicId } from './supabase.ts';

test('getClinicId reads clinic_id from JWT app_metadata only', () => {
  const session = { access_token: 'x', user: { app_metadata: { clinic_id: 'c-1' } } } as unknown as Session;
  assert.equal(getClinicId(session), 'c-1');
  assert.equal(getClinicId({ ...session, user: { app_metadata: {} } } as Session), null);
});

test('createBrowserClient returns null when Supabase env vars are absent', () => {
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  try {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    assert.equal(createBrowserClient(), null);
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    assert.equal(createBrowserClient(), null);
  } finally {
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalKey;
  }
});
