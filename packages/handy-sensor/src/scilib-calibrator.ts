import { PIXMAP_MAX_RECORDS, PIXMAP_MAX_SIZE, PIXMAP_RECORD_STRIDE } from './constants.ts';

export type PixmapTag = 'P' | 'R' | 'C';

export interface PixmapRecord {
  tag: PixmapTag;
  fields: [number, number, number, number, number];
  side: number;
  extra: number;
}

export interface PixmapConfig {
  header?: string;
  separator?: string;
  recordStride?: number;
  recordEncoding?: 'text-decimal' | 'binary' | string;
  coordinateBase?: number;
}

export interface FixPixelOptions {
  mode: number;
  flags: number;
  width: number;
  height: number;
}

export interface PixelCorrectionOptions {
  mode?: number;
  width: number;
  height: number;
}

export interface CalibrationOptions extends PixelCorrectionOptions {
  offset?: Uint16Array;
  gain?: Uint16Array;
  gainSeed?: number;
  pixmap?: PixmapRecord[];
  pixmapMode?: number;
}

const ALLOWED_TAGS = new Set<PixmapTag>(['P', 'R', 'C']);
const NEIGHBORS: ReadonlyArray<readonly [number, number, number]> = [
  [0x01, -1, -1],
  [0x02, 0, -1],
  [0x04, 1, -1],
  [0x08, 1, 0],
  [0x10, 1, 1],
  [0x20, 0, 1],
  [0x40, -1, 1],
  [0x80, -1, 0],
];

function signedView(words: Uint16Array): Int16Array {
  return new Int16Array(words.buffer, words.byteOffset, words.length);
}

function latin1Bytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code > 0xff) {
      throw new Error('pixmap descriptor strings must be latin-1');
    }
    bytes[index] = code;
  }
  return bytes;
}

function latin1Text(bytes: Uint8Array): string {
  let text = '';
  for (let index = 0; index < bytes.length; index += 1) {
    text += String.fromCharCode(bytes[index]!);
  }
  return text;
}

function findSubsequence(haystack: Uint8Array, needle: Uint8Array): number {
  if (needle.length === 0) return 0;
  outer: for (let index = 0; index <= haystack.length - needle.length; index += 1) {
    for (let position = 0; position < needle.length; position += 1) {
      if (haystack[index + position] !== needle[position]) continue outer;
    }
    return index;
  }
  return -1;
}

function readU16LE(data: Uint8Array, offset: number): number {
  return data[offset]! | (data[offset + 1]! << 8);
}

export function applyOffset(img: Uint16Array, offset: Uint16Array): void {
  if (img.length !== offset.length) {
    throw new Error('offset must have exactly the same number of elements as img');
  }
  for (let index = 0; index < img.length; index += 1) {
    img[index] = (img[index]! - offset[index]!) & 0xffff;
  }
}

export function applyGain(img: Uint16Array, gain: Uint16Array, seed = 0): void {
  if (img.length === 0 || gain.length !== img.length) {
    throw new Error('gain must have exactly the same number of elements as img');
  }
  const gainSigned = signedView(gain);
  let gainSum = 0;
  for (let index = 0; index < gain.length; index += 1) {
    gainSum += gainSigned[index]!;
  }
  const mean = (Math.max(seed, 0) + gainSum) / img.length;
  const srcSigned = signedView(img);
  const out = new Uint16Array(img.length);
  for (let index = 0; index < img.length; index += 1) {
    const gainWord = gain[index]!;
    out[index] = gainWord === 0 ? 0 : Math.trunc((srcSigned[index]! * mean) / gainWord) & 0xffff;
  }
  img.set(out);
}

export function parsePixmap(data: Uint8Array, config: PixmapConfig = {}): PixmapRecord[] {
  if (data.length < 1 || data.length > PIXMAP_MAX_SIZE) {
    throw new Error('pixmap size is outside 1..0x19000');
  }

  const header = latin1Bytes(config.header ?? '');
  const separator = latin1Bytes(config.separator ?? '');
  const encoding = config.recordEncoding ?? 'text-decimal';
  const stride = config.recordStride ?? PIXMAP_RECORD_STRIDE;

  if (header.length > 0) {
    if (data.length < header.length || findSubsequence(data.subarray(0, header.length), header) !== 0) {
      throw new Error('pixmap header does not match descriptor');
    }
  }
  const separatorAt = separator.length > 0 ? findSubsequence(data, separator) : 0;
  if (separatorAt < 0) {
    throw new Error('pixmap separator not found');
  }
  const body = data.subarray(separatorAt + separator.length);
  const records: PixmapRecord[] = [];

  if (encoding === 'text-decimal') {
    const lines = latin1Text(body).split(/\r\n|\n|\r/);
    for (const rawLine of lines) {
      const text = rawLine.trim();
      if (text === '') continue;
      const tagText = text.slice(0, 1);
      if (!ALLOWED_TAGS.has(tagText as PixmapTag)) {
        throw new Error('unknown pixmap record tag');
      }
      const parts = text.length > 1 ? text.slice(1).split(',') : [];
      if (parts.length > 5) {
        throw new Error('pixmap record has too many fields');
      }
      const fields: number[] = [];
      for (const part of parts) {
        const field = Number.parseInt(part, 10);
        if (!Number.isFinite(field) || field < 0 || field > 0xffff) {
          throw new Error('pixmap field is outside 16 bits');
        }
        fields.push(field);
      }
      while (fields.length < 5) fields.push(0);
      records.push({
        tag: tagText as PixmapTag,
        fields: fields as [number, number, number, number, number],
        side: 0,
        extra: 0,
      });
      if (records.length > PIXMAP_MAX_RECORDS) {
        throw new Error('too many pixmap records');
      }
    }
  } else if (encoding === 'binary') {
    if (stride < 14) {
      throw new Error('binary record stride is too small');
    }
    let position = 0;
    while (position + stride <= body.length) {
      const tagText = String.fromCharCode(body[position]!);
      if (!ALLOWED_TAGS.has(tagText as PixmapTag)) {
        throw new Error('unknown pixmap record tag');
      }
      records.push({
        tag: tagText as PixmapTag,
        fields: [
          readU16LE(body, position + 2),
          readU16LE(body, position + 4),
          readU16LE(body, position + 6),
          readU16LE(body, position + 8),
          readU16LE(body, position + 10),
        ],
        side: body[position + 10]!,
        extra: body[position + 12]!,
      });
      position += stride;
      if (records.length > PIXMAP_MAX_RECORDS) {
        throw new Error('too many pixmap records');
      }
    }
  } else {
    throw new Error('unsupported pixmap record encoding');
  }

  return records;
}

function signedWord(img: Uint16Array, x: number, y: number, width: number, height: number): number | null {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= width || y < 0 || y >= height) {
    return null;
  }
  return signedView(img.subarray(y * width + x, y * width + x + 1))[0]!;
}

function wordOrZero(img: Uint16Array, x: number, y: number, width: number, height: number): number {
  return signedWord(img, x, y, width, height) ?? 0;
}

function store(img: Uint16Array, x: number, y: number, width: number, value: number): void {
  img[y * width + x] = value & 0xffff;
}

export function fixPixel(img: Uint16Array, x: number, y: number, options: FixPixelOptions): void {
  const { mode, flags, width, height } = options;
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    x >= width ||
    y < 0 ||
    y >= height ||
    !Number.isInteger(mode) ||
    mode < 0 ||
    mode > 4
  ) {
    return;
  }

  let value = 0;
  if (mode === 0) {
    let total = 0;
    let count = 0;
    for (const [bit, dy, dx] of NEIGHBORS) {
      if ((flags & bit) !== 0) continue;
      const neighbor = signedWord(img, x + dx, y + dy, width, height);
      if (neighbor === null) continue;
      total += neighbor;
      count += 1;
    }
    value = count > 0 ? Math.trunc(total / count) : 0;
  } else if (mode === 1) {
    const left = (flags & 0x02) !== 0 ? wordOrZero(img, x - 2, y, width, height) : 2 * wordOrZero(img, x - 1, y, width, height);
    const leftDivisor = (flags & 0x02) !== 0 ? 1 : 2;
    const right = (flags & 0x20) !== 0 ? wordOrZero(img, x + 2, y, width, height) : 2 * wordOrZero(img, x + 1, y, width, height);
    const rightDivisor = (flags & 0x20) !== 0 ? 1 : 2;
    value = Math.trunc((left + right) / (leftDivisor + rightDivisor));
  } else if (mode === 2) {
    const top = (flags & 0x80) !== 0 ? wordOrZero(img, x, y - 2, width, height) : 2 * wordOrZero(img, x, y - 1, width, height);
    const topDivisor = (flags & 0x80) !== 0 ? 1 : 2;
    const bottom = (flags & 0x08) !== 0 ? wordOrZero(img, x, y + 2, width, height) : 2 * wordOrZero(img, x, y + 1, width, height);
    const bottomDivisor = (flags & 0x08) !== 0 ? 1 : 2;
    value = Math.trunc((top + bottom) / (topDivisor + bottomDivisor));
  } else if (mode === 3) {
    const lx = (flags & 0x07) === 0 ? 1 : 2;
    const ly = (flags & 0x70) === 0 ? 1 : 2;
    let bestK = 0;
    let bestCost: number | null = null;
    for (let k = 0; k < 3; k += 1) {
      let cost = 0;
      for (let r = 0; r < 3; r += 1) {
        const left = wordOrZero(img, x - lx, y - lx - 1 + k * lx + r, width, height);
        const right = wordOrZero(img, x + ly, y + ly - 1 - k * ly + r, width, height);
        cost += (left - right) ** 2;
      }
      if (bestCost === null || cost < bestCost) {
        bestCost = cost;
        bestK = k;
      }
    }
    const numerator =
      wordOrZero(img, x - lx, y + bestK * lx, width, height) * (3 - lx) +
      wordOrZero(img, x + ly, y - bestK * ly, width, height) * (3 - ly);
    value = Math.trunc(numerator / (6 - lx - ly));
  } else {
    const lx = (flags & 0xc1) === 0 ? 1 : 2;
    const ly = (flags & 0x1c) === 0 ? 1 : 2;
    let bestK = 0;
    let bestCost: number | null = null;
    for (let k = 0; k < 3; k += 1) {
      let cost = 0;
      for (let r = 0; r < 3; r += 1) {
        const top = wordOrZero(img, y - lx - 1 + k * lx + r, x - lx, width, height);
        const bottom = wordOrZero(img, y + ly - 1 - k * ly + r, x + ly, width, height);
        cost += (top - bottom) ** 2;
      }
      if (bestCost === null || cost < bestCost) {
        bestCost = cost;
        bestK = k;
      }
    }
    const numerator =
      wordOrZero(img, y + bestK * lx, x - lx, width, height) * (3 - lx) +
      wordOrZero(img, y - bestK * ly, x + ly, width, height) * (3 - ly);
    value = Math.trunc(numerator / (6 - lx - ly));
  }

  store(img, x, y, width, value);
}

export function pixelCorrection(
  img: Uint16Array,
  records: PixmapRecord[],
  options: PixelCorrectionOptions,
): void {
  const mode = options.mode ?? 2;
  const { width, height } = options;
  if (mode > 2) {
    throw new Error('pixel-correction mode must be <= 2');
  }

  for (const record of records) {
    const x0 = record.fields[0] - 1;
    const y0 = record.fields[2] - 1;
    const y1 = record.fields[3] - 1;
    const flags = record.fields[4] & 0xff;

    if (record.tag === 'P') {
      fixPixel(img, x0, y0, { mode, flags, width, height });
    } else if (record.tag === 'R') {
      const x1 = Math.min(Math.max(record.fields[1] - 1, 0), width - 1);
      let rowFlags = flags;
      if (y0 === 0) rowFlags |= 0xc1;
      if (y0 === height - 1) rowFlags |= 0x1c;
      const columns = new Set<number>([0, 1, 2, width - 3, width - 2, width - 1]);
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x += 1) columns.add(x);
      for (const x of [...columns].sort((a, b) => a - b)) {
        if (x >= 0 && x < width) fixPixel(img, x, y0, { mode, flags: rowFlags, width, height });
      }
    } else {
      const clampedY1 = Math.min(Math.max(y1, 0), height - 1);
      let columnFlags = flags;
      if (x0 === 0) columnFlags |= 0xc1;
      if (x0 === width - 1) columnFlags |= 0x1c;
      const rows = new Set<number>([0, 1, 2, height - 3, height - 2, height - 1]);
      for (let y = Math.min(y0, clampedY1); y <= Math.max(y0, clampedY1); y += 1) rows.add(y);
      for (const y of [...rows].sort((a, b) => a - b)) {
        if (y >= 0 && y < height) fixPixel(img, x0, y, { mode, flags: columnFlags, width, height });
      }
    }
  }
}

export function calibrate(img: Uint16Array, options: CalibrationOptions): void {
  if (options.offset !== undefined) applyOffset(img, options.offset);
  if (options.gain !== undefined) applyGain(img, options.gain, options.gainSeed ?? 0);
  if (options.pixmap && options.pixmap.length > 0) {
    pixelCorrection(img, options.pixmap, {
      mode: options.mode ?? options.pixmapMode ?? 2,
      width: options.width,
      height: options.height,
    });
  }
}
