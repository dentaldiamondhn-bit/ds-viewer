import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANATOMICAL_VIEWBOX,
  anatomicalArch,
  anatomicalTooth,
  crownBounds,
  ODONTOGRAM_PALETTE,
  ROOT_FILL_OPACITY,
} from './odontogramAnatomy.ts';
import { quadrantMatrix } from './quadrantMatrix.ts';

test('anatomical tooth geometry differentiates crowns and root bifurcations', () => {
  const incisor = anatomicalTooth('incisor', 'upper');
  const canine = anatomicalTooth('canine', 'upper');
  const premolar = anatomicalTooth('premolar', 'upper');
  const upperMolar = anatomicalTooth('molar', 'upper');
  const lowerMolar = anatomicalTooth('molar', 'lower');

  const crowns = [incisor, canine, premolar, upperMolar].map(tooth => tooth.crownPath);
  assert.equal(new Set(crowns).size, 4);
  assert.ok(incisor.crownWidth < premolar.crownWidth);
  assert.ok(premolar.crownWidth < upperMolar.crownWidth);
  assert.ok(canine.rootHeight > incisor.rootHeight);
  assert.equal(canine.rootPaths.length, 1);
  assert.ok(premolar.rootPaths.length >= 2);
  assert.ok(upperMolar.rootPaths.length >= 3);
  assert.ok(lowerMolar.rootPaths.length >= 2);
  assert.ok(upperMolar.rootPaths.length > lowerMolar.rootPaths.length);
  assert.ok(incisor.crownPath.includes('L-7 22'), 'incisors keep a flat incisal edge');
  assert.ok(canine.crownPath.includes('0 -7'), 'canines keep a pointed cusp');
});

test('tooth anatomy uses warm ivory enamel and gently curved translucent roots', () => {
  assert.deepEqual(ODONTOGRAM_PALETTE, {
    enamel: '#f5efe0',
    enamelShade: '#e8dec3',
    outline: '#cbbd99',
    root: '#e6d8b5',
    rootShade: '#d4c39a',
    selectedEnamel: '#bae6fd',
    selectedRoot: '#e0f2fe',
    selectedOutline: '#38bdf8',
    hoverEnamel: '#fef3c7',
    hoverRoot: '#fde68a',
    hoverOutline: '#f59e0b',
  });
  assert.equal(ROOT_FILL_OPACITY, 0.85);

  for (const arch of ['upper', 'lower'] as const) {
    for (const shape of ['incisor', 'canine', 'premolar', 'molar'] as const) {
      const tooth = anatomicalTooth(shape, arch);
      assert.match(tooth.crownPath, /C/, `${arch} ${shape} crown should use smooth curves`);
      for (const root of tooth.rootPaths) {
        assert.match(root, /C/, `${arch} ${shape} root should curve gently`);
        assert.doesNotMatch(root, /L/, `${arch} ${shape} root should not use sharp segments`);
      }
    }
  }
});

test('permanent arch fills the 640x150 viewBox with synced upper and lower teeth', () => {
  const matrix = quadrantMatrix('ch', 'permanent');
  const upper = anatomicalArch(matrix.upper, 'upper');
  const lower = anatomicalArch(matrix.lower, 'lower');

  assert.deepEqual(ANATOMICAL_VIEWBOX, { width: 640, height: 150 });
  assert.equal(upper.length, 16);
  assert.equal(lower.length, 16);
  assert.deepEqual(upper.map(placement => placement.key), matrix.upper.map(cell => cell.key));
  assert.deepEqual(lower.map(placement => placement.key), matrix.lower.map(cell => cell.key));

  const centers = upper.map(placement => placement.x);
  assert.ok(Math.min(...centers) >= 20);
  assert.ok(Math.max(...centers) <= 620);
  assert.ok(Math.abs((centers[7]! + centers[8]!) / 2 - 320) < 1);
  assert.ok(upper.every(placement => placement.transform.includes('scale(1,-1)')));
  assert.ok(lower.every(placement => placement.transform.startsWith('translate(')));
  assert.ok(lower.every(placement => !placement.transform.includes('scale(1,-1)')));
  assert.ok([...upper, ...lower].every(placement => placement.y >= 0 && placement.y <= 150));
});

test('arch curvature brings incisors toward the occlusal line', () => {
  const matrix = quadrantMatrix('ch', 'permanent');
  const upper = anatomicalArch(matrix.upper, 'upper');
  const lower = anatomicalArch(matrix.lower, 'lower');

  assert.ok(upper[7]!.y > upper[0]!.y);
  assert.ok(upper[8]!.y > upper[15]!.y);
  assert.ok(lower[7]!.y < lower[0]!.y);
  assert.ok(lower[8]!.y < lower[15]!.y);
});

test('upper and lower crowns face each other without overlapping', () => {
  const matrix = quadrantMatrix('ch', 'permanent');
  const upper = anatomicalArch(matrix.upper, 'upper');
  const lower = anatomicalArch(matrix.lower, 'lower');

  const upperBounds = upper.map(crownBounds);
  const lowerBounds = lower.map(crownBounds);
  const upperBottom = Math.max(...upperBounds.map(bounds => bounds.bottom));
  const lowerTop = Math.min(...lowerBounds.map(bounds => bounds.top));

  assert.ok(upperBottom < lowerTop, `upper bottom ${upperBottom} must precede lower top ${lowerTop}`);
  assert.ok(lowerTop - upperBottom <= 12, 'occlusal gap should remain visually tight');
  assert.ok([...upperBounds, ...lowerBounds].every(bounds => bounds.top >= 0 && bounds.bottom <= 150));
});

test('deciduous arch lays out ten primary teeth per arch with matching keys', () => {
  const matrix = quadrantMatrix('universal', 'deciduous');
  const upper = anatomicalArch(matrix.upper, 'upper');
  const lower = anatomicalArch(matrix.lower, 'lower');

  assert.equal(upper.length, 10);
  assert.equal(lower.length, 10);
  assert.deepEqual(upper.map(placement => placement.key), matrix.upper.map(cell => cell.key));
  assert.deepEqual(lower.map(placement => placement.key), matrix.lower.map(cell => cell.key));
  assert.ok(upper.every(placement => placement.shape === 'incisor' || placement.shape === 'canine' || placement.shape === 'molar'));
  assert.ok(upper[0]!.shape === 'molar' && upper[4]!.shape === 'incisor');
});
