import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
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

function staticFetch(
  files: Record<string, ArrayBuffer>,
  options: { apiFiles?: Record<string, ArrayBuffer>; requested?: string[] } = {},
): (url: string) => Promise<Response> {
  return async (url) => {
    options.requested?.push(url);
    const staticName = url.startsWith('/calibration/') ? url.slice('/calibration/'.length) : '';
    const staticBytes = files[staticName];
    if (staticBytes) return new Response(new Uint8Array(staticBytes));
    const apiName = new URL(url, 'http://localhost').searchParams.get('file') ?? '';
    const apiBytes = options.apiFiles?.[apiName];
    if (apiBytes) return new Response(new Uint8Array(apiBytes));
    return new Response('missing', { status: 404 });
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

test('loadClinicalCalibration names the missing fixture file in its warning', async () => {
  const files = calibrationFiles();
  delete files['pixmap.bin'];
  const previousWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((arg) => String(arg)).join(' '));
  };
  try {
    const calibration = await loadClinicalCalibration(fixtureFetch(files));

    assert.deepEqual(calibration, {});
    assert.ok(warnings.some((warning) => warning.includes('pixmap.bin')));
  } finally {
    console.warn = previousWarn;
  }
});

test('loadClinicalCalibration reads public static assets in production', async () => {
  const requested: string[] = [];
  const calibration = await loadClinicalCalibration(
    staticFetch(calibrationFiles(), { requested }),
    true,
  );

  assert.equal(requested.length, 4);
  assert.ok(requested.every((url) => url.startsWith('/calibration/')));
  assert.equal(calibration.offset?.[0], 0x0102);
  assert.equal(calibration.gain?.[0], 0x0506);
  assert.equal(calibration.pixmap?.length, 1);
  assert.equal(calibration.mode, 2);
});

test('loadClinicalCalibration degrades when a static path returns an HTML sign-in page', async () => {
  const previousWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((arg) => String(arg)).join(' '));
  };
  try {
    const html = new TextEncoder().encode('<html>Sign in</html>');
    const outcome = await loadClinicalCalibration(
      async () => new Response(new Uint8Array(html)),
      true,
    ).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );

    if ('error' in outcome) assert.fail(`calibration loader threw: ${String(outcome.error)}`);
    assert.deepEqual(outcome.value, {});
    assert.ok(warnings.length > 0);
  } finally {
    console.warn = previousWarn;
  }
});

test('loadClinicalCalibration falls back to the local API after a static miss', async () => {
  const requested: string[] = [];
  const calibration = await loadClinicalCalibration(
    staticFetch({}, { apiFiles: calibrationFiles(), requested }),
    false,
  );

  assert.equal(requested.filter((url) => url.startsWith('/calibration/')).length, 4);
  assert.equal(requested.filter((url) => url.startsWith('/api/local-fixtures/calibration?')).length, 4);
  assert.equal(calibration.offset?.[0], 0x0102);
  assert.equal(calibration.pixmap?.length, 1);
});

test('loadClinicalCalibration warns and degrades when a production asset is missing', async () => {
  const previousWarn = console.warn;
  const warnings: string[] = [];
  const requested: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((arg) => String(arg)).join(' '));
  };
  try {
    const files = calibrationFiles();
    delete files['pixmap.bin'];
    const calibration = await loadClinicalCalibration(staticFetch(files, { requested }), true);

    assert.deepEqual(calibration, {});
    assert.ok(warnings.some((warning) => warning.includes('pixmap.bin')));
    assert.ok(requested.every((url) => url.startsWith('/calibration/')));
  } finally {
    console.warn = previousWarn;
  }
});

test('public calibration assets match the fixture calibration bytes', async () => {
  const names = ['offset.u16', 'gain.u16', 'pixmap.bin', 'pixmap_format.json'];
  for (const name of names) {
    const fixture = await readFile(new URL(`../../../../fixtures/calibration/${name}`, import.meta.url));
    const published = await readFile(new URL(`../../../public/calibration/${name}`, import.meta.url));
    assert.deepEqual(published, fixture, `${name} public copy drifted from the fixture`);
  }
});

test('calibration assets are pinned so Git preserves their bytes on Windows', () => {
  const attributesUrl = new URL('../../../../.gitattributes', import.meta.url);
  assert.ok(existsSync(attributesUrl), '.gitattributes must protect calibration asset bytes');
  const attributes = readFileSync(attributesUrl, 'utf8');
  assert.match(attributes, /web\/public\/calibration\/\*\s+-text/);
  assert.match(attributes, /fixtures\/calibration\/\*\.json\s+text\s+eol=lf/);
});
