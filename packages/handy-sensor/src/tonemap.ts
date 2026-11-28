import {
  CLAMP_MAX,
  DEFAULT_GAMMA,
  GAMMA_MAX,
  GAMMA_MIN,
  HIGH_QUANTILE_CONST,
  HIST_BINS,
  LOW_QUANTILE_CONST,
} from './constants.ts';
import type { Frame16 } from './wire-unpacker.ts';

export type Luma8 = Uint8Array;
export type Histogram = Uint32Array;

export interface Window {
  f34: number;
  f38: number;
  threshold: number;
  cumulativeBelow: number;
  cumulativeAbove: number;
}

export interface WindowOptions {
  low?: number;
  high?: number;
  bins?: number;
}

export interface ToneMapOptions {
  gamma?: number;
  window?: Window;
}

export interface ToneMapResult {
  windowed: Luma8;
  tonemapped: Luma8;
  window: Window;
}

function signedView(words: Uint16Array): Int16Array {
  return new Int16Array(words.buffer, words.byteOffset, words.length);
}

export function clampTo12Bit(img: Frame16): Uint16Array {
  const signed = signedView(img);
  const clamped = new Uint16Array(img.length);
  for (let index = 0; index < img.length; index += 1) {
    const value = signed[index]!;
    clamped[index] = value < 0 ? 0 : value > CLAMP_MAX ? CLAMP_MAX : value;
  }
  return clamped;
}

export function computeWindow(img: Frame16, options: WindowOptions = {}): Window {
  const low = options.low ?? LOW_QUANTILE_CONST;
  const high = options.high ?? HIGH_QUANTILE_CONST;
  const bins = options.bins ?? HIST_BINS;
  const clamped = clampTo12Bit(img);
  const histogram = new Uint32Array(bins);
  for (let index = 0; index < clamped.length; index += 1) {
    histogram[clamped[index]!] += 1;
  }

  const count = clamped.length;
  const threshold = low * count;
  const cumulative = new Uint32Array(bins);
  let running = 0;
  for (let index = 0; index < bins; index += 1) {
    running += histogram[index]!;
    cumulative[index] = running;
  }
  let lowIndex = -1;
  for (let index = 0; index < bins; index += 1) {
    if (cumulative[index]! > threshold) {
      lowIndex = index;
      break;
    }
  }
  if (lowIndex < 0) {
    throw new Error('no histogram bin exceeds the low quantile threshold');
  }

  const fromTop = new Uint32Array(bins);
  let runningTop = 0;
  for (let index = 0; index < bins; index += 1) {
    runningTop += histogram[bins - 1 - index]!;
    fromTop[index] = runningTop;
  }
  const topThreshold = count - high * count;
  let topIndex = -1;
  for (let index = 0; index < bins; index += 1) {
    if (fromTop[index]! >= topThreshold) {
      topIndex = index;
      break;
    }
  }
  if (topIndex < 0) {
    throw new Error('no histogram bin meets the high quantile threshold');
  }
  const highBin = bins - 1 - topIndex;

  return {
    f34: lowIndex + 1,
    f38: highBin - 1,
    threshold,
    cumulativeBelow: cumulative[lowIndex]!,
    cumulativeAbove: fromTop[topIndex]!,
  };
}

export function applyWindow(img: Frame16, window: Window): Luma8 {
  const clamped = clampTo12Bit(img);
  const scale = 255 / (window.f34 - window.f38);
  const out = new Uint8Array(img.length);
  for (let index = 0; index < clamped.length; index += 1) {
    const value = (clamped[index]! - window.f38) * scale;
    out[index] = value <= 0 ? 0 : value >= 255 ? 255 : Math.trunc(value);
  }
  return out;
}

export function buildGammaLut(gamma: number = DEFAULT_GAMMA): Luma8 {
  if (!(gamma > GAMMA_MIN && gamma < GAMMA_MAX)) {
    throw new Error(`gamma must be in (${GAMMA_MIN}, ${GAMMA_MAX})`);
  }
  const lut = new Uint8Array(256);
  const exponent = 1 / gamma;
  for (let index = 0; index < 256; index += 1) {
    const value = 255 * Math.pow(index / 255, exponent);
    lut[index] = Math.min(255, Math.trunc(value + 0.5));
  }
  return lut;
}

export function applyGamma(luma: Luma8, lut: Luma8): Luma8 {
  if (lut.length !== 256) {
    throw new Error('gamma LUT must contain exactly 256 entries');
  }
  const out = new Uint8Array(luma.length);
  for (let index = 0; index < luma.length; index += 1) {
    out[index] = lut[luma[index]!]!;
  }
  return out;
}

export function toneMap(img: Frame16, options: ToneMapOptions = {}): ToneMapResult {
  const window = options.window ?? computeWindow(img);
  const windowed = applyWindow(img, window);
  return {
    windowed,
    tonemapped: applyGamma(windowed, buildGammaLut(options.gamma ?? DEFAULT_GAMMA)),
    window,
  };
}
