import { HEIGHT, WIDTH } from '../constants.ts';
import type { Luma8 } from '../tonemap.ts';
import { CanvasRenderer, type Canvas2DLike } from './CanvasRenderer.ts';
import {
  composePreview,
  type CanvasLike,
  type ImageSize,
  type PreviewTransform,
} from './preview.ts';

export type WebGlHandle = object;

export interface WebGl2Like {
  createShader(type: number): WebGlHandle | null;
  shaderSource(shader: WebGlHandle, source: string): void;
  compileShader(shader: WebGlHandle): void;
  createProgram(): WebGlHandle | null;
  attachShader(program: WebGlHandle, shader: WebGlHandle): void;
  linkProgram(program: WebGlHandle): void;
  useProgram(program: WebGlHandle): void;
  createBuffer(): WebGlHandle | null;
  bindBuffer(target: number, buffer: WebGlHandle | null): void;
  bufferData(target: number, data: Float32Array, usage: number): void;
  createTexture(): WebGlHandle | null;
  bindTexture(target: number, texture: WebGlHandle | null): void;
  texParameteri(target: number, parameter: number, value: number): void;
  texImage2D(
    target: number,
    level: number,
    internalFormat: number,
    width: number,
    height: number,
    border: number,
    format: number,
    type: number,
    pixels: Uint8ClampedArray,
  ): void;
  viewport(x: number, y: number, width: number, height: number): void;
  getUniformLocation(program: WebGlHandle, name: string): WebGlHandle | null;
  uniform1i(location: WebGlHandle | null, value: number): void;
  drawArrays(mode: number, first: number, count: number): void;
}

export interface WebGlCanvasLike extends CanvasLike {}

const VERTEX_SHADER = `#version 300 es
in vec2 a_position;
out vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision mediump float;
in vec2 v_uv;
uniform sampler2D u_texture;
out vec4 out_color;
void main() {
  float gray = texture(u_texture, v_uv).r;
  out_color = vec4(gray, gray, gray, 1.0);
}`;

const QUAD = new Float32Array([
  -1, -1, 1, -1, -1, 1,
  -1, 1, 1, -1, 1, 1,
]);

const TEXTURE_2D = 0x0de1;
const TEXTURE_MIN_FILTER = 0x2801;
const TEXTURE_WRAP_S = 0x2802;
const TEXTURE_WRAP_T = 0x2803;
const LINEAR = 0x2601;
const CLAMP_TO_EDGE = 0x812f;
const RGBA = 0x1908;
const UNSIGNED_BYTE = 0x1401;
const ARRAY_BUFFER = 0x8892;
const STATIC_DRAW = 0x88e4;
const VERTEX_SHADER_TYPE = 0x8b31;
const FRAGMENT_SHADER_TYPE = 0x8b30;
const TRIANGLES = 0x0004;

const DEFAULT_TRANSFORM: PreviewTransform = { zoom: 1, panX: 0, panY: 0 };

/** WebGL2 grayscale preview. A separate 2D canvas is used if context is lost. */
export class WebGlRenderer {
  private readonly gl: WebGl2Like | null;
  private readonly fallback: CanvasRenderer;
  private readonly source: ImageSize;
  private glUsable: boolean;
  private initialized = false;
  private texture: WebGlHandle | null = null;
  private positionLocation: WebGlHandle | null = null;
  private readonly onLost: () => void;
  private readonly onRestored: () => void;
  private readonly canvas: WebGlCanvasLike;

  constructor(
    canvas: WebGlCanvasLike,
    source: ImageSize = { width: WIDTH, height: HEIGHT },
    fallbackCanvas: Canvas2DLike = canvas,
  ) {
    this.canvas = canvas;
    this.source = source;
    this.gl = canvas.getContext('webgl2') as WebGl2Like | null;
    this.glUsable = this.gl !== null;
    this.fallback = new CanvasRenderer(fallbackCanvas, source);
    this.onLost = () => {
      this.glUsable = false;
    };
    this.onRestored = () => {
      this.initialized = false;
      this.glUsable = this.gl !== null;
    };
    canvas.addEventListener?.('webglcontextlost', this.onLost);
    canvas.addEventListener?.('webglcontextrestored', this.onRestored);
  }

  get usingFallback(): boolean {
    return !this.glUsable || this.gl === null;
  }

  renderToRgba(luma: Luma8, transform: Partial<PreviewTransform> = {}): Uint8ClampedArray {
    const view = { ...DEFAULT_TRANSFORM, ...transform };
    return composePreview(luma, this.source, { width: this.canvas.width, height: this.canvas.height }, view);
  }

  private initialize(gl: WebGl2Like): void {
    const vertex = gl.createShader(VERTEX_SHADER_TYPE);
    const fragment = gl.createShader(FRAGMENT_SHADER_TYPE);
    const program = gl.createProgram();
    const buffer = gl.createBuffer();
    this.texture = gl.createTexture();
    if (!vertex || !fragment || !program || !buffer || !this.texture) {
      throw new Error('WebGL2 resources are unavailable');
    }
    gl.shaderSource(vertex, VERTEX_SHADER);
    gl.compileShader(vertex);
    gl.shaderSource(fragment, FRAGMENT_SHADER);
    gl.compileShader(fragment);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(ARRAY_BUFFER, buffer);
    gl.bufferData(ARRAY_BUFFER, QUAD, STATIC_DRAW);
    gl.bindTexture(TEXTURE_2D, this.texture);
    gl.texParameteri(TEXTURE_2D, TEXTURE_MIN_FILTER, LINEAR);
    gl.texParameteri(TEXTURE_2D, TEXTURE_WRAP_S, CLAMP_TO_EDGE);
    gl.texParameteri(TEXTURE_2D, TEXTURE_WRAP_T, CLAMP_TO_EDGE);
    this.positionLocation = gl.getUniformLocation(program, 'u_texture');
    this.initialized = true;
  }

  render(luma: Luma8, transform: Partial<PreviewTransform> = {}): void {
    const gl = this.gl;
    if (!gl || !this.glUsable) {
      this.fallback.render(luma, transform);
      return;
    }
    if (!this.initialized) this.initialize(gl);

    const pixels = this.renderToRgba(luma, transform);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.bindTexture(TEXTURE_2D, this.texture);
    gl.texImage2D(
      TEXTURE_2D,
      0,
      RGBA,
      this.canvas.width,
      this.canvas.height,
      0,
      RGBA,
      UNSIGNED_BYTE,
      pixels,
    );
    gl.uniform1i(this.positionLocation, 0);
    gl.drawArrays(TRIANGLES, 0, 6);
  }

  dispose(): void {
    this.canvas.removeEventListener?.('webglcontextlost', this.onLost);
    this.canvas.removeEventListener?.('webglcontextrestored', this.onRestored);
  }
}
