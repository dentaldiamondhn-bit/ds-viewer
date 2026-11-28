import { DEFAULT_GAMMA, HEIGHT, WIDTH } from './constants.ts';
import { calibrate, type PixmapRecord } from './scilib-calibrator.ts';
import { toneMap, type ToneMapOptions, type Window } from './tonemap.ts';
import {
  unpackFrame,
  type Frame16,
  type UnpackOptions,
  type WireBuffer,
} from './wire-unpacker.ts';

export type { Frame16, FrameStats, UnpackOptions, WireBuffer } from './wire-unpacker.ts';
export type { CalibrationOptions, PixmapConfig, PixmapRecord } from './scilib-calibrator.ts';
export type { Luma8, Window, WindowOptions } from './tonemap.ts';

export interface DecodeOptions extends UnpackOptions, ToneMapOptions {
  width?: number;
  height?: number;
  gamma?: number;
  offset?: Uint16Array;
  gain?: Uint16Array;
  gainSeed?: number;
  pixmap?: PixmapRecord[];
  mode?: number;
  pixmapMode?: number;
}

export interface DecodedFrame {
  unpacked: Frame16;
  corrected: Frame16;
  windowed: Uint8Array;
  tonemapped: Uint8Array;
  window: Window;
}

function resolveGeometry(options: DecodeOptions): { width: number; height: number } {
  return { width: options.width ?? WIDTH, height: options.height ?? HEIGHT };
}

function finishDecode(
  unpacked: Frame16,
  corrected: Frame16,
  options: DecodeOptions,
): DecodedFrame {
  const mapped = toneMap(corrected, {
    gamma: options.gamma ?? DEFAULT_GAMMA,
    window: options.window,
  });
  return {
    unpacked,
    corrected,
    windowed: mapped.windowed,
    tonemapped: mapped.tonemapped,
    window: mapped.window,
  };
}

function applyCalibration(frame: Frame16, options: DecodeOptions): Frame16 {
  const corrected = frame.slice();
  const { width, height } = resolveGeometry(options);
  calibrate(corrected, {
    width,
    height,
    offset: options.offset,
    gain: options.gain,
    gainSeed: options.gainSeed,
    pixmap: options.pixmap,
    mode: options.mode,
    pixmapMode: options.pixmapMode,
  });
  return corrected;
}

export function decodeWire(wire: WireBuffer, options: DecodeOptions = {}): DecodedFrame {
  const unpacked = unpackFrame(wire, options);
  return finishDecode(unpacked, applyCalibration(unpacked, options), options);
}

export function decodeFrame(frame: Frame16, options: DecodeOptions = {}): DecodedFrame {
  const { width, height } = resolveGeometry(options);
  if (frame.length !== width * height) {
    throw new Error(`frame must contain ${width * height} values; got ${frame.length}`);
  }
  return finishDecode(frame.slice(), applyCalibration(frame, options), options);
}

export function toRgba(luma: Uint8Array): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(luma.length * 4);
  for (let index = 0; index < luma.length; index += 1) {
    const value = luma[index]!;
    const offset = index * 4;
    rgba[offset] = value;
    rgba[offset + 1] = value;
    rgba[offset + 2] = value;
    rgba[offset + 3] = 255;
  }
  return rgba;
}
