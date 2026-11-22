import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';

export const STORAGE_BUCKET = 'diamond_xrays';

let browserClient: SupabaseClient | null = null;

/**
 * Build the public browser client lazily so offline development and bare-Node
 * tests can import this module without configuration or browser globals.
 */
export function createBrowserClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  if (!browserClient) browserClient = createClient(url, anonKey);
  return browserClient;
}

/** The clinic scope is the JWT's app_metadata claim; no other claim is trusted. */
export function getClinicId(session: Session): string | null {
  const clinicId = session.user.app_metadata?.clinic_id;
  return typeof clinicId === 'string' ? clinicId : null;
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  const client = createBrowserClient();
  if (!client) {
    throw new Error(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.',
    );
  }
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
}
