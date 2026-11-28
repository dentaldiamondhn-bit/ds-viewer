import {
  HEIGHT,
  IMAGE_BITS,
  MARKER_BYTE,
  MARKER_SCAN_BYTES,
  PIXEL_WORD_OFFSET,
  WIDTH,
  WIRE_BYTES,
  WIRE_ROW_OFFSET,
  WIRE_WORDS_PER_ROW,
} from './constants.ts';

export type WireBuffer = Uint8Array;
export type Frame16 = Uint16Array;

export interface UnpackOptions {
  width?: number;
  height?: number;
  bits?: number;
  marker?: number | null;
  wireOffset?: number;
}

export interface FrameStats {
  minimum: number;
  maximum: number;
  mean: number;
  total: number;
}

const U32_MASK = 0xffffffffn;
const U16_MASK = 0xffffn;

export function scanMarker(
  wire: WireBuffer,
  scanBytes: number = MARKER_SCAN_BYTES,
): number {
  if (wire.length < scanBytes) {
    throw new Error('wire payload too short for marker scan');
  }
  for (let index = 0; index < scanBytes / 2; index += 1) {
    if (wire[2 * index] === MARKER_BYTE) {
      return index;
    }
  }
  return scanBytes / 2;
}

export function unpackWord(word: number, bits: number = IMAGE_BITS): number {
  if (!Number.isInteger(word) || word < 0 || word > 0xffff) {
    throw new Error('word must be an unsigned 16-bit value');
  }
  if (bits < 1) {
    throw new Error('bits must be positive');
  }

  const first = (word >>> 8) & 0xff;
  const second = word & 0xff;
  const shifted = (first & 0x7f) << 7;
  const half = second >>> 1;

  let value: bigint;
  if (second & 1) {
    const num = (0x375bn - BigInt(shifted) - BigInt(half)) & U32_MASK;
    const scaled = ((num * 0x244n) / BigInt(bits)) & U32_MASK;
    value = ((scaled * 0x51eb851fn) >> 32n) >> 5n;
  } else {
    const num = (0x3538n - BigInt(shifted) - BigInt(half)) & U32_MASK;
    value = num / BigInt(bits);
  }
  return Number(value & U16_MASK);
}

export function unpackFrame(wire: WireBuffer, options: UnpackOptions = {}): Frame16 {
  const width = options.width ?? WIDTH;
  const height = options.height ?? HEIGHT;
  const bits = options.bits ?? IMAGE_BITS;
  const wireOffset = options.wireOffset ?? 0;

  if (width !== WIDTH) {
    throw new Error(`width ${width} is unsupported; expected ${WIDTH}`);
  }
  if (height < 1 || bits < 1 || wireOffset < 0) {
    throw new Error('height and bits must be positive; wireOffset must be non-negative');
  }

  const available = wire.length - wireOffset;
  const expected = (height + 4) * WIRE_WORDS_PER_ROW * 2;
  if (available < expected) {
    throw new Error(
      `wire payload too short: need ${expected} bytes from wireOffset ${wireOffset}, have ${available}`,
    );
  }
  if (available < WIRE_BYTES) {
    throw new Error('wire payload must contain at least WIRE_BYTES bytes');
  }

  const resolvedMarker = options.marker == null ? scanMarker(wire.subarray(wireOffset)) : options.marker;
  if (resolvedMarker < 0) {
    throw new Error('marker must be non-negative');
  }

  const frame = new Uint16Array(width * height);
  const cache = new Map<number, number>();
  let output = 0;

  for (let y = 0; y < height; y += 1) {
    const rowWord =
      wireOffset +
      (resolvedMarker + (y + WIRE_ROW_OFFSET) * WIRE_WORDS_PER_ROW + PIXEL_WORD_OFFSET) * 2;
    for (let x = 0; x < width; x += 1) {
      const byteAt = rowWord + x * 2;
      const first = wire[byteAt]!;
      const second = wire[byteAt + 1]!;
      const word = (first << 8) | second;
      let value = cache.get(word);
      if (value === undefined) {
        value = unpackWord(word, bits);
        if (bits === IMAGE_BITS) {
          cache.set(word, value);
        }
      }
      frame[output] = value;
      output += 1;
    }
  }
  return frame;
}

export function frameStats(frame: Frame16): FrameStats {
  if (frame.length === 0) {
    throw new Error('frame must not be empty');
  }
  let minimum = 0xffff;
  let maximum = 0;
  let total = 0;
  for (let index = 0; index < frame.length; index += 1) {
    const value = frame[index]!;
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
    total += value;
  }
  return { minimum, maximum, mean: total / frame.length, total };
}
