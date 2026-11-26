import test from 'node:test';
import assert from 'node:assert/strict';
import { ODONTOGRAM_QUADRANTS } from './odontogramQuadrants.ts';

test('quadrants are labelled and ordered as a 2x2 anatomical arch', () => {
  assert.deepEqual(
    ODONTOGRAM_QUADRANTS.map(quadrant => quadrant.label),
    ['Upper right', 'Upper left', 'Lower right', 'Lower left'],
  );
  assert.deepEqual(
    ODONTOGRAM_QUADRANTS.map(quadrant => quadrant.id),
    ['ur', 'ul', 'lr', 'll'],
  );
});

test('quadrant teeth follow the verified screen order with all 32 teeth once', () => {
  assert.deepEqual([...ODONTOGRAM_QUADRANTS[0]!.teeth], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual([...ODONTOGRAM_QUADRANTS[1]!.teeth], [9, 10, 11, 12, 13, 14, 15, 16]);
  assert.deepEqual([...ODONTOGRAM_QUADRANTS[2]!.teeth], [32, 31, 30, 29, 28, 27, 26, 25]);
  assert.deepEqual([...ODONTOGRAM_QUADRANTS[3]!.teeth], [24, 23, 22, 21, 20, 19, 18, 17]);

  const all = ODONTOGRAM_QUADRANTS.flatMap(quadrant => [...quadrant.teeth]);
  assert.equal(all.length, 32);
  assert.equal(new Set(all).size, 32);
});
