/**
 * Browser-side calibration loader. Fixture bytes stay read-only on disk and
 * are exposed only through the dev-only local-fixtures route.
 */
import {
  DEFAULT_GAMMA,
  parsePixmap,
  type DecodeOptions,
  type PixmapConfig,
} from '../../../../packages/handy-sensor/src/index.ts';

type CalibrationFetch = (url: string) => Promise<Response>;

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

async function fetchCalibrationFile(name: string, fetchImpl: CalibrationFetch): Promise<ArrayBuffer> {
  const response = await fetchImpl(`/api/local-fixtures/calibration?file=${encodeURIComponent(name)}`);
  if (!response.ok) {
    throw new Error(`calibration file ${name} failed with status ${response.status}`);
  }
  return response.arrayBuffer();
}

async function load(fetchImpl: CalibrationFetch): Promise<DecodeOptions> {
  const [descriptorBytes, offsetBytes, gainBytes, pixmapBytes] = await Promise.all([
    fetchCalibrationFile('pixmap_format.json', fetchImpl),
    fetchCalibrationFile('offset.u16', fetchImpl),
    fetchCalibrationFile('gain.u16', fetchImpl),
    fetchCalibrationFile('pixmap.bin', fetchImpl),
  ]);

  const descriptor = JSON.parse(new TextDecoder().decode(descriptorBytes)) as PixmapConfig;
  return {
    offset: decodeBigEndianU16(offsetBytes),
    gain: decodeBigEndianU16(gainBytes),
    pixmap: parsePixmap(new Uint8Array(pixmapBytes), descriptor),
    mode: 2,
    gamma: DEFAULT_GAMMA,
  };
}

/** Injecting a fetch skips module caching so tests stay independent. */
export function loadClinicalCalibration(fetchImpl: CalibrationFetch = fetch): Promise<DecodeOptions> {
  if (fetchImpl !== fetch) return load(fetchImpl);
  cachedCalibration ??= load(fetchImpl).catch((error: unknown) => {
    cachedCalibration = undefined;
    throw error;
  });
  return cachedCalibration;
}
