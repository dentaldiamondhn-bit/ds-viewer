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
    registerDentalSupabaseTokenGetter(() => getToken());
    return () => registerDentalSupabaseTokenGetter(null);
  }, [getToken, isSignedIn]);

  return null;
}
