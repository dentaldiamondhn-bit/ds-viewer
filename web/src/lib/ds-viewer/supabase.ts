import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export { STORAGE_BUCKET } from './storageBucket.ts';

let dentalClient: SupabaseClient | null | undefined;

/**
 * Build the dedicated dental client lazily so offline development and bare-Node
 * tests can import this module without configuration or browser globals. The
 * client uses the anon key directly (no Clerk JWT is attached): Supabase
 * verifies its own anon-key JWT, while Clerk-issued tokens cannot be verified
 * without registering Clerk's JWKS in Supabase - an extra configuration step
 * this app deliberately avoids, mirroring diamond-link's main supabase
 * client which uses the anon key for table access.
 */
export function createDentalClient(): SupabaseClient | null {
  if (dentalClient !== undefined) return dentalClient;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    dentalClient = null;
    return dentalClient;
  }
  dentalClient = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      detectSessionInUrl: false,
      autoRefreshToken: false,
      storageKey: 'ds-viewer-dental',
    },
  });
  return dentalClient;
}

/** Test-only reset hook. */
export function resetDentalClientForTests(): void {
  dentalClient = undefined;
}
