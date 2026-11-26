/** Pure validation for the dev-only fixture JPEG route. */

import * as path from 'node:path';

const LEGACY_IMAGE_NAME = /^\d+\/\d+\/[\w.-]+\.jpg(?:\.del)?$/;

/** Convert a resolved image row into a route-local URL path. */
export function fixtureImageUrl(imagePath: string): string {
  const relative = imagePath.replace(/^images\//, '');
  return `/api/local-fixtures/image?path=${encodeURIComponent(relative)}`;
}

/**
 * Resolve a caller-supplied relative path to a file inside `<root>/images`.
 * Only numeric patient/study folders and one JPEG basename are accepted.
 */
export function resolveFixtureImagePath(relativePath: string, fixturesRoot: string): string | null {
  if (typeof relativePath !== 'string' || relativePath.includes('..')) return null;
  if (path.isAbsolute(relativePath)) return null;
  if (!LEGACY_IMAGE_NAME.test(relativePath)) return null;

  const imagesRoot = path.resolve(fixturesRoot, 'images');
  const resolved = path.resolve(imagesRoot, relativePath);
  if (resolved !== imagesRoot && !resolved.startsWith(imagesRoot + path.sep)) return null;
  return resolved;
}
