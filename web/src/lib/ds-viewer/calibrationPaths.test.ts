import test from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'node:path';
import { resolveCalibrationPath } from './calibrationPaths.ts';

const ROOT = path.resolve('C:\\fixtures');

test('calibration resolver accepts only the four known files', () => {
  for (const name of ['offset.u16', 'gain.u16', 'pixmap.bin', 'pixmap_format.json']) {
    assert.equal(
      resolveCalibrationPath(name, ROOT),
      path.join(ROOT, 'calibration', name),
    );
  }
});

test('calibration resolver rejects traversal, absolute paths and unknown files', () => {
  for (const name of ['../secret', 'C:\\secret\\offset.u16', '/etc/passwd', 'secret.bin', '']) {
    assert.equal(resolveCalibrationPath(name, ROOT), null, name);
  }
});
