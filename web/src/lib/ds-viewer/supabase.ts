import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export { STORAGE_BUCKET } from './storageBucket.ts';

type DentalGlobals = {
  __dsViewerDentalTokenGetter?: (() => Promise<string | null>) | null;
  __dsViewerDentalClient?: SupabaseClient | null;
};

const dentalGlobal = globalThis as typeof globalThis & DentalGlobals;

/**
 * Register the Clerk-backed access-token getter for the dental client only.
 * Pass null on sign-out or unmount so a stale token is never reused.
 */
export function registerDentalSupabaseTokenGetter(
  getter: (() => Promise<string | null>) | null,
): void {
  dentalGlobal.__dsViewerDentalTokenGetter = getter;
}

/**
 * Resolve the current Clerk token. A missing or rejecting getter means "no
 * token" so offline / signed-out data access never throws.
 */
export async function getDentalSupabaseAccessToken(): Promise<string | null> {
  const getter = dentalGlobal.__dsViewerDentalTokenGetter;
  if (!getter) return null;
  try {
    return await getter();
  } catch {
    return null;
  }
}

/**
 * Build the dedicated dental client lazily so offline development and bare-Node
 * tests can import this module without configuration or browser globals. The
 * Clerk token is attached only to this client, never to a shared/global client.
 */
export function createDentalClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  if (!dentalGlobal.__dsViewerDentalClient) {
    dentalGlobal.__dsViewerDentalClient = createClient(url, anonKey, {
      auth: {
        persistSession: false,
        detectSessionInUrl: false,
        autoRefreshToken: false,
        storageKey: 'ds-viewer-dental',
      },
      accessToken: async () => getDentalSupabaseAccessToken(),
    });
  }
  return dentalGlobal.__dsViewerDentalClient;
}
