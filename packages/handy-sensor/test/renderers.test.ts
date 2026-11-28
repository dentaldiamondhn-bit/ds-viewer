import test from 'node:test';
import assert from 'node:assert/strict';

import { CanvasRenderer } from '../src/render/CanvasRenderer.ts';
import { WebGlRenderer } from '../src/render/WebGlRenderer.ts';
import type { PreviewTransform } from '../src/render/preview.ts';

interface ImageDataLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

class FakeCanvas2D {
  width = 4;
  height = 4;
  uploaded: Uint8ClampedArray | undefined;
  readonly listeners = new Map<string, Set<() => void>>();

  getContext(kind: string) {
    if (kind !== '2d') return null;
    return {
      createImageData: (width: number, height: number): ImageDataLike => ({
        data: new Uint8ClampedArray(width * height * 4),
        width,
        height,
      }),
      putImageData: (image: ImageDataLike) => {
        this.uploaded = Uint8ClampedArray.from(image.data);
      },
    };
  }

  addEventListener(type: string, listener: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

class StrictCanvas2D {
  width = 2;
  height = 2;
  readonly created: ImageDataLike[] = [];
  uploaded: Uint8ClampedArray | undefined;

  getContext(kind: string) {
    if (kind !== '2d') return null;
    return {
      createImageData: (width: number, height: number): ImageDataLike => {
        const image = { data: new Uint8ClampedArray(width * height * 4), width, height };
        this.created.push(image);
        return image;
      },
      putImageData: (image: ImageDataLike, dx: number, dy: number) => {
        if (!this.created.includes(image)) {
          throw new TypeError(
            "Failed to execute 'putImageData': parameter 1 is not of type 'ImageData'.",
          );
        }
        assert.equal(dx, 0);
        assert.equal(dy, 0);
        this.uploaded = Uint8ClampedArray.from(image.data);
      },
    };
  }
}

class FakeGl {
  uploaded: Uint8ClampedArray | undefined;
  draws = 0;

  createShader() { return {}; }
  shaderSource() {}
  compileShader() {}
  createProgram() { return {}; }
  attachShader() {}
  linkProgram() {}
  useProgram() {}
  createBuffer() { return {}; }
  bindBuffer() {}
  bufferData() {}
  createTexture() { return {}; }
  bindTexture() {}
  texParameteri() {}
  viewport() {}
  getUniformLocation() { return {}; }
  uniform1i() {}
  uniform2f() {}
  drawArrays() { this.draws += 1; }
  texImage2D(
    _target: number,
    _level: number,
    _internalFormat: number,
    _width: number,
    _height: number,
    _border: number,
    _format: number,
    _type: number,
    pixels: Uint8ClampedArray,
  ) {
    this.uploaded = Uint8ClampedArray.from(pixels);
  }
}

class FakeCanvasGl {
  width = 4;
  height = 4;
  gl: FakeGl | null;
  readonly listeners = new Map<string, Set<() => void>>();
  fallbackUploaded: Uint8ClampedArray | undefined;

  constructor(gl: FakeGl | null) {
    this.gl = gl;
  }

  getContext(kind: string) {
    if (kind === 'webgl2') return this.gl;
    if (kind === '2d') {
      return {
        createImageData: (width: number, height: number): ImageDataLike => ({
          data: new Uint8ClampedArray(width * height * 4),
          width,
          height,
        }),
        putImageData: (image: ImageDataLike) => {
          this.fallbackUploaded = Uint8ClampedArray.from(image.data);
        },
      };
    }
    return null;
  }

  addEventListener(type: string, listener: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

const luma = Uint8Array.of(10, 20, 30, 40);
const transform: PreviewTransform = { zoom: 2, panX: 0, panY: 0 };

test('CanvasRenderer uploads an opaque grayscale RGBA buffer', () => {
  const canvas = new FakeCanvas2D();
  const renderer = new CanvasRenderer(canvas, { width: 2, height: 2 });
  renderer.render(luma, transform);

  assert.ok(canvas.uploaded);
  assert.equal(canvas.uploaded.length, 4 * 4 * 4);
  for (let index = 0; index < canvas.uploaded.length; index += 4) {
    assert.equal(canvas.uploaded[index], canvas.uploaded[index + 1]);
    assert.equal(canvas.uploaded[index], canvas.uploaded[index + 2]);
    assert.equal(canvas.uploaded[index + 3], 255);
  }
});

test('CanvasRenderer uploads ImageData created by the 2D context', () => {
  const canvas = new StrictCanvas2D();
  new CanvasRenderer(canvas, { width: 2, height: 2 }).render(luma, transform);

  assert.equal(canvas.created.length, 1);
  assert.ok(canvas.uploaded);
  assert.deepEqual(Array.from(canvas.uploaded!), Array.from(canvas.created[0].data));
});

test('Canvas and WebGL renderers produce identical grayscale buffers', () => {
  const canvas2d = new FakeCanvas2D();
  const gl = new FakeGl();
  const canvasGl = new FakeCanvasGl(gl);

  new CanvasRenderer(canvas2d, { width: 2, height: 2 }).render(luma, transform);
  new WebGlRenderer(canvasGl, { width: 2, height: 2 }, canvas2d).render(luma, transform);

  assert.ok(canvas2d.uploaded);
  assert.ok(gl.uploaded);
  assert.deepEqual(Array.from(gl.uploaded), Array.from(canvas2d.uploaded));
  assert.equal(gl.draws, 1);
});

test('WebGlRenderer falls back to canvas after context loss', () => {
  const gl = new FakeGl();
  const canvas = new FakeCanvasGl(gl);
  const renderer = new WebGlRenderer(canvas, { width: 2, height: 2 }, canvas);

  renderer.render(luma, transform);
  assert.equal(renderer.usingFallback, false);

  canvas.emit('webglcontextlost');
  assert.equal(renderer.usingFallback, true);
  renderer.render(luma, transform);

  assert.ok(canvas.fallbackUploaded);
  assert.deepEqual(Array.from(canvas.fallbackUploaded), Array.from(gl.uploaded!));
});

test('WebGlRenderer uses canvas immediately when WebGL2 is unavailable', () => {
  const canvas = new FakeCanvasGl(null);
  const renderer = new WebGlRenderer(canvas, { width: 2, height: 2 }, canvas);
  renderer.render(luma, transform);

  assert.equal(renderer.usingFallback, true);
  assert.ok(canvas.fallbackUploaded);
});
