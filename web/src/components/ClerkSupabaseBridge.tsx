'use client';

import { useAuth } from '@clerk/nextjs';
import { useEffect } from 'react';
import { registerDentalSupabaseTokenGetter } from '../lib/ds-viewer/supabase.ts';

/**
 * Feeds Clerk's session token to the dedicated dental Supabase client only.
 * Rendering this inside the provider keeps the getter in sync with sign-in state
 * without ever attaching a token to a shared/global client.
 */
export default function ClerkSupabaseBridge() {
  const { getToken, isSignedIn } = useAuth();

  useEffect(() => {
    if (!isSignedIn) {
      registerDentalSupabaseTokenGetter(null);
      return;
    }
    registerDentalSupabaseTokenGetter(async () => {
      // Supabase RLS requires role=authenticated, which the 'supabase' Clerk
      // JWT template supplies. Fall back to the default session token when
      // that template is not configured in the Clerk instance.
      try {
        const token = await getToken({ template: 'supabase' });
        if (token) return token;
      } catch {
        // Template unavailable; try the plain session token below.
      }
      return getToken();
    });
    return () => registerDentalSupabaseTokenGetter(null);
  }, [getToken, isSignedIn]);

  return null;
}
