import test from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_PIXELS } from '../../../../packages/handy-sensor/src/index.ts';
import { decodeBigEndianU16, loadClinicalCalibration } from './sensorCalibration.ts';

const DESCRIPTOR = {
  format_version: 1,
  header: 'ShadoCam Pixel Map File',
  separator: '$begin',
  record_stride: 14,
  record_encoding: 'text-decimal',
  coordinate_base: 1,
};

function bigEndianBuffer(first: readonly number[]): ArrayBuffer {
  const buffer = new ArrayBuffer(IMAGE_PIXELS * 2);
  const view = new DataView(buffer);
  first.forEach((value, index) => view.setUint16(index * 2, value, false));
  return buffer;
}

function fixtureFetch(files: Record<string, ArrayBuffer>): (url: string) => Promise<Response> {
  return async (url) => {
    const name = new URL(url, 'http://localhost').searchParams.get('file') ?? '';
    const bytes = files[name];
    if (!bytes) return new Response('missing', { status: 404 });
    return new Response(new Uint8Array(bytes));
  };
}

function calibrationFiles(): Record<string, ArrayBuffer> {
  const encode = (text: string): ArrayBuffer => {
    const bytes = new TextEncoder().encode(text);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  };
  const pixmap = `${DESCRIPTOR.header}${DESCRIPTOR.separator}P1,2,3,4,5\r\n`;
  return {
    'offset.u16': bigEndianBuffer([0x0102, 0x0304]),
    'gain.u16': bigEndianBuffer([0x0506, 0x0708]),
    'pixmap.bin': encode(pixmap),
    'pixmap_format.json': encode(JSON.stringify(DESCRIPTOR)),
  };
}

test('decodeBigEndianU16 converts wire-order words to native uint16 values', () => {
  const bytes = new Uint8Array([0x01, 0x02, 0x03, 0x04]);
  assert.deepEqual(
    Array.from(decodeBigEndianU16(bytes.buffer)),
    [258, 772],
  );
});

test('loadClinicalCalibration parses offset, gain and pixmap defaults', async () => {
  const calibration = await loadClinicalCalibration(fixtureFetch(calibrationFiles()));

  assert.equal(calibration.offset?.length, IMAGE_PIXELS);
  assert.equal(calibration.gain?.length, IMAGE_PIXELS);
  assert.equal(calibration.offset?.[0], 0x0102);
  assert.equal(calibration.offset?.[1], 0x0304);
  assert.equal(calibration.gain?.[0], 0x0506);
  assert.equal(calibration.gain?.[1], 0x0708);
  assert.equal(calibration.pixmap?.length, 1);
  assert.deepEqual(calibration.pixmap?.[0]?.fields, [1, 2, 3, 4, 5]);
  assert.equal(calibration.mode, 2);
  assert.equal(calibration.gamma, 0.8);
});

test('loadClinicalCalibration names the missing fixture file', async () => {
  const files = calibrationFiles();
  delete files['pixmap.bin'];

  await assert.rejects(
    loadClinicalCalibration(fixtureFetch(files)),
    /pixmap\.bin/,
  );
});
