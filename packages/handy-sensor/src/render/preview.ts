import type { Luma8 } from '../tonemap.ts';

export interface ImageSize {
  width: number;
  height: number;
}

export interface PreviewTransform {
  zoom: number;
  panX: number;
  panY: number;
}

export interface ImageDataLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Structural canvas surface shared by 2D and WebGL renderers and their tests. */
export interface CanvasLike {
  width: number;
  height: number;
  getContext(...args: any[]): unknown;
  addEventListener?(...args: any[]): void;
  removeEventListener?(...args: any[]): void;
}

/**
 * Presentation-only conversion from final Luma8 to opaque grayscale RGBA.
 * Windowing and gamma are never recomputed here.
 */
export function composePreview(
  luma: Luma8,
  source: ImageSize,
  destination: ImageSize,
  transform: PreviewTransform,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(destination.width * destination.height * 4);
  const zoom = Math.max(1, Math.trunc(transform.zoom));
  for (let dy = 0; dy < destination.height; dy += 1) {
    const sy = Math.floor((dy - transform.panY) / zoom);
    for (let dx = 0; dx < destination.width; dx += 1) {
      const sx = Math.floor((dx - transform.panX) / zoom);
      const value =
        sx >= 0 && sx < source.width && sy >= 0 && sy < source.height
          ? luma[sy * source.width + sx] ?? 0
          : 0;
      const offset = (dy * destination.width + dx) * 4;
      rgba[offset] = value;
      rgba[offset + 1] = value;
      rgba[offset + 2] = value;
      rgba[offset + 3] = 255;
    }
  }
  return rgba;
}
