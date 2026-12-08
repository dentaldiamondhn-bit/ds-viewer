'use client';

import { useCallback, useEffect, useState } from 'react';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import type { LocalFixturePayload } from '../../lib/ds-viewer/fixtureRows.ts';
import { seedLocalFixtures } from '../../lib/ds-viewer/localFixtures.ts';
import type { ClinicImage, ClinicStudy } from '../../lib/ds-viewer/types.ts';
import Cockpit from './Cockpit.tsx';

/** Dev-only shell: seeds the offline mirror from the runtime fixture API. */
export default function LocalCockpit() {
  const [studies, setStudies] = useState<ClinicStudy[]>([]);
  const [images, setImages] = useState<ClinicImage[]>([]);
  const [fixtureStudyIds, setFixtureStudyIds] = useState<string[]>([]);
  const [syncMessage, setSyncMessage] = useState<string | undefined>(undefined);

  const load = useCallback(async () => {
    setSyncMessage('Cargando índice local de prueba…');
    try {
      const response = await fetch('/api/local-fixtures');
      if (!response.ok) throw new Error(`fixture API returned ${response.status}`);
      const payload = await response.json() as LocalFixturePayload;
      const db = openViewerDb();
      const result = await seedLocalFixtures(db, payload);
      const [storedStudies, storedImages] = await Promise.all([
        db.studies.toArray(),
        db.images.toArray(),
      ]);
      setStudies(storedStudies);
      setImages(storedImages);
      setFixtureStudyIds(result.fixtureStudyIds);
      setSyncMessage(
        `Se cargaron ${result.studies} estudios y ${result.images} imágenes desde los datos locales de prueba (${result.removed} filas obsoletas eliminadas)`,
      );
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : 'error desconocido';
      try {
        const db = openViewerDb();
        const [storedStudies, storedImages] = await Promise.all([
          db.studies.toArray(),
          db.images.toArray(),
        ]);
        setStudies(storedStudies);
        setImages(storedImages);
      } catch {
        // IndexedDB may be blocked; the empty state is handled by Cockpit.
      }
      setFixtureStudyIds([]);
      setSyncMessage(`Datos locales de prueba no disponibles — ${reason}. Se muestran los estudios ya guardados sin conexión.`);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Cockpit
      mode="local"
      studies={studies}
      images={images}
      fixtureStudyIds={fixtureStudyIds}
      syncMessage={syncMessage}
      onRefresh={() => { void load(); }}
    />
  );
}
