'use client';

import { useAuth, UserButton } from '@clerk/nextjs';
import { useEffect, useState } from 'react';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import { createDentalClient } from '../../lib/ds-viewer/supabase.ts';
import { pullMetadata, subscribeToRealtimeSync } from '../../lib/ds-viewer/sync.ts';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import Cockpit from './Cockpit.tsx';
import { useCaptureOutbox } from './useCaptureOutbox.ts';
import { loadUserPreferences, readStoredPreferences, type UserPreferences } from '../../lib/ds-viewer/preferences.ts';

type SyncState =
  | { kind: 'idle' | 'syncing' }
  | { kind: 'offline'; reason: string }
  | { kind: 'synced'; studies: number; images: number; pending: number; failed: number }
  | { kind: 'error'; reason: string };

function syncMessage(state: SyncState): string {
  switch (state.kind) {
    case 'syncing':
      return 'Sincronizando metadatos de estudios…';
    case 'synced':
      if (state.pending > 0 || state.failed > 0) {
        return `${state.studies} estudios · ${state.pending} pendientes${state.failed > 0 ? ` · ${state.failed} fallidas` : ''}`;
      }
      return `Se sincronizaron ${state.studies} estudios y ${state.images} imágenes`;
    case 'offline':
    case 'error':
      return `Sin sincronizar — ${state.reason}. Se muestran los estudios ya guardados sin conexión.`;
    default:
      return 'Comprobando estado de sincronización…';
  }
}

/** Signed-in shell: mirrors RLS-visible metadata before rendering the cockpit. */
export default function AuthenticatedCockpit() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const outbox = useCaptureOutbox(true);
  const [sync, setSync] = useState<SyncState>({ kind: 'idle' });
  const [refreshKey, setRefreshKey] = useState(0);
  const [studies, setStudies] = useState<ClinicStudy[]>([]);
  const [images, setImages] = useState<ClinicImage[]>([]);
  const [preferences, setPreferences] = useState<UserPreferences>(() => ({
    viewSettings: {
      theme: 'dark',
      reverseOrder: false,
      notation: 'fdi',
      dentition: 'permanent',
      imageInspectorCollapsed: false,
      leftVisible: true,
      rightVisible: true,
      odontogramVisible: true,
      tiled: false,
    },
    panelSizes: { left: 272, right: 300 },
  }));
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const supabase = createDentalClient();

  useEffect(() => {
    let cancelled = false;
    setPreferences(readStoredPreferences());
    void loadUserPreferences(supabase, userId).then((prefs) => {
      if (cancelled) return;
      setPreferences(prefs);
      setPrefsLoaded(true);
    }).catch(() => {
      if (!cancelled) setPrefsLoaded(true);
    });
    return () => { cancelled = true; };
  }, [userId]);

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
      if (!isSignedIn) return offline('Inicie sesión para sincronizar metadatos');
      const client = createDentalClient();
      if (!client) return offline('Supabase no está configurado');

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
        setSync({ kind: 'synced', ...counts, pending: outbox.pending, failed: outbox.failed });
      } catch (cause) {
        if (!cancelled) {
          setSync({ kind: 'error', reason: cause instanceof Error ? cause.message : 'falló la sincronización de metadatos' });
        }
      }
    }

    void run().catch((cause: unknown) => {
      if (!cancelled) {
        setSync({ kind: 'error', reason: cause instanceof Error ? cause.message : 'falló la sincronización de metadatos' });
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
        initialPreferences={preferences}
        preferencesClient={supabase}
        preferencesUserId={userId ?? null}
      />
    </div>
  );
}
