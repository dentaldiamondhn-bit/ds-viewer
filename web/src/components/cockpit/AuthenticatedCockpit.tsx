'use client';

import { useAuth, UserButton } from '@clerk/nextjs';
import { useEffect, useState } from 'react';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { createDentalClient, getDentalSupabaseAccessToken } from '../../lib/ds-viewer/supabase.ts';
import { pullMetadata } from '../../lib/ds-viewer/sync.ts';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import Cockpit from './Cockpit.tsx';
import { useCaptureOutbox } from './useCaptureOutbox.ts';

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

/** Signed-in shell: mirrors RLS-visible metadata before rendering the cockpit. */
export default function AuthenticatedCockpit() {
  const { isLoaded, isSignedIn } = useAuth();
  const outbox = useCaptureOutbox(isSignedIn === true);
  const [sync, setSync] = useState<SyncState>({ kind: 'idle' });
  const [refreshKey, setRefreshKey] = useState(0);
  const [studies, setStudies] = useState<ClinicStudy[]>([]);
  const [images, setImages] = useState<ClinicImage[]>([]);

  useEffect(() => {
    const db = openViewerDb();
    let cancelled = false;
    void Promise.all([db.studies.toArray(), db.images.toArray()])
      .then(([storedStudies, storedImages]) => {
        if (cancelled) return;
        setStudies(storedStudies);
        setImages(storedImages);
      })
      .catch(() => {
        if (!cancelled) setStudies([]);
      });
    return () => { cancelled = true; };
  }, [refreshKey]);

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
        const db = openViewerDb();
        const [storedStudies, storedImages] = await Promise.all([
          db.studies.toArray(),
          db.images.toArray(),
        ]);
        if (cancelled) return;
        setStudies(storedStudies);
        setImages(storedImages);
        setSync({ kind: 'synced', ...counts });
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
  }, [isLoaded, isSignedIn, refreshKey]);

  return (
    <div className="relative">
      <div className="fixed right-4 top-16 z-40"><UserButton /></div>
      <div className="ds-glass ds-rim fixed left-4 top-16 z-40 flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-clinical-ink">
        <span data-testid="capture-outbox-status">
          {outbox.syncing
            ? 'Uploading captures…'
            : `${outbox.pending} queued · ${outbox.failed} failed`}
        </span>
        <button
          type="button"
          onClick={outbox.retry}
          disabled={outbox.syncing || outbox.pending + outbox.failed === 0}
          className="rounded border border-current px-2 py-1 disabled:opacity-40"
        >
          Retry sync
        </button>
      </div>
      <Cockpit
        mode="remote"
        studies={studies}
        images={images}
        syncMessage={syncMessage(sync)}
        onRefresh={() => { setRefreshKey(key => key + 1); }}
      />
    </div>
  );
}
