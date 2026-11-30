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
      let templateToken: string | null = null;
      let templateError: string | null = null;
      try {
        templateToken = await getToken({ template: 'supabase' });
      } catch (err) {
        templateError = err instanceof Error ? err.message : String(err);
      }
      // Diagnostic (development only, no token values logged): records which
      // Clerk token path was taken so the 'No suitable key or wrong key type'
      // PostgREST error can be correlated with template availability.
      if (typeof window !== 'undefined' && process.env.NODE_ENV === 'development') {
        void console.log('[ds-viewer] Clerk Supabase token path:', {
          template: !!templateToken,
          fallback: !templateToken,
          templateError,
        });
      }
      if (templateToken) return templateToken;
      return getToken();
    });
    return () => registerDentalSupabaseTokenGetter(null);
  }, [getToken, isSignedIn]);

  return null;
}
