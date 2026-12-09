/**
 * Pure pixel-processing engine for the DS Viewer radiograph canvas.
 *
 * Every function consumes and returns `Uint8ClampedArray` RGBA pixel data
 * (`ImageData.data`), never touches the DOM, never mutates its input, and is
 * deterministic — making each filter unit-testable.
 *
 * Filter pipeline (applied in order inside XrayCanvas.tsx):
 *   brightness/contrast → gamma → RGB channel gain → CLAHE → unsharp mask → invert
 * 
 * Additional clinical filters (legacy Procesamiento de Imagen):
 *   colorize, embossment, normalize, denoise, soft
 * 
 * FPN (Fixed-Pattern Noise) suppression: column-mean normalization is applied
 * before high-gain stages (CLAHE, unsharp) to suppress sensor column streaks.
 */


/** Clamp a value into [0, 255]. */
function clamp(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/** Gentle 1D scanline-ripple pre-filter.
 *  Blends each pixel with its vertical neighbors only when the local difference
 *  is small (|delta| <= 6 gray levels), preserving real anatomical edges where
 *  |delta| > 6. Removes +/-2-4 gray level CMOS readout ripple without blurring
 *  trabecular bone, root canals, or enamel margins.
 */
function suppressSensorScanlines(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  const THRESHOLD = 6;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const val = data[idx];
      const above = data[((y - 1) * width + x) * 4];
      const below = data[((y + 1) * width + x) * 4];
      const avg = (above + below) / 2;
      if (Math.abs(val - avg) <= THRESHOLD) {
        const blended = (val + avg) / 2;
        out[idx] = blended;
        out[idx + 1] = blended;
        out[idx + 2] = blended;
      }
    }
  }
  return out;
}

/** Column-mean normalization to suppress Fixed-Pattern Noise (FPN).
 *  Computes per-column mean, then subtracts column mean and adds global mean.
 *  This removes vertical streaks from CMOS sensor column gain variations
 *  before high-gain stages (CLAHE, unsharp) amplify them into artifacts.
 */
export function suppressColumnFPN(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  const columnSums = new Float64Array(width);
  
  // Compute per-column mean of luminance
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = 0; y < height; y++) {
      const idx = (y * width + x) * 4;
      sum += (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
    }
    columnSums[x] = sum / height;
  }
  
  // Global mean of column means
  let globalSum = 0;
  for (let x = 0; x < width; x++) globalSum += columnSums[x];
  const globalMean = globalSum / width;
  
  // Apply correction: (pixel - columnMean) + globalMean
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = (row + x) * 4;
      for (let c = 0; c < 3; c++) {
        const corrected = data[idx + c] - columnSums[x] + globalMean;
        out[idx + c] = clamp(corrected);
      }
      out[idx + 3] = data[idx + 3];
    }
  }
  
  return out;
}

/** Brightness / contrast on a single luminance channel. */
export function applyBrightnessContrast(
  data: Uint8ClampedArray,
  brightness: number,
  contrast: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const gray = (data[i] + data[i + 1] + data[i + 2]) / 3;
    const v = (gray - 128) * contrast + 128 + brightness;
    const c = clamp(v);
    out[i] = c;
    out[i + 1] = c;
    out[i + 2] = c;
    out[i + 3] = data[i + 3];
  }
  return out;
}

/** Gamma correction via 256-entry LUT. */
export function applyGamma(data: Uint8ClampedArray, gamma: number): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = clamp(255 * Math.pow(i / 255, gamma));
  }
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    out[i] = lut[data[i]];
    out[i + 1] = lut[data[i + 1]];
    out[i + 2] = lut[data[i + 2]];
    out[i + 3] = data[i + 3];
  }
  return out;
}

/** Per-channel RGB gain / tinting (-100..+100 applied as a signed offset). */
export function applyColorAdjust(
  data: Uint8ClampedArray,
  r: number,
  g: number,
  b: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    out[i] = clamp(data[i] + r);
    out[i + 1] = clamp(data[i + 1] + g);
    out[i + 2] = clamp(data[i + 2] + b);
    out[i + 3] = data[i + 3];
  }
  return out;
}

/** 255 - channel (grayscale inversion). */
export function applyInvert(data: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    out[i] = 255 - data[i];
    out[i + 1] = 255 - data[i + 1];
    out[i + 2] = 255 - data[i + 2];
    out[i + 3] = data[i + 3];
  }
  return out;
}

/** Sensor windowing: map 12-bit [f38..f34] range to 8-bit [0..255].
 *  Input data is 8-bit grayscale (0..255) from JPEG.
 *  Scale to 12-bit (×16), apply window, clamp to [0,255].
 */
export function applySensorWindow(
  data: Uint8ClampedArray,
  f34: number,
  f38: number,
): Uint8ClampedArray {
  // Neutral window (no-op): f34=0, f38=4095
  if (f34 === 0 && f38 === 4095) return data;

  const out = new Uint8ClampedArray(data.length);
  const windowMin = Math.max(0, Math.min(4095, f38));
  const windowMax = Math.max(0, Math.min(4095, f34));
  if (windowMax <= windowMin) return data; // invalid window, no-op

  const scale = 255 / (windowMax - windowMin);
  for (let i = 0; i < data.length; i += 4) {
    // Scale 8-bit to 12-bit (×16)
    const val12 = data[i] * 16;
    // Apply window: (val12 - windowMin) * scale
    const val = (val12 - windowMin) * scale;
    const clamped = val <= 0 ? 0 : val >= 255 ? 255 : Math.round(val);
    out[i] = clamped;
    out[i + 1] = clamped;
    out[i + 2] = clamped;
    out[i + 3] = data[i + 3];
  }
  return out;
}

/** Contrast-limited adaptive histogram equalization (CLAHE). */
export function applyClahe(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  tiles = 9,
  clipLimit = 2.4,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return out;

  // Minimum tile size 16x16 pixels so each tile has enough samples for
  // meaningful histogram equalization. Smaller tiles create vertical banding.
  const tilesX = Math.max(1, Math.min(tiles, Math.floor(width / 16)));
  const tilesY = Math.max(1, Math.min(tiles, Math.floor(height / 16)));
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
        for (let x = x0; x < x1; x++) hist[data[row * 4 + x * 4]]++;
      }
      const tilePixels = (x1 - x0) * (y1 - y0);
      const lut = new Uint8ClampedArray(256);
      let nonEmptyBins = 0;
      for (let i = 0; i < 256; i++) if (hist[i] > 0) nonEmptyBins++;

      if (nonEmptyBins <= 1) {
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
            lut[i] = clamp(((cdf[i] - cdfMin) * 255) / range);
          }
        }
      }
      luts[ty * tilesX + tx] = lut;
    }
  }

  // Blend CLAHE result 65% with original 35% to avoid over-amplifying
  // low-signal background regions. Apply smoothstep shadow roll-off so dark
  // background (lum < 8) stays untouched and mid-tones (lum > 32) get full CLAHE.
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
      const idx = y * width * 4 + x * 4;
      const value = data[idx];
      const tl = luts[y0 * tilesX + x0][value];
      const tr = luts[y0 * tilesX + x1][value];
      const bl = luts[y1 * tilesX + x0][value];
      const br = luts[y1 * tilesX + x1][value];
      const top = tl + (tr - tl) * fx;
      const bottom = bl + (br - bl) * fx;
      const claheVal = clamp(top + (bottom - top) * fy);

      // Shadow roll-off: smoothstep(8, 32, origLum) reduces CLAHE influence
      // in dark background where sensor noise dominates.
      const origLum = data[idx];
      const t = clamp((origLum - 8) / (32 - 8));
      const rollOff = t * t * (3 - 2 * t);
      const blended = claheVal * rollOff + value * (1 - rollOff);

      // Blend 65% CLAHE + 35% original to avoid over-amplifying background.
      const finalVal = clamp(blended * 0.65 + value * 0.35);

      out[idx] = finalVal;
      out[idx + 1] = finalVal;
      out[idx + 2] = finalVal;
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

/** 3×3 unsharp mask sharpening. */
export function applyUnsharpMask(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number,
  radius: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return out;
  const r = Math.max(0, Math.floor(Number.isFinite(radius) ? radius : 0));
  const window = 2 * r + 1;

  const luminance = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width * 4 + x * 4;
      luminance[y * width + x] = (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
    }
  }

  const horizontal = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += luminance[row + Math.min(width - 1, Math.max(0, k))];
    for (let x = 0; x < width; x++) {
      horizontal[row + x] = sum / window;
      sum -= luminance[row + Math.min(width - 1, Math.max(0, x - r))];
      sum += luminance[row + Math.min(width - 1, Math.max(0, x + r + 1))];
    }
  }
  const blurred = new Float64Array(width * height);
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
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width * 4 + x * 4;
      const val = luminance[y * width + x] + amount * (luminance[y * width + x] - blurred[y * width + x]);
      const v = clamp(val);
      out[idx] = v;
      out[idx + 1] = v;
      out[idx + 2] = v;
      out[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

/** Rotate clockwise by 90°, swapping width/height. */
export function rotate90(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): { data: Uint8ClampedArray; width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { data: new Uint8ClampedArray(0), width: 0, height: 0 };
  }
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 4;
      const dst = (x * height + (height - 1 - y)) * 4;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
      out[dst + 3] = data[src + 3];
    }
  }
  return { data: out, width: height, height: width };
}

/** 3×3 Gaussian softening kernel [[1,2,1],[2,4,2],[1,2,1]] / 16. */
export function applySoft(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  const kernel = [1, 2, 1, 2, 4, 2, 1, 2, 1];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let idx = 0;
      let r = 0, g = 0, b = 0;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const src = ((y + ky) * width + (x + kx)) * 4;
          const k = kernel[idx++];
          r += data[src] * k;
          g += data[src + 1] * k;
          b += data[src + 2] * k;
        }
      }
      const base = (y * width + x) * 4;
      out[base] = clamp(r / 16);
      out[base + 1] = clamp(g / 16);
      out[base + 2] = clamp(b / 16);
      out[base + 3] = data[base + 3];
    }
  }
  return out;
}

/** 3×3 median denoise across luminance neighborhoods. */
export function applyDenoise(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const neighbors: number[] = [];
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const src = ((y + ky) * width + (x + kx)) * 4;
          neighbors.push((data[src] + data[src + 1] + data[src + 2]) / 3);
        }
      }
      neighbors.sort((a, b) => a - b);
      const median = neighbors[4];
      const v = clamp(median);
      const base = (y * width + x) * 4;
      out[base] = v;
      out[base + 1] = v;
      out[base + 2] = v;
      out[base + 3] = data[base + 3];
    }
  }
  return out;
}

/** Full-range [0..255] min-max histogram stretch (normalize). */
export function applyNormalize(data: Uint8ClampedArray): Uint8ClampedArray {
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 4) {
    const gray = (data[i] + data[i + 1] + data[i + 2]) / 3;
    if (gray < min) min = gray;
    if (gray > max) max = gray;
  }
  if (min === max) return data.slice();
  const range = max - min;
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const gray = (data[i] + data[i + 1] + data[i + 2]) / 3;
    const v = clamp(((gray - min) / range) * 255);
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = data[i + 3];
  }
  return out;
}

/** 256-step pseudo-color diagnostic LUT: deep blue → cyan → green → yellow → red. */
export function applyColorize(data: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const lum = data[i];
    let r: number, g: number, b: number;
    if (lum < 64) {
      r = clamp((lum / 64) * 60);
      g = clamp((lum / 64) * 120);
      b = clamp((lum / 64) * 255);
    } else if (lum < 128) {
      const t = (lum - 64) / 64;
      r = clamp(60 + t * 40);
      g = clamp(120 + t * 100);
      b = 255;
    } else if (lum < 192) {
      const t = (lum - 128) / 64;
      r = clamp(100 + t * 120);
      g = clamp(220 + t * 30);
      b = clamp(255 - t * 120);
    } else {
      const t = (lum - 192) / 64;
      r = clamp(220 + t * 35);
      g = clamp(250 + t * 5);
      b = clamp(135 - t * 135);
    }
    const base = i;
    out[base] = r;
    out[base + 1] = g;
    out[base + 2] = b;
    out[base + 3] = data[base + 3];
  }
  return out;
}

/** 3×3 directional embossment [[-1,-1,0],[-1,1,1],[0,1,1]] + 128, 45% relief.
 *  Expects input pre-filtered by suppressSensorScanlines. Attenuates relief
 *  gain in dark background (lum < 24) so bone trabeculae and root contours
 *  stand out cleanly without turning background sensor scanlines into deep
 *  vertical grooves.
 */
export function applyEmbossment(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data);
  const kernel = [-1, -1, 0, -1, 1, 1, 0, 1, 1];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let sum = 0;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const src = ((y + ky) * width + (x + kx)) * 4;
          sum += data[src] * kernel[(ky + 1) * 3 + (kx + 1)];
        }
      }
      const relief = clamp(sum + 128);
      const base = (y * width + x) * 4;
      const origLum = data[base];
      const baseLum = data[base];
      // Dark background attenuation: relief vanishes below lum 24.
      const att = clamp(origLum / 24);
      const blended = baseLum * (1 - 0.45 * att) + relief * (0.45 * att);
      out[base] = clamp(blended);
      out[base + 1] = clamp(blended);
      out[base + 2] = clamp(blended);
      out[base + 3] = data[base + 3];
    }
  }
  return out;
}

/**
 * Single entry point: applies the full filter chain to an ImageData's pixel
 * buffer and returns a new buffer. RGBA alpha is preserved.
 */

/** Serializable filter / RGB / viewport state driving the pixel pipeline. */
export interface FilterState {
  brightness: number;
  contrast: number;
  gamma: number;
  clahe: boolean;
  sharpen: boolean;
  invert: boolean;
  colorR: number;
  colorG: number;
  colorB: number;
  // Sensor windowing (12-bit 0..4095 mapped to 8-bit 0..255)
  f34: number;
  f38: number;
  // Clinical filters (legacy Procesamiento de Imagen)
  colorize: boolean;
  embossment: boolean;
  normalize: boolean;
  denoise: boolean;
  soft: boolean;
}

/** Check if all filter controls are at their neutral/default state. */
function isFilterStateNeutral(state: FilterState): boolean {
  return (
    state.brightness === 0 &&
    state.contrast === 1 &&
    state.gamma === 1 &&
    state.colorR === 0 &&
    state.colorG === 0 &&
    state.colorB === 0 &&
    state.f34 === 0 &&
    state.f38 === 4095 &&
    !state.clahe &&
    !state.sharpen &&
    !state.invert &&
    !state.colorize &&
    !state.embossment &&
    !state.normalize &&
    !state.denoise &&
    !state.soft
  );
}

export function applyImageFilters(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  state: FilterState,
): Uint8ClampedArray {
  // Short-circuit: if all controls are neutral, return input unchanged
  if (isFilterStateNeutral(state)) {
    return data;
  }
  
  // Sensor windowing first: map 12-bit [f38..f34] to 8-bit [0..255]
  let out = applySensorWindow(data, state.f34, state.f38);
  
  // FPN suppression: only when the sensor window is non-neutral.
  // Suppressing FPN on a plain 8-bit JPEG shifts each column's mean toward
  // the global mean, creating vertical banding between tooth and background
  // columns. Only applies when the user actually moved F34/F38 sliders.
  if (!(state.f34 === 0 && state.f38 === 4095)) {
    out = suppressColumnFPN(out, width, height);
  }
  
  out = applyBrightnessContrast(out, state.brightness, state.contrast);
  out = applyGamma(out, state.gamma);
  out = applyColorAdjust(out, state.colorR, state.colorG, state.colorB);
  
  // Scanline pre-filter before high-gain clinical filters that need it
  if (state.embossment || state.sharpen) {
    out = suppressSensorScanlines(out, width, height);
  }

  // Scanline pre-filter before high-gain clinical filters that need it
  if (state.embossment || state.clahe || state.sharpen) {
    out = suppressSensorScanlines(out, width, height);
  }

  // Clinical filters applied in order
  if (state.normalize) out = applyNormalize(out);
  if (state.denoise) out = applyDenoise(out, width, height);
  if (state.soft) out = applySoft(out, width, height);
  if (state.embossment) out = applyEmbossment(out, width, height);
  if (state.colorize) out = applyColorize(out);
  
  // High-gain stages after FPN suppression
  if (state.clahe) out = applyClahe(out, width, height);
  if (state.sharpen) out = applyUnsharpMask(out, width, height, 1, 1);
  if (state.invert) out = applyInvert(out);
  
  return out;
}

/**
 * Normalized coordinate mapping between the displayed (rotated/flipped)
 * radiograph and the source image, both in [0, 1] x [0, 1]. Pure and
 * deterministic — shared by XrayCanvas pointer hit-testing and annotation
 * rendering so both use the exact same single source of truth.
 *
 * Rotation maps (90° clockwise per turn):
 *   t=0: (u, v)            t=1: (v, 1-u)
 *   t=2: (1-u, 1-v)        t=3: (1-v, u)
 * Mirror/flip are applied after rotation:
 *   flipH: u -> 1-u        flipV: v -> 1-v
 *
 * displayToSource undoes flips then rotation; sourceToDisplay rotates then
 * applies flips. They are exact inverses:
 *   sourceToDisplay(displayToSource(u, v, t, fh, fv), t, fh, fv) === (u, v)
 */
export function displayToSource(
  u: number,
  v: number,
  turns: number,
  flipH = false,
  flipV = false,
): { u: number; v: number } {
  let su = flipH ? 1 - u : u;
  let sv = flipV ? 1 - v : v;
  switch (turns % 4) {
    case 1: return { u: 1 - sv, v: su };
    case 2: return { u: 1 - su, v: 1 - sv };
    case 3: return { u: sv, v: 1 - su };
    default: return { u: su, v: sv };
  }
}

export function sourceToDisplay(
  u: number,
  v: number,
  turns: number,
  flipH = false,
  flipV = false,
): { u: number; v: number } {
  let su = u;
  let sv = v;
  switch (turns % 4) {
    case 1: su = v; sv = 1 - u; break;
    case 2: su = 1 - u; sv = 1 - v; break;
    case 3: su = 1 - v; sv = u; break;
  }
  if (flipH) su = 1 - su;
  if (flipV) sv = 1 - sv;
  return { u: su, v: sv };
}

/** Rect in client (viewport) coordinates — structurally compatible with the
 *  DOMRect returned by `getBoundingClientRect()`. */
export interface PointerRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * True when a pointer position lies inside the rendered radiograph rect
 * (edges inclusive). The rect comes from `getBoundingClientRect()`, so it
 * reflects the bitmap's exact on-screen position and size at any zoom, pan
 * or rotation — used to show the magnifier loupe only while the cursor is
 * physically over the image, never over the black margin around it.
 */
export function isPointerInsideRect(
  clientX: number,
  clientY: number,
  rect: PointerRect,
): boolean {
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  );
}

/**
 * Map a source-image point to stage-screen coordinates for drawing on the
 * full-stage overlay: source px → normalized source → display (rotation) →
 * offset/scaled by the radiograph's rendered rect (cRect) relative to the
 * stage container (stageRect).
 *
 * This is the exact inverse of the pointer mapping (clamp client coords to
 * cRect → displayToSource → source px), so ruler endpoints track the cursor
 * tip pixel-for-pixel at any zoom, pan or rotation — including the black
 * margins where the centered radiograph does not fill the stage. Flips are
 * accepted for parity with sourceToDisplay and default to off (the editor
 * currently has no flip state).
 */
export function sourceToStage(
  x: number,
  y: number,
  sourceW: number,
  sourceH: number,
  turns: number,
  cRect: PointerRect,
  stageRect: PointerRect,
  flipH = false,
  flipV = false,
): { x: number; y: number } {
  const { u, v } = sourceToDisplay(x / sourceW, y / sourceH, turns, flipH, flipV);
  return {
    x: (cRect.left - stageRect.left) + u * (cRect.right - cRect.left),
    y: (cRect.top - stageRect.top) + v * (cRect.bottom - cRect.top),
  };
}

/**
 * Append one freehand-draw sample to the in-progress stroke.
 *
 * Pointer events can repeat the same pixel while the cursor rests; those
 * duplicates would add zero-length segments to the polyline, so they return
 * the array unchanged — the SAME reference, which callers use to skip an
 * overlay redraw. Used by the editor's Draw tool to accumulate a continuous
 * stroke from pointerdown through pointerup.
 */
export function appendStrokePoint(
  points: { x: number; y: number }[],
  next: { x: number; y: number },
): { x: number; y: number }[] {
  const last = points[points.length - 1];
  if (last && last.x === next.x && last.y === next.y) return points;
  return [...points, next];
}
