import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { resolveFixtureImagePath } from '../../../../lib/ds-viewer/fixturePaths.ts';
import { isLocalFixtureMode } from '../../../../lib/ds-viewer/localMode.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isLocalFixtureMode()) return new Response('Not found', { status: 404 });

  const requested = new URL(request.url).searchParams.get('path') ?? '';
  const resolved = resolveFixtureImagePath(requested, path.resolve(process.cwd(), '../fixtures'));
  if (!resolved) return new Response('Invalid fixture image path', { status: 400 });

  try {
    const bytes = await readFile(resolved);
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return new Response('Fixture image unavailable', { status: 404 });
    }
    return new Response('Could not read fixture image', { status: 500 });
  }
}
