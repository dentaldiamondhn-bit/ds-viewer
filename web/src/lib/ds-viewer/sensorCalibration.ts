/**
 * Browser-side calibration loader. Production serves the fixtures as static
 * /calibration/* assets; local dev can fall back to the fixture route.
 */
import {
  DEFAULT_GAMMA,
  IMAGE_PIXELS,
  parsePixmap,
  type DecodeOptions,
  type PixmapConfig,
} from '../../../../packages/handy-sensor/src/index.ts';

type CalibrationFetch = (url: string) => Promise<Response>;

/** The shipped descriptor mixes camelCase fields with snake_case metadata. */
type CalibrationDescriptor = PixmapConfig & {
  format_version?: number;
  record_stride?: number;
};

let cachedCalibration: Promise<DecodeOptions> | undefined;

export function decodeBigEndianU16(buffer: ArrayBufferLike): Uint16Array {
  const bytes = new Uint8Array(buffer);
  const words = new Uint16Array(bytes.length / 2);
  const view = new DataView(buffer);
  for (let index = 0; index < words.length; index += 1) {
    words[index] = view.getUint16(index * 2, false);
  }
  return words;
}

async function tryFetch(url: string, fetchImpl: CalibrationFetch): Promise<ArrayBuffer | undefined> {
  try {
    const response = await fetchImpl(url);
    return response.ok ? await response.arrayBuffer() : undefined;
  } catch {
    return undefined;
  }
}

async function fetchCalibrationFile(
  name: string,
  fetchImpl: CalibrationFetch,
  isProduction: boolean,
): Promise<ArrayBuffer | undefined> {
  const staticBytes = await tryFetch(`/calibration/${name}`, fetchImpl);
  if (staticBytes) return staticBytes;

  if (!isProduction) {
    const fallback = await tryFetch(
      `/api/local-fixtures/calibration?file=${encodeURIComponent(name)}`,
      fetchImpl,
    );
    if (fallback) return fallback;
  }

  console.warn(`calibration file ${name} is unavailable; continuing without calibration`);
  return undefined;
}

async function load(fetchImpl: CalibrationFetch, isProduction: boolean): Promise<DecodeOptions> {
  const [descriptorBytes, offsetBytes, gainBytes, pixmapBytes] = await Promise.all([
    fetchCalibrationFile('pixmap_format.json', fetchImpl, isProduction),
    fetchCalibrationFile('offset.u16', fetchImpl, isProduction),
    fetchCalibrationFile('gain.u16', fetchImpl, isProduction),
    fetchCalibrationFile('pixmap.bin', fetchImpl, isProduction),
  ]);

  if (!descriptorBytes || !offsetBytes || !gainBytes || !pixmapBytes) return {};

  try {
    const descriptor = JSON.parse(
      new TextDecoder().decode(descriptorBytes),
    ) as CalibrationDescriptor;
    if (
      descriptor.format_version !== 1 ||
      typeof descriptor.separator !== 'string' ||
      !Number.isFinite(descriptor.record_stride)
    ) {
      throw new Error('invalid pixmap descriptor');
    }
    const expectedWords = IMAGE_PIXELS * 2;
    if (offsetBytes.byteLength !== expectedWords || gainBytes.byteLength !== expectedWords) {
      throw new Error('unexpected offset/gain size');
    }
    const pixmap = parsePixmap(new Uint8Array(pixmapBytes), descriptor);
    if (!pixmap?.length) throw new Error('empty pixmap');
    return {
      offset: decodeBigEndianU16(offsetBytes),
      gain: decodeBigEndianU16(gainBytes),
      pixmap,
      mode: 2,
      gamma: DEFAULT_GAMMA,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`calibration assets are invalid; continuing without calibration: ${reason}`);
    return {};
  }
}

/** Injecting a fetch skips module caching so tests stay independent. */
export function loadClinicalCalibration(
  fetchImpl: CalibrationFetch = fetch,
  isProduction: boolean = process.env.NODE_ENV === 'production',
): Promise<DecodeOptions> {
  if (fetchImpl !== fetch) return load(fetchImpl, isProduction);
  cachedCalibration ??= load(fetchImpl, isProduction).catch((error: unknown) => {
    cachedCalibration = undefined;
    throw error;
  });
  return cachedCalibration;
}
