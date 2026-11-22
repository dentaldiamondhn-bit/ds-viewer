/**
 * Pure, non-destructive X-ray filter math. Functions consume and return
 * single-channel (grayscale) samples only; they never touch a canvas, the DOM
 * or their inputs. Assignment into Uint8ClampedArray performs the final
 * clamping/rounding for every sample.
 */

export function applyBrightnessContrast(
  gray: Uint8ClampedArray,
  brightness: number,
  contrast: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray.length);
  for (let i = 0; i < gray.length; i++) {
    out[i] = (gray[i] - 128) * contrast + 128 + brightness;
  }
  return out;
}

export function applyGamma(gray: Uint8ClampedArray, gamma: number): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = 255 * Math.pow(i / 255, gamma);
  }
  const out = new Uint8ClampedArray(gray.length);
  for (let i = 0; i < gray.length; i++) {
    out[i] = lut[gray[i]];
  }
  return out;
}

export function applyInvert(gray: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray.length);
  for (let i = 0; i < gray.length; i++) {
    out[i] = 255 - gray[i];
  }
  return out;
}

/**
 * Contrast-limited adaptive histogram equalization with bilinear interpolation
 * between neighbouring tile mapping functions. Constant tiles keep an identity
 * LUT: without that guard a flat region would be stretched to full range.
 */
export function applyClahe(
  gray: Uint8ClampedArray,
  width: number,
  height: number,
  tiles = 9,
  clipLimit = 2,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray.length);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return out;

  // Tiles must stay at least 3x3 where the image is large enough; small
  // images collapse to fewer tiles rather than producing empty tile regions.
  const requested = Math.max(1, Math.floor(Number.isFinite(tiles) ? tiles : 1));
  const tilesX = Math.max(1, Math.min(requested, Math.floor(width / 3)));
  const tilesY = Math.max(1, Math.min(requested, Math.floor(height / 3)));
  const luts: Uint8ClampedArray[] = new Array(tilesX * tilesY);

  for (let ty = 0; ty < tilesY; ty++) {
    const y0 = Math.floor((ty * height) / tilesY);
    const y1 = Math.floor(((ty + 1) * height) / tilesY);
    for (let tx = 0; tx < tilesX; tx++) {
      const x0 = Math.floor((tx * width) / tilesX);
      const x1 = Math.floor(((tx + 1) * width) / tilesX);

      const hist = new Uint32Array(256);
      for (let y = y0; y < y1; y++) {
        const row = y * width;
        for (let x = x0; x < x1; x++) hist[gray[row + x]]++;
      }
      const tilePixels = (x1 - x0) * (y1 - y0);
      // Clamped storage is essential here: bins below cdfMin have a negative
      // (cdf - cdfMin) and must map to 0, not wrap to a bright value as
      // Uint8Array would when another tile samples this LUT.
      const lut = new Uint8ClampedArray(256);
      let nonEmptyBins = 0;
      for (let i = 0; i < 256; i++) if (hist[i] > 0) nonEmptyBins++;

      if (nonEmptyBins <= 1) {
        // Flat tile: equalize to itself, never amplify a constant region.
        for (let i = 0; i < 256; i++) lut[i] = i;
      } else {
        const limit = Math.max(1, Math.floor((clipLimit * tilePixels) / 256));
        let excess = 0;
        for (let i = 0; i < 256; i++) {
          if (hist[i] > limit) {
            excess += hist[i] - limit;
            hist[i] = limit;
          }
        }
        // Redistribute the clipped mass over all bins, preserving the total.
        const share = Math.floor(excess / 256);
        let remainder = excess % 256;
        if (share > 0) for (let i = 0; i < 256; i++) hist[i] += share;
        for (let i = 0; i < 256 && remainder > 0; i++, remainder--) hist[i]++;

        const cdf = new Uint32Array(256);
        let running = 0;
        let cdfMin = -1;
        for (let i = 0; i < 256; i++) {
          running += hist[i];
          cdf[i] = running;
          if (cdfMin < 0 && running > 0) cdfMin = running;
        }
        const range = tilePixels - cdfMin;
        if (range <= 0) {
          for (let i = 0; i < 256; i++) lut[i] = i;
        } else {
          for (let i = 0; i < 256; i++) {
            lut[i] = Math.round(((cdf[i] - cdfMin) * 255) / range);
          }
        }
      }
      luts[ty * tilesX + tx] = lut;
    }
  }

  for (let y = 0; y < height; y++) {
    const gy = Math.min(tilesY - 1, Math.max(0, ((y + 0.5) * tilesY) / height - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(tilesY - 1, y0 + 1);
    const fy = gy - y0;
    for (let x = 0; x < width; x++) {
      const gx = Math.min(tilesX - 1, Math.max(0, ((x + 0.5) * tilesX) / width - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(tilesX - 1, x0 + 1);
      const fx = gx - x0;
      const value = gray[y * width + x];
      const topLeft = luts[y0 * tilesX + x0][value];
      const topRight = luts[y0 * tilesX + x1][value];
      const bottomLeft = luts[y1 * tilesX + x0][value];
      const bottomRight = luts[y1 * tilesX + x1][value];
      const top = topLeft + (topRight - topLeft) * fx;
      const bottom = bottomLeft + (bottomRight - bottomLeft) * fx;
      out[y * width + x] = top + (bottom - top) * fy;
    }
  }
  return out;
}

/** Unsharp mask: add amount times the high-pass residual to each sample. */
export function applyUnsharpMask(
  gray: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number,
  radius: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray.length);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return out;
  const r = Math.max(0, Math.floor(Number.isFinite(radius) ? radius : 0));
  const window = 2 * r + 1;

  // Separable box blur with edge extension, first horizontally then vertically.
  const horizontal = new Float64Array(gray.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += gray[row + Math.min(width - 1, Math.max(0, k))];
    for (let x = 0; x < width; x++) {
      horizontal[row + x] = sum / window;
      sum -= gray[row + Math.min(width - 1, Math.max(0, x - r))];
      sum += gray[row + Math.min(width - 1, Math.max(0, x + r + 1))];
    }
  }
  const blurred = new Float64Array(gray.length);
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += horizontal[Math.min(height - 1, Math.max(0, k)) * width + x];
    for (let y = 0; y < height; y++) {
      const index = y * width + x;
      blurred[index] = sum / window;
      sum -= horizontal[Math.min(height - 1, Math.max(0, y - r)) * width + x];
      sum += horizontal[Math.min(height - 1, Math.max(0, y + r + 1)) * width + x];
    }
  }
  for (let i = 0; i < gray.length; i++) {
    out[i] = gray[i] + amount * (gray[i] - blurred[i]);
  }
  return out;
}

/** Rotate clockwise by 90 degrees, swapping the width and height. */
export function rotate90(
  gray: Uint8ClampedArray,
  width: number,
  height: number,
): { data: Uint8ClampedArray; width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { data: new Uint8ClampedArray(0), width: 0, height: 0 };
  }
  const data = new Uint8ClampedArray(gray.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data[x * height + (height - 1 - y)] = gray[y * width + x];
    }
  }
  return { data, width: height, height: width };
}
