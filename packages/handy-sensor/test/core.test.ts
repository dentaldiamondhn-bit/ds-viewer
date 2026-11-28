import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  WIRE_BYTES,
  WIRE_WORDS_PER_ROW,
} from '../src/constants.ts';
import {
  scanMarker,
  unpackFrame,
  unpackWord,
} from '../src/wire-unpacker.ts';
import {
  applyGain,
  applyOffset,
  fixPixel,
  parsePixmap,
  pixelCorrection,
  type PixmapRecord,
} from '../src/scilib-calibrator.ts';
import {
  buildGammaLut,
  clampTo12Bit,
  computeWindow,
} from '../src/tonemap.ts';
import { decodeFrame } from '../src/pipeline.ts';

const FIXTURES = fileURLToPath(new URL('../../../fixtures/', import.meta.url));

function writeU16BE(target: Uint8Array, wordOffset: number, value: number): void {
  const offset = wordOffset * 2;
  target[offset] = (value >>> 8) & 0xff;
  target[offset + 1] = value & 0xff;
}

test('unpackWord preserves the recovered 32-bit odd-byte arithmetic', () => {
  const rawWords = [0x40e8, 0x03a1, 0x0e84, 0x3a13, 0xe84f, 0xa13e, 0x84fb, 0x13ec];
  const expected = [0x0531, 0x4da3, 0x0b7d, 0x262a, 0x04a5, 0x0926, 0x4ca8, 0x0ad0];
  for (let index = 0; index < rawWords.length; index += 1) {
    assert.equal(unpackWord(rawWords[index]!), expected[index]);
  }
});

test('scanMarker finds the observed even-byte marker slot', () => {
  const wire = new Uint8Array(16);
  wire[0] = 0x00;
  wire[2] = 0x00;
  wire[4] = 0xaa;
  assert.equal(scanMarker(wire), 2);
});

test('unpackFrame maps output row zero to marker plus three wire rows and nine words', () => {
  const wire = new Uint8Array(WIRE_BYTES);
  writeU16BE(wire, 1, 0xaaaa);
  const rawWords = [0x40e8, 0x03a1, 0x0e84, 0x3a13, 0xe84f, 0xa13e, 0x84fb, 0x13ec];
  const expected = [0x0531, 0x4da3, 0x0b7d, 0x262a, 0x04a5, 0x0926, 0x4ca8, 0x0ad0];
  const firstWord = 1 + 3 * WIRE_WORDS_PER_ROW + 9;
  rawWords.forEach((word, column) => writeU16BE(wire, firstWord + column, word));

  const frame = unpackFrame(wire, { marker: 1, width: 1200, height: 1600 });
  assert.equal(frame.length, 1200 * 1600);
  assert.deepEqual(Array.from(frame.subarray(0, 8)), expected);
});

test('unpackFrame rejects a buffer shorter than the wire contract', () => {
  assert.throws(() => unpackFrame(new Uint8Array(WIRE_BYTES - 2)), /wire payload too short/);
});

test('applyOffset wraps without clamping', () => {
  const img = Uint16Array.of(0x0005);
  applyOffset(img, Uint16Array.of(0x0008));
  assert.equal(img[0], 0xfffd);
});

test('applyGain zeroes null gain and truncates toward zero', () => {
  const zeroGain = Uint16Array.of(7, 9);
  applyGain(zeroGain, Uint16Array.of(0, 3));
  assert.deepEqual(Array.from(zeroGain), [0, 4]);

  const signed = Uint16Array.of(5, 5, 5, 5);
  applyGain(signed, Uint16Array.of(2, 2, 2, 2));
  assert.deepEqual(Array.from(signed), [5, 5, 5, 5]);
});

test('parsePixmap preserves P/R/C records and the +0xC extra byte', () => {
  const descriptor = JSON.parse(
    readFileSync(`${FIXTURES}calibration/pixmap_format.json`, 'utf8'),
  ) as Record<string, unknown>;
  const config = {
    header: String(descriptor.header),
    separator: String(descriptor.separator),
    recordStride: Number(descriptor.record_stride),
    recordEncoding: String(descriptor.record_encoding),
    coordinateBase: Number(descriptor.coordinate_base),
  };
  const data = new Uint8Array(readFileSync(`${FIXTURES}calibration/pixmap.bin`));
  const records = parsePixmap(data, config);

  assert.equal(records.length, 2760);
  assert.ok(records.every((record) => ['P', 'R', 'C'].includes(record.tag)));
  assert.ok(records.every((record) => record.extra === 0));
  assert.deepEqual(records[0]!.fields, [178, 1, 0, 0, 0]);
});

test('parsePixmap preserves the binary record +0xC extra byte', () => {
  const config = {
    header: 'HDR',
    separator: '<BEGIN>',
    recordStride: 14,
    recordEncoding: 'binary',
    coordinateBase: 1,
  };
  const prefix = Array.from('HDR<BEGIN>', (character) => character.charCodeAt(0));
  const record = new Uint8Array(14);
  record[0] = 0x50;
  record[2] = 4;
  record[6] = 7;
  record[12] = 0x7e;
  const data = Uint8Array.from([...prefix, ...record]);

  const records = parsePixmap(data, config);
  assert.equal(records.length, 1);
  assert.equal(records[0]!.tag, 'P');
  assert.equal(records[0]!.extra, 0x7e);
  assert.equal(records[0]!.fields[0], 4);
  assert.equal(records[0]!.fields[2], 7);
});

test('fixPixel reproduces all five recovered kernels', () => {
  const base = Uint16Array.from([
    5, 200, 12, 73, 28,
    66, 9, 54, 2, 87,
    33, 95, 7, 61, 20,
    78, 16, 49, 3, 92,
    24, 70, 35, 88, 11,
  ]);
  const expected = [36, 78, 51, 71, 9];
  for (let mode = 0; mode < expected.length; mode += 1) {
    const img = base.slice();
    fixPixel(img, 2, 2, { mode, flags: 0, width: 5, height: 5 });
    assert.equal(img[2 * 5 + 2], expected[mode], `mode ${mode}`);
  }
});

test('pixelCorrection replaces a P record using the requested mode', () => {
  const base = Uint16Array.from([
    5, 200, 12, 73, 28,
    66, 9, 54, 2, 87,
    33, 95, 7, 61, 20,
    78, 16, 49, 3, 92,
    24, 70, 35, 88, 11,
  ]);
  const records: PixmapRecord[] = [
    { tag: 'P', fields: [3, 0, 3, 0, 0], side: 0, extra: 0 },
  ];
  pixelCorrection(base, records, { mode: 2, width: 5, height: 5 });
  assert.equal(base[2 * 5 + 2], 51);
});

test('clampTo12Bit interprets words as signed before clamping', () => {
  assert.deepEqual(
    Array.from(clampTo12Bit(Uint16Array.of(0xffff, 0x0fff, 0x1000))),
    [0, 4095, 4095],
  );
});

test('computeWindow uses post-increment F34 and pre-decrement F38', () => {
  const window = computeWindow(Uint16Array.of(10, 20, 30, 40, 50, 60));
  assert.equal(window.f34, 11);
  assert.equal(window.f38, 59);
  assert.equal(window.cumulativeBelow, 1);
  assert.equal(window.cumulativeAbove, 1);
});

test('buildGammaLut 0.8 matches the direct recovered float formula', () => {
  const lut = buildGammaLut(0.8);
  assert.equal(lut.length, 256);
  for (let index = 0; index < 256; index += 1) {
    const direct = Math.min(
      255,
      Math.trunc(255 * Math.pow(index / 255, 1.25) + 0.5),
    );
    assert.equal(lut[index], direct, `LUT entry ${index}`);
  }
});

test('decodeFrame applies calibration before tone mapping', () => {
  const frame = Uint16Array.of(10, 20, 30, 40, 50, 60);
  const result = decodeFrame(frame, {
    width: 2,
    height: 3,
    gamma: 1,
    offset: Uint16Array.of(5, 5, 5, 5, 5, 5),
    gain: Uint16Array.of(2, 2, 2, 2, 2, 2),
  });
  assert.deepEqual(Array.from(result.corrected), [5, 15, 25, 35, 45, 55]);
  assert.equal(result.window.f34, 6);
  assert.equal(result.window.f38, 54);
  assert.deepEqual(Array.from(result.windowed), [255, 207, 154, 100, 47, 0]);
});
