import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  applyGain,
  applyOffset,
  decodeFrame,
  decodeWire,
  fixPixel,
  pixelCorrection,
  toneMap,
  type PixmapRecord,
} from '../src/index.ts';

const GOLDEN = fileURLToPath(new URL('../../../artifacts/golden/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('../../../fixtures/', import.meta.url));

interface GoldenVector {
  id: string;
  description: {
    kind: string;
    source?: string;
    bits?: number;
    marker?: number;
    covers?: string[];
  };
  source_sha256: string;
  shape: [number, number];
  vector_sha256: Record<string, string>;
}

interface WindowJson {
  f34: number;
  f38: number;
  threshold: number;
  cumulative_below: number;
  cumulative_above: number;
}

interface Metrics {
  exact_percent: number;
  rmse: number;
  pearson: number;
  mae: number;
}

const manifest = JSON.parse(
  readFileSync(`${GOLDEN}golden.manifest.json`, 'utf8'),
) as { schemaVersion: number; vectors: GoldenVector[] };

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function readBytes(name: string): Buffer {
  return readFileSync(`${GOLDEN}${name}`);
}

function toFrame(data: Buffer): Uint16Array {
  const frame = new Uint16Array(data.length / 2);
  for (let index = 0; index < frame.length; index += 1) {
    frame[index] = (data[2 * index]! << 8) | data[2 * index + 1]!;
  }
  return frame;
}

function serialize(actual: Uint8Array | Uint16Array): Buffer {
  if (actual instanceof Uint16Array) {
    const bytes = Buffer.allocUnsafe(actual.length * 2);
    for (let index = 0; index < actual.length; index += 1) {
      bytes.writeUInt16BE(actual[index]!, index * 2);
    }
    return bytes;
  }
  return Buffer.from(actual.buffer, actual.byteOffset, actual.byteLength);
}

function assertBytesEqual(actual: Uint8Array | Uint16Array, expected: Buffer, label: string): void {
  const bytes = serialize(actual);
  assert.equal(bytes.length, expected.length, `${label} length mismatch`);
  assert.ok(bytes.equals(expected), `${label} byte mismatch`);
}

function assertVectorHashes(vector: GoldenVector, names: string[]): void {
  for (const name of names) {
    const digest = vector.vector_sha256[name];
    assert.ok(digest, `${vector.id} missing hash for ${name}`);
    assert.equal(sha256(readBytes(`${vector.id}.${name}`)), digest, `${vector.id} ${name} hash`);
  }
}

function assertWindow(
  vector: GoldenVector,
  window: { f34: number; f38: number; threshold: number; cumulativeBelow: number; cumulativeAbove: number },
): void {
  const expected = JSON.parse(
    readFileSync(`${GOLDEN}${vector.id}.window.json`, 'utf8'),
  ) as WindowJson;
  assert.equal(window.f34, expected.f34, `${vector.id} f34`);
  assert.equal(window.f38, expected.f38, `${vector.id} f38`);
  assert.equal(window.threshold, expected.threshold, `${vector.id} threshold`);
  assert.equal(window.cumulativeBelow, expected.cumulative_below, `${vector.id} cumulative_below`);
  assert.equal(window.cumulativeAbove, expected.cumulative_above, `${vector.id} cumulative_above`);
}

function syntheticFrame(): Uint16Array {
  const frame = new Uint16Array(256);
  for (let row = 0; row < 16; row += 1) {
    for (let column = 0; column < 16; column += 1) {
      frame[row * 16 + column] = (column * 37 + row * 101 + 11) & 0x0fff;
    }
  }
  return frame;
}

function syntheticCalibration(): {
  offset: Uint16Array;
  gain: Uint16Array;
  pixmap: PixmapRecord[];
} {
  const offset = new Uint16Array(256);
  const gain = new Uint16Array(256);
  for (let row = 0; row < 16; row += 1) {
    for (let column = 0; column < 16; column += 1) {
      const index = row * 16 + column;
      offset[index] = (column * 7 + row * 13 + 5) & 0x0fff;
      gain[index] = (column * 3 + row * 11 + 1) & 0x0fff;
    }
  }
  gain[0] = 0;
  gain[255] = 0;

  const record = (
    tag: 'P' | 'R' | 'C',
    fields: [number, number, number, number, number],
  ): PixmapRecord => ({ tag, fields, side: 0, extra: 0 });
  return {
    offset,
    gain,
    pixmap: [
      record('P', [5, 0, 5, 0, 0]),
      record('R', [3, 7, 8, 8, 0]),
      record('C', [11, 0, 3, 9, 0]),
    ],
  };
}

function decodeVector(vector: GoldenVector) {
  if (vector.description.kind === 'post-correction-frame') {
    const source = vector.description.source!;
    return decodeFrame(toFrame(readFileSync(`${FIXTURES}raw/${source}`)), {
      width: vector.shape[1],
      height: vector.shape[0],
    });
  }
  if (vector.description.kind === 'wire-capture') {
    const wire = readBytes(`${vector.id}.wire.bin`);
    assert.equal(sha256(wire), vector.source_sha256, `${vector.id} source hash`);
    return decodeWire(wire, {
      width: vector.shape[1],
      height: vector.shape[0],
      bits: Number(vector.description.bits ?? 4),
      marker: Number(vector.description.marker ?? 1),
    });
  }
  if (vector.description.kind === 'synthetic') {
    const width = vector.shape[1];
    const height = vector.shape[0];
    const unpacked = syntheticFrame();
    const corrected = unpacked.slice();
    const { offset, gain, pixmap } = syntheticCalibration();
    applyOffset(corrected, offset);
    applyGain(corrected, gain, 1);
    for (const [mode, x, y, flags] of [
      [0, 8, 3, 0x00],
      [1, 8, 5, 0x02],
      [2, 8, 7, 0x80],
      [3, 8, 9, 0x00],
      [4, 3, 8, 0x00],
    ]) {
      fixPixel(corrected, x!, y!, { mode: mode!, flags: flags!, width, height });
    }
    pixelCorrection(corrected, pixmap, { mode: 2, width, height });
    return { unpacked, corrected, ...toneMap(corrected) };
  }
  throw new Error(`unsupported golden vector kind: ${vector.description.kind}`);
}

function computeMetrics(predicted: Uint8Array, reference: Buffer): Metrics {
  assert.equal(predicted.length, reference.length, 'paired reference length mismatch');
  let exact = 0;
  let sumSquared = 0;
  let sumAbsolute = 0;
  let sumP = 0;
  let sumR = 0;
  let sumPP = 0;
  let sumRR = 0;
  let sumPR = 0;
  const count = predicted.length;
  for (let index = 0; index < count; index += 1) {
    const p = predicted[index]!;
    const r = reference[index]!;
    const difference = p - r;
    if (difference === 0) exact += 1;
    sumSquared += difference * difference;
    sumAbsolute += Math.abs(difference);
    sumP += p;
    sumR += r;
    sumPP += p * p;
    sumRR += r * r;
    sumPR += p * r;
  }
  const covariance = count * sumPR - sumP * sumR;
  const varianceP = count * sumPP - sumP * sumP;
  const varianceR = count * sumRR - sumR * sumR;
  return {
    exact_percent: (exact / count) * 100,
    rmse: Math.sqrt(sumSquared / count),
    pearson: covariance / Math.sqrt(varianceP * varianceR),
    mae: sumAbsolute / count,
  };
}

test('golden manifest declares all six deterministic vectors', () => {
  assert.equal(manifest.schemaVersion, 1);
  assert.deepEqual(
    manifest.vectors.map((vector) => vector.id),
    ['sensor0', 'sensor8', 'exposure1', 'exposure2', 'exposure3', 'synthetic'],
  );
});

for (const vector of manifest.vectors) {
  test(`${vector.id} matches Python byte-for-byte`, () => {
    assertVectorHashes(vector, [
      'wire.sha256',
      'unpacked.u16.bin',
      'corrected.u16.bin',
      'window.json',
      'windowed.u8.bin',
      'tonemapped.u8.bin',
    ]);

    const decoded = decodeVector(vector);
    assertBytesEqual(decoded.unpacked, readBytes(`${vector.id}.unpacked.u16.bin`), `${vector.id} unpacked`);
    assertBytesEqual(decoded.corrected, readBytes(`${vector.id}.corrected.u16.bin`), `${vector.id} corrected`);
    assertBytesEqual(decoded.windowed, readBytes(`${vector.id}.windowed.u8.bin`), `${vector.id} windowed`);
    assertBytesEqual(decoded.tonemapped, readBytes(`${vector.id}.tonemapped.u8.bin`), `${vector.id} tonemapped`);
    assertWindow(vector, decoded.window);
  });
}

for (const [id, limits] of [
  ['sensor0', { min_pearson: 0.9832, max_rmse: 12.20, min_exact_percent: 4.01 }],
  ['sensor8', { min_pearson: 0.9808, max_rmse: 11.15, min_exact_percent: 4.19 }],
] as const) {
  test(`${id} paired-JPEG metrics reproduce Milestone 2 thresholds`, () => {
    const vector = manifest.vectors.find((entry) => entry.id === id)!;
    const reference = readBytes(`${id}.reference.u8.bin`);
    const pythonMetrics = JSON.parse(
      readFileSync(`${GOLDEN}${id}.paired_metrics.json`, 'utf8'),
    ) as Metrics;
    const expected = JSON.parse(
      readFileSync(`${GOLDEN}${id}.metrics.json`, 'utf8'),
    ) as { paired_jpeg_metrics: Metrics };
    assert.deepEqual(pythonMetrics, expected.paired_jpeg_metrics);

    const decoded = decodeFrame(toFrame(readFileSync(`${FIXTURES}raw/${vector.description.source!}`)), {
      width: vector.shape[1],
      height: vector.shape[0],
    });
    const actual = computeMetrics(decoded.tonemapped, reference);

    assert.ok(actual.pearson >= limits.min_pearson, `${id} pearson ${actual.pearson}`);
    assert.ok(actual.rmse <= limits.max_rmse, `${id} rmse ${actual.rmse}`);
    assert.ok(actual.exact_percent >= limits.min_exact_percent, `${id} exact ${actual.exact_percent}`);
    assert.ok(Math.abs(actual.pearson - pythonMetrics.pearson) < 1e-6, `${id} pearson parity`);
    assert.ok(Math.abs(actual.rmse - pythonMetrics.rmse) < 1e-6, `${id} rmse parity`);
    assert.ok(Math.abs(actual.exact_percent - pythonMetrics.exact_percent) < 1e-6, `${id} exact parity`);
    assert.ok(Math.abs(actual.mae - pythonMetrics.mae) < 1e-6, `${id} mae parity`);
  });
}
