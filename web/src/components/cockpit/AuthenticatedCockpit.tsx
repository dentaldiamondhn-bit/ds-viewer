'use client';

import { useAuth, UserButton } from '@clerk/nextjs';
import { useEffect, useState } from 'react';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { createDentalClient } from '../../lib/ds-viewer/supabase.ts';
import { pullMetadata, subscribeToRealtimeSync, filterVisibleStudies, filterVisibleImages } from '../../lib/ds-viewer/sync.ts';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import Cockpit from './Cockpit.tsx';
import { useCaptureOutbox } from './useCaptureOutbox.ts';

type SyncState =
  | { kind: 'idle' | 'syncing' }
  | { kind: 'offline'; reason: string }
  | { kind: 'synced'; studies: number; images: number; pending: number; failed: number }
  | { kind: 'error'; reason: string };

function syncMessage(state: SyncState): string {
  switch (state.kind) {
    case 'syncing':
      return 'Syncing study metadata…';
    case 'synced':
      if (state.pending > 0 || state.failed > 0) {
        return `${state.studies} studies · ${state.pending} pending${state.failed > 0 ? ` · ${state.failed} failed` : ''}`;
      }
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

      if (!cancelled) setSync({ kind: 'syncing' });
      try {
        await pullMetadata(client, openViewerDb());
        const db = openViewerDb();
        const [storedStudies, storedImages] = await Promise.all([
          db.studies.toArray(),
          db.images.toArray(),
        ]);
        if (cancelled) return;
        // Compute counts from local Dexie mirror, filtering soft-deleted studies/images.
        const visibleStudies = studies.filter((s) => !s.isDeleted);
        const visibleImages = storedImages.filter((i) => !i.isDeleted);
        setStudies(storedStudies);
        setImages(storedImages);
        setSync({
          kind: 'synced',
          studies: visibleStudies.length,
          images: visibleImages.length,
          pending: outbox.pending,
          failed: outbox.failed,
        });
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

  // Subscribe to Realtime changes on dental_studies and dental_images.
  // Merges remote changes into Dexie and refreshes the cockpit state live.
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const client = createDentalClient();
    if (!client) return;
    const db = openViewerDb();
    const cleanup = subscribeToRealtimeSync(client, db, () => {
      setRefreshKey((key) => key + 1);
    });
    return () => {
      cleanup();
    };
  }, [isLoaded, isSignedIn]);

  return (
    <div className="relative">
      <div className="fixed right-4 top-16 z-40"><UserButton /></div>
      <Cockpit
        mode="remote"
        studies={studies}
        images={images}
        syncMessage={syncMessage(sync)}
        onRefresh={() => { setRefreshKey(key => key + 1); }}
        outbox={{
          pending: outbox.pending,
          failed: outbox.failed,
          syncing: outbox.syncing,
          onRetry: outbox.retry,
        }}
      />
    </div>
  );
}
