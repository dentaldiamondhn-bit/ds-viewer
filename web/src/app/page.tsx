'use client';

import { useAuth, UserButton } from '@clerk/nextjs';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import StudyList from '../components/studies/StudyList.tsx';
import { openViewerDb } from '../lib/ds-viewer/db.ts';
import { createDentalClient, getDentalSupabaseAccessToken } from '../lib/ds-viewer/supabase.ts';
import { pullMetadata } from '../lib/ds-viewer/sync.ts';

type SyncState =
  | { kind: 'idle' | 'syncing' }
  | { kind: 'offline'; reason: string }
  | { kind: 'synced'; studies: number; images: number }
  | { kind: 'error'; reason: string };

function syncMessage(state: SyncState): string {
  switch (state.kind) {
    case 'syncing':
      return 'Syncing study metadata…';
    case 'synced':
      return `Synced ${state.studies} studies and ${state.images} images`;
    case 'offline':
    case 'error':
      return `Not synced — ${state.reason}. Showing studies already stored offline.`;
    default:
      return 'Checking sync status…';
  }
}

// Clerk 7.x no longer exports SignedIn/SignedOut, so mirror them locally with
// the same useAuth gate used by the sync effect.
function SignedIn({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  return isLoaded && isSignedIn ? <>{children}</> : null;
}

function SignedOut({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  return isLoaded && !isSignedIn ? <>{children}</> : null;
}

export default function HomePage() {
  const { isLoaded, isSignedIn } = useAuth();
  const [sync, setSync] = useState<SyncState>({ kind: 'idle' });
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!isLoaded) return;
    let cancelled = false;
    const offline = (reason: string) => {
      if (!cancelled) setSync({ kind: 'offline', reason });
    };

    async function run() {
      if (!isSignedIn) return offline('Sign in to sync metadata');
      const client = createDentalClient();
      if (!client) return offline('Supabase is not configured');

      // A missing/rejected Clerk token would make the dental client fall back
      // to an anon request; under authenticated-only RLS that returns zero rows.
      const token = await getDentalSupabaseAccessToken();
      if (!token) return offline('Clerk token unavailable — sign in again to sync');

      if (!cancelled) setSync({ kind: 'syncing' });
      try {
        const counts = await pullMetadata(client, openViewerDb());
        if (cancelled) return;
        setSync({ kind: 'synced', ...counts });
        setRefreshKey(key => key + 1);
      } catch (cause) {
        if (!cancelled) {
          setSync({ kind: 'error', reason: cause instanceof Error ? cause.message : 'metadata sync failed' });
        }
      }
    }

    void run().catch((cause: unknown) => {
      if (!cancelled) {
        setSync({ kind: 'error', reason: cause instanceof Error ? cause.message : 'metadata sync failed' });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isLoaded, isSignedIn]);

  return (
    <main className="min-h-screen bg-clinical-canvas px-5 py-10 sm:px-8">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="ds-floating-label">DS Viewer</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-clinical-ink">Studies</h1>
            <p className="mt-2 text-sm text-clinical-muted">Search your clinic&apos;s radiograph index offline.</p>
          </div>
          <SignedIn>
            <UserButton />
          </SignedIn>
          <SignedOut>
            <Link
              href="/sign-in"
              className="ds-rim rounded-xl bg-clinical-surface/50 px-4 py-2 text-sm text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
            >
              Sign in
            </Link>
          </SignedOut>
        </header>

        <p role="status" aria-live="polite" className="ds-floating-label">
          {syncMessage(sync)}
        </p>

        <StudyList refreshKey={refreshKey} />
      </div>
    </main>
  );
}
