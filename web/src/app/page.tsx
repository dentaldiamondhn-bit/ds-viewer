'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import StudyList from '../components/studies/StudyList.tsx';
import { openViewerDb } from '../lib/ds-viewer/db.ts';
import { createBrowserClient, getClinicId } from '../lib/ds-viewer/supabase.ts';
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

export default function HomePage() {
  const [sync, setSync] = useState<SyncState>({ kind: 'idle' });
  const [clinicId, setClinicId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const offline = (reason: string) => {
      if (!cancelled) setSync({ kind: 'offline', reason });
    };

    async function run() {
      const client = createBrowserClient();
      if (!client) return offline('Supabase is not configured');

      const { data, error } = await client.auth.getSession();
      if (cancelled) return;
      if (error || !data.session) return offline('Sign in to sync metadata');
      const activeClinicId = getClinicId(data.session);
      if (!activeClinicId) return offline('this account has no clinic assigned');
      setClinicId(activeClinicId);

      if (!cancelled) setSync({ kind: 'syncing' });
      try {
        const counts = await pullMetadata(client, activeClinicId, openViewerDb());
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
  }, []);

  return (
    <main className="min-h-screen bg-clinical-canvas px-5 py-10 sm:px-8">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="ds-floating-label">DS Viewer</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-clinical-ink">Studies</h1>
            <p className="mt-2 text-sm text-clinical-muted">Search your clinic&apos;s radiograph index offline.</p>
          </div>
          <Link
            href="/sign-in"
            className="ds-rim rounded-xl bg-clinical-surface/50 px-4 py-2 text-sm text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
          >
            Sign in
          </Link>
        </header>

        <p role="status" aria-live="polite" className="ds-floating-label">
          {syncMessage(sync)}
        </p>

        <StudyList refreshKey={refreshKey} clinicId={clinicId} />
      </div>
    </main>
  );
}
