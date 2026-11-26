import * as path from 'node:path';
import { buildLocalFixturePayload } from '../../../lib/ds-viewer/fixtureRows.ts';
import { listImages, listPatients, listStudies, openHData } from '../../../lib/ds-viewer/hdata.ts';
import { isLocalFixtureMode } from '../../../lib/ds-viewer/localMode.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  if (!isLocalFixtureMode()) return new Response('Not found', { status: 404 });

  const fixturesRoot = path.resolve(process.cwd(), '../fixtures');
  const db = openHData(path.join(fixturesRoot, 'HData.db'));
  try {
    const payload = buildLocalFixturePayload(
      listStudies(db),
      listImages(db, { fixturesRoot }),
      listPatients(db),
    );
    return Response.json(payload);
  } finally {
    db.close();
  }
}
