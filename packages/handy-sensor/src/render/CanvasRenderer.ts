import { HEIGHT, WIDTH } from '../constants.ts';
import type { Luma8 } from '../tonemap.ts';
import {
  composePreview,
  type CanvasLike,
  type ImageDataLike,
  type ImageSize,
  type PreviewTransform,
} from './preview.ts';

export interface Canvas2DContextLike {
  createImageData(width: number, height: number): ImageDataLike;
  putImageData(image: ImageDataLike, dx: number, dy: number): void;
}

export interface Canvas2DLike extends CanvasLike {}

const DEFAULT_TRANSFORM: PreviewTransform = { zoom: 1, panX: 0, panY: 0 };

/** 2D grayscale preview from a final Luma8 buffer. */
export class CanvasRenderer {
  private readonly context: Canvas2DContextLike;
  private readonly canvas: Canvas2DLike;
  private readonly source: ImageSize;

  constructor(canvas: Canvas2DLike, source: ImageSize = { width: WIDTH, height: HEIGHT }) {
    this.canvas = canvas;
    this.source = source;
    const context = canvas.getContext('2d', { willReadFrequently: true }) as Canvas2DContextLike | null;
    if (!context) throw new Error('2D canvas context is unavailable');
    this.context = context;
  }

  get destination(): ImageSize {
    return { width: this.canvas.width, height: this.canvas.height };
  }

  renderToRgba(luma: Luma8, transform: Partial<PreviewTransform> = {}): Uint8ClampedArray {
    const view = { ...DEFAULT_TRANSFORM, ...transform };
    return composePreview(luma, this.source, this.destination, view);
  }

  render(luma: Luma8, transform: Partial<PreviewTransform> = {}): void {
    const data = this.renderToRgba(luma, transform);
    const destination = this.destination;
    // The DOM brand-checks ImageData; only the context can create a valid one.
    const image = this.context.createImageData(destination.width, destination.height);
    image.data.set(data);
    this.context.putImageData(image, 0, 0);
  }
}
