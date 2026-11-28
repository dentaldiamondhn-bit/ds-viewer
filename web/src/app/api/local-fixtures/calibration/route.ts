import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { resolveCalibrationPath } from '../../../../lib/ds-viewer/calibrationPaths.ts';
import { isLocalFixtureMode } from '../../../../lib/ds-viewer/localMode.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isLocalFixtureMode()) return new Response('Not found', { status: 404 });

  const name = new URL(request.url).searchParams.get('file') ?? '';
  const resolved = resolveCalibrationPath(name, path.resolve(process.cwd(), '../fixtures'));
  if (!resolved) return new Response('Invalid calibration file', { status: 400 });

  try {
    const bytes = await readFile(resolved);
    const contentType = name.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': contentType, 'Cache-Control': 'private, max-age=3600' },
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return new Response('Calibration file unavailable', { status: 404 });
    }
    return new Response('Could not read calibration file', { status: 500 });
  }
}
