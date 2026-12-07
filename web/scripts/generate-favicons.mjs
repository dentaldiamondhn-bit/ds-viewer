// Generates the raster favicon/PWA set from a procedural tooth mark.
// Run: node web/scripts/generate-favicons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SIZE = 512;
const SS = 3; // supersample factor per axis

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const mix = (a, b, t) => a + (b - a) * t;

function ellipse(x, y, cx, cy, rx, ry) {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return dx * dx + dy * dy <= 1;
}

function capsule(x, y, ax, ay, bx, by, radius) {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = x - ax;
  const apy = y - ay;
  const t = clamp01((apx * abx + apy * aby) / (abx * abx + aby * aby));
  const dx = apx - abx * t;
  const dy = apy - aby * t;
  return dx * dx + dy * dy <= radius * radius;
}

function tooth(x, y, scale = 1) {
  const cx = 256;
  const cy = 250;
  const sx = (v) => cx + (v - cx) * scale;
  const sy = (v) => cy + (v - cy) * scale;
  if (ellipse(x, y, cx, sy(228), 128 * scale, 116 * scale)) return true;
  if (capsule(x, y, sx(188), sy(286), sx(216), sy(402), 30 * scale)) return true;
  if (capsule(x, y, sx(324), sy(286), sx(296), sy(402), 30 * scale)) return true;
  return false;
}

function roundedRect(x, y, radius) {
  const rx = Math.min(Math.max(x, radius), SIZE - radius);
  const ry = Math.min(Math.max(y, radius), SIZE - radius);
  return (x - rx) ** 2 + (y - ry) ** 2 <= radius * radius;
}

/** Returns [r, g, b, a] in 0..1 for one point in 512-space. */
function sample(x, y, opaque) {
  if (!roundedRect(x, y, 112)) {
    if (!opaque) return [0, 0, 0, 0];
    if (x < 0 || y < 0 || x > SIZE || y > SIZE) return [0, 0, 0, 1];
  }
  // Diagonal gradient shell: #0c4a6e -> #020617.
  const t = clamp01((x + y) / (SIZE * 2));
  let r = mix(12, 2, t) / 255;
  let g = mix(74, 6, t) / 255;
  let b = mix(110, 23, t) / 255;

  // Soft film glow.
  const distance = Math.hypot(x - 256, y - 220);
  const glow = 0.22 * clamp01(1 - distance / 170);
  r = mix(r, 224 / 255, glow);
  g = mix(g, 242 / 255, glow);
  b = mix(b, 254 / 255, glow);

  // Tooth outline: light outer silhouette with a darker inset.
  if (tooth(x, y, 1)) {
    r = 224 / 255;
    g = 242 / 255;
    b = 254 / 255;
    if (tooth(x, y, 0.78)) {
      r = 9 / 255;
      g = 32 / 255;
      b = 52 / 255;
      // Accent canal lines.
      if (Math.abs(x - 256) <= 5 && y >= 150 && y <= 310) {
        r = 125 / 255;
        g = 211 / 255;
        b = 252 / 255;
      }
    }
  }

  // Outer rim light.
  if (!roundedRect(x - 3, y - 3, 112) || !roundedRect(x + 3, y + 3, 112)) {
    r = mix(r, 125 / 255, 0.35);
    g = mix(g, 211 / 255, 0.35);
    b = mix(b, 252 / 255, 0.35);
  }

  return [r, g, b, 1];
}

function render(size, { opaque = false } = {}) {
  const pixels = Buffer.alloc(size * size * 4);
  const scale = SIZE / size;
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const [cr, cg, cb, ca] = sample(
            (px + (sx + 0.5) / SS) * scale,
            (py + (sy + 0.5) / SS) * scale,
            opaque,
          );
          r += cr * ca;
          g += cg * ca;
          b += cb * ca;
          a += ca;
        }
      }
      const count = SS * SS;
      const alpha = a / count;
      const offset = (py * size + px) * 4;
      pixels[offset] = Math.round((alpha > 0 ? r / a : 0) * 255);
      pixels[offset + 1] = Math.round((alpha > 0 ? g / a : 0) * 255);
      pixels[offset + 2] = Math.round((alpha > 0 ? b / a : 0) * 255);
      pixels[offset + 3] = Math.round(alpha * 255);
    }
  }
  return pixels;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function png(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + images.length * 16;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

const write = (name, data) => {
  writeFileSync(join(PUBLIC_DIR, name), data);
  console.log(`wrote public/${name} (${data.length} bytes)`);
};

const icon16 = png(16, render(16));
const icon32 = png(32, render(32));
const icon180 = png(180, render(180, { opaque: true }));
const icon192 = png(192, render(192));
const icon512 = png(512, render(512));

write('favicon-16x16.png', icon16);
write('favicon-32x32.png', icon32);
write('apple-touch-icon.png', icon180);
write('icon-192.png', icon192);
write('icon-512.png', icon512);
write('favicon.ico', ico([
  { size: 16, data: icon16 },
  { size: 32, data: icon32 },
]));
