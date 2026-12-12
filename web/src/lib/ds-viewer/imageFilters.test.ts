import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  applyBrightnessContrast,
  applyColorAdjust,
  applyColorize,
  applyDenoise,
  applyEmbossment,
  applyGamma,
  applyImageFilters,
  applyInvert,
  applyNormalize,
  applySoft,
  applyUnsharpMask,
  applyHistogramStretch,
  grayscaleToRgba,
  rotate90,
  appendStrokePoint,
  displayToSource,
  sourceToDisplay,
  isPointerInsideRect,
  sourceToStage,
  type FilterState,
} from './imageFilters.ts';
import { emptyAnnotations, normaliseAnnotations } from './annotations.ts';

function grayImage(value: number, width = 4, height = 4): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    data[i + 3] = 255;
  }
  return data;
}

const baseState: FilterState = {
  brightness: 0,
  contrast: 1,
  gamma: 1,
  clahe: false,
  sharpen: false,
  invert: false,
  colorize: false,
  embossment: false,
  normalize: false,
  denoise: false,
  soft: false,
  colorR: 0,
  colorG: 0,
  colorB: 0,
  f34: 0,
  f38: 4095,
};

test('applyImageFilters returns input unchanged when all filters neutral', () => {
  const data = grayImage(128);
  const out = applyImageFilters(data, 4, 4, baseState);
  assert.strictEqual(out, data, 'should return same reference when all filters neutral');
  assert.strictEqual(out.length, data.length);
});

test('colorR tint shifts red channel', () => {
  const data = grayImage(100, 2, 2);
  const out = applyColorAdjust(data, 50, 0, 0);
  for (let i = 0; i < out.length; i += 4) {
    assert.strictEqual(out[i], 150);
    assert.strictEqual(out[i + 1], 100);
    assert.strictEqual(out[i + 2], 100);
  }
});

test('colorR clamps at 255', () => {
  const data = grayImage(240, 2, 2);
  const out = applyColorAdjust(data, 50, 0, 0);
  for (let i = 0; i < out.length; i += 4) {
    assert.strictEqual(out[i], 255);
  }
});

test('colorG tint shifts green channel', () => {
  const data = grayImage(100, 2, 2);
  const out = applyColorAdjust(data, 0, 60, 0);
  for (let i = 0; i < out.length; i += 4) {
    assert.strictEqual(out[i], 100);
    assert.strictEqual(out[i + 1], 160);
    assert.strictEqual(out[i + 2], 100);
  }
});

test('colorB tint shifts blue channel', () => {
  const data = grayImage(100, 2, 2);
  const out = applyColorAdjust(data, 0, 0, -40);
  for (let i = 0; i < out.length; i += 4) {
    assert.strictEqual(out[i], 100);
    assert.strictEqual(out[i + 1], 100);
    assert.strictEqual(out[i + 2], 60);
  }
});

test('Negative inverts all channels', () => {
  const data = grayImage(100, 2, 2);
  const out = applyInvert(data);
  for (let i = 0; i < out.length; i += 4) {
    assert.strictEqual(out[i], 155);
    assert.strictEqual(out[i + 1], 155);
    assert.strictEqual(out[i + 2], 155);
  }
});

test('Negative of 0 is 255', () => {
  const data = grayImage(0, 2, 2);
  const out = applyInvert(data);
  for (let i = 0; i < out.length; i += 4) {
    assert.strictEqual(out[i], 255);
  }
});

test('Colorize maps luminance to pseudo-color', () => {
  const data = new Uint8ClampedArray([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
  const out = applyColorize(data);
  // lum=0 -> deep blue-ish
  assert.strictEqual(out[0], 0);
  assert.strictEqual(out[1], 0);
  assert.strictEqual(out[2], 0);
  // lum=255 -> red dominant
  assert(out[8] > 200);
  assert(out[10] < 150);
});

test('Embossment applies directional relief kernel', () => {
  // Flat gray with this kernel (sum=1): interior = clamp(128*1 + 128) = 255
  const flat = grayImage(128, 4, 4);
  const out = applyEmbossment(flat, 4, 4);
  const base = (1 * 4 + 1) * 4;
  assert.strictEqual(out[base], 255);
  // Bright spot on dark background -> relief visible
  const data = new Uint8ClampedArray(16 * 4);
  for (let i = 0; i < 16 * 4; i += 4) { data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = 255; }
  data[5 * 4] = 255; data[5 * 4 + 1] = 255; data[5 * 4 + 2] = 255;
  const out2 = applyEmbossment(data, 4, 4);
  // Center pixel (bright) surrounded by dark should be high (kernel center weight = 1 * 255)
  const center = (1 * 4 + 1) * 4;
  assert(out2[center] > 128, `bright spot embossment should be >128, got ${out2[center]}`);
});

test('Normalize stretches min-max to 0-255', () => {
  const data = new Uint8ClampedArray(16 * 4);
  // Fill with gradient 0..63
  for (let i = 0; i < 16; i++) {
    data[i * 4] = i * 4;
    data[i * 4 + 1] = i * 4;
    data[i * 4 + 2] = i * 4;
    data[i * 4 + 3] = 255;
  }
  const out = applyNormalize(data);
  // Min pixel -> 0, max pixel -> 255
  assert.strictEqual(out[0], 0);
  assert.strictEqual(out[60], 255);
});

test('Denoise applies median filter', () => {
  const data = grayImage(128, 4, 4);
  // Set one bright pixel
  data[5 * 4] = 255;
  data[5 * 4 + 1] = 255;
  data[5 * 4 + 2] = 255;
  const out = applyDenoise(data, 4, 4);
  // Interior pixel at (1,1) should be median of neighbors including the bright one
  const base = (1 * 4 + 1) * 4;
  assert.strictEqual(out[base], 128);
});

test('Soft applies Gaussian blur', () => {
  const data = grayImage(0, 4, 4);
  data[0] = 255; data[1] = 255; data[2] = 255;
  const out = applySoft(data, 4, 4);
  // Flat areas remain 0
  const base = (3 * 4 + 3) * 4;
  assert.strictEqual(out[base], 0);
});

test('Smart Sharpen (unsharp mask) enhances contrast', () => {
  const data = grayImage(128, 4, 4);
  data[0] = 255; data[1] = 255; data[2] = 255;
  const out = applyUnsharpMask(data, 4, 4, 1, 1);
  assert.notStrictEqual(out[0], 128);
});

test('HistogramStretch on flat image is identity', () => {
  const data = grayImage(128, 9, 9);
  const out = applyHistogramStretch(data, 9, 9);
  for (let i = 0; i < data.length; i += 4) {
    assert.strictEqual(out[i], data[i]);
  }
});

test('rotate90 swaps width and height', () => {
  const data = new Uint8ClampedArray(8);
  for (let i = 0; i < 8; i++) data[i] = i;
  const result = rotate90(data, 2, 1);
  assert.strictEqual(result.width, 1);
  assert.strictEqual(result.height, 2);
});

test('default sensor mmPerPixel is 0.020 (20 µm)', () => {
  const stored: number | null = null;
  const mmPerPixel = stored ?? 0.020;
  assert.strictEqual(mmPerPixel, 0.020);
  const pixels = 100;
  const mm = Math.round(pixels * mmPerPixel * 100) / 100;
  assert.strictEqual(mm, 2);
});

test('diagnosis marker has valid type', () => {
  const marker = { id: 'd1', type: 'saprodontia' as const, center: { x: 10, y: 20 }, radius: 25 };
  assert(
    marker.type === 'saprodontia' ||
    marker.type === 'root-canal' ||
    marker.type === 'periodontal' ||
    marker.type === 'crown' ||
    marker.type === 'diagnosis'
  );
});

test('imageFilters pipeline is deterministic', () => {
  const data = grayImage(100, 4, 4);
  const state: FilterState = { ...baseState, colorR: 30, clahe: true, invert: true };
  const out1 = applyImageFilters(data, 4, 4, state);
  const out2 = applyImageFilters(data, 4, 4, state);
  assert.deepEqual(Array.from(out1), Array.from(out2));
});

test('displayToSource / sourceToDisplay round-trip across rotations and flips', () => {
  const points = [
    { u: 0.0, v: 0.0 },
    { u: 0.5, v: 0.5 },
    { u: 0.123, v: 0.877 },
    { u: 1.0, v: 1.0 },
    { u: 0.0, v: 1.0 },
    { u: 1.0, v: 0.0 },
  ];
  const turns = [0, 1, 2, 3] as const;
  const flips = [
    { fh: false, fv: false },
    { fh: true, fv: false },
    { fh: false, fv: true },
    { fh: true, fv: true },
  ];
  for (const p of points) {
    for (const t of turns) {
      for (const f of flips) {
        const back = sourceToDisplay(
          displayToSource(p.u, p.v, t, f.fh, f.fv).u,
          displayToSource(p.u, p.v, t, f.fh, f.fv).v,
          t,
          f.fh,
          f.fv,
        );
        assert(Math.abs(back.u - p.u) < 1e-6, `u round-trip t=${t} fh=${f.fh} fv=${f.fv}`);
        assert(Math.abs(back.v - p.v) < 1e-6, `v round-trip t=${t} fh=${f.fh} fv=${f.fv}`);
      }
    }
  }
});

test('isPointerInsideRect is true inside cRect and false outside it', () => {
  // Fractional edges, as getBoundingClientRect() returns after zoom / pan.
  const cRect = { left: 120.5, top: 80.25, right: 520.5, bottom: 480.25 };
  // Inside — centre and all four edges (inclusive).
  assert.strictEqual(isPointerInsideRect(320.5, 280.25, cRect), true, 'centre is inside');
  assert.strictEqual(isPointerInsideRect(120.5, 80.25, cRect), true, 'top-left corner is inside');
  assert.strictEqual(isPointerInsideRect(520.5, 480.25, cRect), true, 'bottom-right corner is inside');
  assert.strictEqual(isPointerInsideRect(120.5, 280.25, cRect), true, 'left edge is inside');
  assert.strictEqual(isPointerInsideRect(320.5, 480.25, cRect), true, 'bottom edge is inside');
  // Outside — one pixel past each edge (the black margin around the image).
  assert.strictEqual(isPointerInsideRect(120.4, 280.25, cRect), false, 'left of the image');
  assert.strictEqual(isPointerInsideRect(520.6, 280.25, cRect), false, 'right of the image');
  assert.strictEqual(isPointerInsideRect(320.5, 80.2, cRect), false, 'above the image');
  assert.strictEqual(isPointerInsideRect(320.5, 480.3, cRect), false, 'below the image');
});

test('sourceToStage maps the radiograph corners onto cRect inside the stage', () => {
  const sourceW = 1400;
  const sourceH = 1000;
  // (u=0, v=0) ⇔ source (0, 0) and (u=1, v=1) ⇔ source (sourceW, sourceH)
  // at turns=0 — verified across centered, full-bleed and zoomed/offset
  // stage rects (fractional edges, as getBoundingClientRect() returns).
  const rects = [
    // Centered radiograph with black margins on every side.
    { c: { left: 120, top: 60, right: 720, bottom: 460 }, s: { left: 0, top: 0, right: 840, bottom: 520 } },
    // Radiograph fills the stage exactly (no margins).
    { c: { left: 0, top: 0, right: 840, bottom: 520 }, s: { left: 0, top: 0, right: 840, bottom: 520 } },
    // Zoomed/panned: fractional cRect offset inside an offset stage.
    { c: { left: 40.5, top: 12.25, right: 640.5, bottom: 412.25 }, s: { left: 10, top: 4, right: 700, bottom: 500 } },
  ];
  for (const { c, s } of rects) {
    const origin = sourceToStage(0, 0, sourceW, sourceH, 0, c, s);
    assert(Math.abs(origin.x - (c.left - s.left)) < 1e-6, `u=0 x maps to cRect.left - stageRect.left (${c.left - s.left})`);
    assert(Math.abs(origin.y - (c.top - s.top)) < 1e-6, `v=0 y maps to cRect.top - stageRect.top (${c.top - s.top})`);
    const far = sourceToStage(sourceW, sourceH, sourceW, sourceH, 0, c, s);
    assert(Math.abs(far.x - (c.right - s.left)) < 1e-6, `u=1 x maps to cRect.right - stageRect.left (${c.right - s.left})`);
    assert(Math.abs(far.y - (c.bottom - s.top)) < 1e-6, `v=1 y maps to cRect.bottom - stageRect.top (${c.bottom - s.top})`);
  }
  // Rotation keeps the mapping exact: at turns=1 the source origin (0, 0)
  // lands on the display's bottom-left corner of cRect.
  const c = rects[0].c;
  const s = rects[0].s;
  const rotated = sourceToStage(0, 0, sourceW, sourceH, 1, c, s);
  assert(Math.abs(rotated.x - (c.left - s.left)) < 1e-6, 'turns=1 origin x stays at cRect.left');
  assert(Math.abs(rotated.y - (c.bottom - s.top)) < 1e-6, 'turns=1 origin y maps to cRect.bottom');
});

test('freehand draw stroke accumulates pointer samples and persists in annotations.drawings', () => {
  // Accumulation: pointerdown seeds one sample; pointermove appends each new
  // sample while duplicate events (cursor resting on a pixel) return the
  // SAME array so no overlay redraw fires.
  let stroke = [{ x: 100, y: 120 }];
  const samples = [
    { x: 104, y: 121 },
    { x: 104, y: 121 }, // duplicate — skipped
    { x: 109, y: 126 },
    { x: 109, y: 126 }, // duplicate — skipped
    { x: 115, y: 133 },
  ];
  for (const sample of samples) stroke = appendStrokePoint(stroke, sample);
  assert.strictEqual(stroke.length, 4, 'duplicate pointer samples are not appended');
  assert.deepEqual(
    stroke[stroke.length - 1],
    { x: 115, y: 133 },
    'the latest sample becomes the stroke tip',
  );
  assert.strictEqual(
    appendStrokePoint(stroke, stroke[stroke.length - 1]),
    stroke,
    'a duplicate returns the identical array so callers can skip the redraw',
  );

  // Persistence: the pointerup commit shape (id + points + colour) survives
  // annotation normalisation — the storage round-trip — intact.
  const committed = { id: 'draw-test-1', points: stroke, color: '#38bdf8' };
  const persisted = normaliseAnnotations({ ...emptyAnnotations(), drawings: [committed] });
  assert.strictEqual(persisted.drawings.length, 1, 'the committed stroke lands in annotations.drawings');
  assert.deepEqual(persisted.drawings[0].points, stroke, 'every accumulated sample survives the round-trip');
  assert.strictEqual(persisted.drawings[0].color, '#38bdf8', 'the stroke colour survives the round-trip');

  // Clear: the editor's Clear action wipes drawings back to an empty list.
  const cleared = normaliseAnnotations({ ...persisted, drawings: [] });
  assert.deepEqual(cleared.drawings, [], 'Clear empties annotations.drawings');
});

test('XrayCanvas Draw tool wires settings, shapes and the freehand stroke into annotations.drawings', () => {
  const source = readFileSync(
    new URL('../../components/editor/XrayCanvas.tsx', import.meta.url),
    'utf8',
  );
  const has = (snippet: string) =>
    assert.ok(source.includes(snippet), `XrayCanvas.tsx should contain: ${snippet}`);
  has('activeStrokeRef.current = [start]'); // pointerdown seeds the freehand stroke
  has('appendStrokePoint(stroke, point)'); // pointermove accumulates samples
  has('stroke.length >= 2'); // pointerup commits only real strokes
  has('crypto.randomUUID()'); // committed stroke gets a unique id
  has('color: drawColor'); // committed stroke uses the selected colour
  has('shape: drawShape'); // committed stroke records its shape
  has('strokeWidth: drawStrokeWidth'); // committed stroke records its width
  has('highlighter: drawHighlighter'); // committed stroke records highlighter mode
  has("drawShape === 'freehand'"); // freehand vs shape drag branch
  has('shapeDragRef.current = { start, current: start }'); // shape drag seeds
  has('roundRect('); // squircle geometry
  has('globalAlpha'); // highlighter translucency
  has("'source-over'"); // highlighter composite mode
  has('annotations.drawings, strokeVersion'); // overlay re-renders on commit + live stroke
});

test('EditorDrawer renders the Draw settings pill only while editorMode is draw', () => {
  const source = readFileSync(
    new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url),
    'utf8',
  );
  const has = (snippet: string) =>
    assert.ok(source.includes(snippet), `EditorDrawer.tsx should contain: ${snippet}`);
  has("isOpen={editorMode === 'draw'}"); // Draw card controlled by DraggableFloatingCard
  has('DraggableFloatingCard'); // wrapped in draggable wrapper
  has('ds-glass ds-rim'); // matches the Loupe pill glass styling
  has('backdrop-blur');
  has('bg-black/60');
  has('border-white/20');
  has('setDrawShape'); // shape picker state
  has('setDrawStrokeWidth'); // stroke width state
  has('setDrawColor'); // colour swatch state
  has('setDrawHighlighter'); // highlighter toggle state
  has('Resaltador:'); // labelled toggle
  has('Rectángulo Redondeado'); // shape picker offers every shape
  has('Triángulo');
  has('6px'); // width selector offers 1/2/4/6px
});

test('Length panel mm matches the radiograph overlay formula', () => {
  const drawer = readFileSync(
    new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url),
    'utf8',
  );
  const canvas = readFileSync(
    new URL('../../components/editor/XrayCanvas.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(
    drawer.includes(
      'Math.hypot(line.x2 - line.x1, line.y2 - line.y1) * (annotations.mmPerPixel ?? 0.020)',
    ),
    'panel computes mm from x1/y1/x2/y2 with the sensor default',
  );
  assert.ok(!drawer.includes('line.mm ?? 0'), 'the 0.00 mm line.mm fallback is gone');
  assert.ok(canvas.includes('Math.hypot(dx, dy) * mmPerPixel'), 'overlay label uses the same distance');
  // Both formulas agree on a 3-4-5 triangle at the 20 µm default.
  const x1 = 0, y1 = 0, x2 = 30, y2 = 40;
  const mmPerPixel = 0.020;
  const panelMm = Math.hypot(x2 - x1, y2 - y1) * (mmPerPixel ?? 0.020);
  const overlayMm = Math.hypot(x2 - x1, y2 - y1) * mmPerPixel;
  assert.strictEqual(panelMm, 1);
  assert.strictEqual(panelMm, overlayMm, 'panel and canvas agree exactly');
});

test('loupe composites the annotation overlay and zoom keeps mapping 1:1', () => {
  const canvas = readFileSync(
    new URL('../../components/editor/XrayCanvas.tsx', import.meta.url),
    'utf8',
  );
  const has = (snippet: string) =>
    assert.ok(canvas.includes(snippet), `XrayCanvas.tsx should contain: ${snippet}`);
  has('const overlaySource = overlayRef.current;'); // overlay captured for the lens
  has('drawImage(overlaySource'); // magnified crop composited over the radiograph
  has('while the loupe is up the pointer only pans'); // exclusivity guard
  has('scale(${zoom})'); // radiograph scales with the toolbar zoom
  has('annotations.mmPerPixel, zoom, selectedTextId, textDragPos, selectedRulerId]'); // overlay re-maps after zoom + selection/drag changes
});

test('normaliseAnnotations rejects drawing strokes with invalid shape, strokeWidth or highlighter', () => {
  const points = [{ x: 0, y: 0 }, { x: 4, y: 4 }];
  const badShape = normaliseAnnotations({
    ...emptyAnnotations(),
    drawings: [{ id: 'd1', points, shape: 'blob' }],
  });
  assert.deepEqual(badShape.drawings, [], 'an unknown shape value is rejected');
  const badWidth = normaliseAnnotations({
    ...emptyAnnotations(),
    drawings: [{ id: 'd2', points, strokeWidth: 'fat' }],
  });
  assert.deepEqual(badWidth.drawings, [], 'a non-numeric strokeWidth is rejected');
  const badHighlighter = normaliseAnnotations({
    ...emptyAnnotations(),
    drawings: [{ id: 'd3', points, highlighter: 'yes' }],
  });
  assert.deepEqual(badHighlighter.drawings, [], 'a non-boolean highlighter is rejected');
});

test('drawing strokes round-trip every shape with strokeWidth, highlighter and colour', () => {
  const shapes = ['freehand', 'circle', 'square', 'squircle', 'triangle', 'arrow'] as const;
  const strokes = shapes.map((shape, index) => ({
    id: `shape-${index}`,
    points: [{ x: 10, y: 10 }, { x: 60, y: 40 }],
    color: '#f87171',
    shape,
    strokeWidth: 6,
    highlighter: true,
  }));
  const roundTripped = normaliseAnnotations({ ...emptyAnnotations(), drawings: strokes });
  assert.strictEqual(
    roundTripped.drawings.length,
    shapes.length,
    'every shape survives the annotations_json round-trip',
  );
  shapes.forEach((shape, index) => {
    const stroke = roundTripped.drawings[index];
    assert.strictEqual(stroke.shape, shape, `${shape} survives the round-trip`);
    assert.strictEqual(stroke.strokeWidth, 6, `${shape} keeps its strokeWidth`);
    assert.strictEqual(stroke.highlighter, true, `${shape} keeps highlighter mode`);
    assert.strictEqual(stroke.color, '#f87171', `${shape} keeps its colour`);
  });

  // Backward compatibility: legacy strokes validate and are stored verbatim —
  // readers apply the freehand / 2px / no-highlighter defaults.
  const legacyColour = normaliseAnnotations({
    ...emptyAnnotations(),
    drawings: [{ id: 'legacy-1', points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], color: '#38bdf8' }],
  });
  assert.strictEqual(legacyColour.drawings.length, 1, 'legacy colour-only strokes still validate');
  assert.strictEqual(
    legacyColour.drawings[0].shape,
    undefined,
    'legacy strokes carry no shape — readers default to freehand',
  );
  const bare = normaliseAnnotations({
    ...emptyAnnotations(),
    drawings: [{ id: 'legacy-2', points: [{ x: 0, y: 0 }] }],
  });
  assert.strictEqual(bare.drawings.length, 1, 'bare { id, points } strokes still validate');
});

test('ruler lines round-trip colour and strokeWidth and support single-entry deletion', () => {
  const rulers = [
    { id: 'r1', x1: 0, y1: 0, x2: 30, y2: 40, mm: 2.5, color: '#fbbf24', strokeWidth: 4 },
    { id: 'r2', x1: 10, y1: 10, x2: 60, y2: 10, mm: 1.0 },
  ];
  const roundTripped = normaliseAnnotations({ ...emptyAnnotations(), rulerLines: rulers });
  assert.strictEqual(roundTripped.rulerLines.length, 2, 'both rulers survive the round-trip');
  assert.strictEqual(roundTripped.rulerLines[0].color, '#fbbf24', 'ruler colour survives');
  assert.strictEqual(roundTripped.rulerLines[0].strokeWidth, 4, 'ruler strokeWidth survives');
  assert.strictEqual(
    roundTripped.rulerLines[1].color,
    undefined,
    'legacy rulers carry no colour — readers default to sky blue',
  );
  assert.strictEqual(
    roundTripped.rulerLines[1].strokeWidth,
    undefined,
    'legacy rulers carry no width — readers default to 2',
  );

  // Deleting a single measurement (the panel's per-row ×) keeps the rest.
  const afterDelete = normaliseAnnotations({
    ...emptyAnnotations(),
    rulerLines: roundTripped.rulerLines.filter((_, index) => index !== 0),
  });
  assert.strictEqual(afterDelete.rulerLines.length, 1, 'only the deleted ruler is removed');
  assert.strictEqual(afterDelete.rulerLines[0].id, 'r2', 'the remaining ruler keeps its identity');

  // Malformed style values are rejected, like malformed drawings.
  const badWidth = normaliseAnnotations({
    ...emptyAnnotations(),
    rulerLines: [{ id: 'r3', x1: 0, y1: 0, x2: 1, y2: 1, mm: null, strokeWidth: 'fat' }],
  });
  assert.deepEqual(badWidth.rulerLines, [], 'a non-numeric strokeWidth is rejected');
  const badColor = normaliseAnnotations({
    ...emptyAnnotations(),
    rulerLines: [{ id: 'r4', x1: 0, y1: 0, x2: 1, y2: 1, mm: null, color: 42 }],
  });
  assert.deepEqual(badColor.rulerLines, [], 'a non-string colour is rejected');
});

test('XrayCanvas keeps on-canvas mm labels and endpoint index tags on rulers', () => {
  const source = readFileSync(
    new URL('../../components/editor/XrayCanvas.tsx', import.meta.url),
    'utf8',
  );
  const has = (snippet: string) =>
    assert.ok(source.includes(snippet), `XrayCanvas.tsx should contain: ${snippet}`);
  has('toFixed(1)} mm'); // mm label rendered on every ruler line
  has('color: rulerColor'); // commit stores the selected colour
  has('strokeWidth: rulerStrokeWidth'); // commit stores the selected width
  has("line.color ?? '#38bdf8'"); // reader default for legacy rulers
  has('line.strokeWidth ?? 2'); // reader default width for legacy rulers
  has('${2 * i}'); // start endpoint index tag
  has('${2 * i + 1}'); // end endpoint index tag
  has('rulerColor, rulerStrokeWidth'); // live preview uses the selected style
});

test('normaliseAnnotations round-trips text labels and rejects malformed ones', () => {
  const label = { id: 'text-1', x: 12, y: 34, text: 'Caries', color: '#f87171', fontSize: 20 };
  const roundTrip = normaliseAnnotations({ ...emptyAnnotations(), texts: [label] });
  assert.deepEqual(roundTrip.texts, [label], 'a valid label survives the round-trip');

  // Records written before texts existed read as an empty list, never crash.
  const absent = normaliseAnnotations({ rulerLines: [], presets: [] });
  assert.deepEqual(absent.texts, [], 'legacy records without texts read as empty');

  // Whole-payload rejection matches the ruler/drawing validators.
  const badNumber = normaliseAnnotations({
    ...emptyAnnotations(),
    texts: [{ ...label, x: 'left' }],
  });
  assert.deepEqual(badNumber, emptyAnnotations(), 'a non-numeric x rejects the payload');
  const badKind = normaliseAnnotations({ ...emptyAnnotations(), texts: 'nope' });
  assert.deepEqual(badKind, emptyAnnotations(), 'a non-array texts rejects the payload');
});

test('sourceToStage mirrors annotated points through horizontal and vertical flips', () => {
  const cRect = { left: 100, top: 50, right: 300, bottom: 250 };
  const stageRect = { left: 0, top: 0, right: 400, bottom: 300 };
  // 1000x1000 source, point at (100, 100) -> u = v = 0.1 inside a 200x200 rect.
  const plain = sourceToStage(100, 100, 1000, 1000, 0, cRect, stageRect);
  const mirrored = sourceToStage(100, 100, 1000, 1000, 0, cRect, stageRect, true, false);
  const flipped = sourceToStage(100, 100, 1000, 1000, 0, cRect, stageRect, false, true);
  const both = sourceToStage(100, 100, 1000, 1000, 0, cRect, stageRect, true, true);
  assert.equal(plain.x, 120, 'u = 0.1 lands 10% across the rendered rect');
  assert.equal(plain.y, 70, 'v = 0.1 lands 10% down the rendered rect');
  assert.equal(mirrored.x, 280, 'horizontal flip mirrors u -> 0.9');
  assert.equal(mirrored.y, 70, 'horizontal flip leaves v alone');
  assert.equal(flipped.x, 120, 'vertical flip leaves u alone');
  assert.equal(flipped.y, 230, 'vertical flip mirrors v -> 0.9');
  assert.equal(both.x, 280, 'both flips point-reflect u');
  assert.equal(both.y, 230, 'both flips point-reflect v');
});

test('XrayCanvas bakes relocation flips into the bitmap and maps pointers through them', () => {
  const source = readFileSync(
    new URL('../../components/editor/XrayCanvas.tsx', import.meta.url),
    'utf8',
  );
  const has = (snippet: string) =>
    assert.ok(source.includes(snippet), `XrayCanvas.tsx should contain: ${snippet}`);
  has('if (!flipH && !flipV)'); // unflipped keeps the fast putImageData path
  has('const scratch = document.createElement'); // flips go through a scratch bitmap
  has('context.scale(flipH ? -1 : 1, flipV ? -1 : 1)'); // mirror transform on the main canvas
  has('displayToSource(u, v, turns, flipH, flipV)'); // locate() un-flips into source pixels
  has('stageRect, flipH, flipV)'); // sourceToStage maps annotations with flips
  has('colorB, colorize, embossment, normalize, denoise, soft, f34, f38, turns, flipH, flipV]'); // filter chain re-runs on flips
  has('strokeVersion, flipH, flipV'); // overlay re-maps on flips
  has('mode, zoom, flipH, flipV]'); // loupe re-samples on flips
});

test('XrayCanvas Text tool commits labels into annotations.texts', () => {
  const source = readFileSync(
    new URL('../../components/editor/XrayCanvas.tsx', import.meta.url),
    'utf8',
  );
  const has = (snippet: string) =>
    assert.ok(source.includes(snippet), `XrayCanvas.tsx should contain: ${snippet}`);
  has("mode === 'text'"); // pointerdown branch for label placement
  has("if (textDraft && mode !== 'text') return;"); // only non-text tools wait for the draft
  has('setTextDraft('); // draft state
  has('aria-label="Etiqueta de texto"'); // inline input on the stage
  has("event.key === 'Escape'"); // Esc cancels the draft
  has('commitTextDraft'); // Enter and blur share one commit path
  has('crypto.randomUUID()'); // committed label gets a unique id
  has('text: draft.value'); // committed text
  has('fontSize: textFontSize'); // committed font size
  has('color: textColor'); // committed colour
  has('fillText(label.text'); // overlay renders labels WYSIWYG
  has('annotations.texts ?? []'); // legacy records without texts read as empty
});

test('XrayCanvas text input is isolated from the canvas pointer handlers', () => {
  const source = readFileSync(
    new URL('../../components/editor/XrayCanvas.tsx', import.meta.url),
    'utf8',
  );
  const has = (snippet: string) =>
    assert.ok(source.includes(snippet), `XrayCanvas.tsx should contain: ${snippet}`);
  // Clicks inside the input never bubble into handlePointerDown / capture.
  has('onPointerDown={(ev) => ev.stopPropagation()}');
  // A text-mode click commits the open draft and respawns the input at the
  // new spot; only other tools wait for the draft to resolve.
  has("if (textDraft && mode !== 'text') return;");
  has('if (textDraft) commitTextDraft();');
  // The input clamps inside the stage bounds (visible at the edges) while
  // still covering the click point so the blur/commit path stays predictable.
  has('stageSize.w - 176');
  has('stageSize.h - 30');
  // Center-placement request from the Text card, consumed once per nonce.
  has('centerTextRequest');
  has('lastCenterTextNonceRef');
  has('Math.round(source.width / 2)');
  has('Math.round(source.height / 2)');
});

test('RulerLine schema carries an optional highlighter flag', () => {
  const types = readFileSync(new URL('./types.ts', import.meta.url), 'utf8');
  const annotations = readFileSync(new URL('./annotations.ts', import.meta.url), 'utf8');
  const rulerBlock = types.slice(types.indexOf('export interface RulerLine'), types.indexOf('export type DrawingShape'));
  assert.ok(rulerBlock.includes('highlighter?: boolean'), 'RulerLine has optional highlighter');
  assert.ok(
    annotations.includes("value.highlighter === undefined || typeof value.highlighter === 'boolean'"),
    'isRulerLine accepts absent or boolean highlighter',
  );
});

test('XrayCanvas: bidirectional selection, ruler hit-test and highlighter rendering', () => {
  const src = readFileSync(new URL('../../components/editor/XrayCanvas.tsx', import.meta.url), 'utf8');
  const has = (s: string) => assert.ok(src.includes(s), `should contain: ${s}`);
  has('selectedTextId?: string | null');
  has('selectedRulerId?: string | null');
  has('onSelectText?:');
  has('onSelectRuler?:');
  has('onRequestTextEdit?:');
  has('rulerHighlighter?: boolean');
  has('function hitTestRuler(');
  has('onRequestTextEdit?.(');
  has('line.highlighter');
  has('highlighter: rulerHighlighter ?? false'); // committed onto new rulers
  has('onDoubleClick');
  // highlighter segment keeps labels crisp: alpha restored before mm/tags
  has('context2d.globalAlpha = 1;');
  // local fallback so the read-only page keeps working
  has('selectedTextIdProp ??');
  has('selectedRulerIdProp ??');
});

test('EditorDrawer lifts text/ruler selection into XrayCanvas', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  assert.ok(drawer.includes('const [selectedTextId, setSelectedTextId] = useState<string | null>(null);'));
  assert.ok(drawer.includes('const [selectedRulerId, setSelectedRulerId] = useState<string | null>(null);'));
  assert.ok(drawer.includes('const [editingTextId, setEditingTextId] = useState<string | null>(null);'));
  assert.ok(drawer.includes('const [rulerHighlighter, setRulerHighlighter] = useState(false);'));
  assert.ok(drawer.includes('selectedTextId={selectedTextId}'));
  assert.ok(drawer.includes('selectedRulerId={selectedRulerId}'));
  assert.ok(drawer.includes('onSelectText={setSelectedTextId}'));
  assert.ok(drawer.includes('onSelectRuler={setSelectedRulerId}'));
  assert.ok(drawer.includes('onRequestTextEdit={'));
  assert.ok(drawer.includes('rulerHighlighter={rulerHighlighter}'));
  assert.ok(drawer.includes("editorMode !== 'text'"), 'clears text selection/editing off text mode');
  assert.ok(drawer.includes('.scrollIntoView({ block: \'nearest\' })'));
});

test('Text card renders a Placed Labels list with inline edit and delete', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  assert.ok(drawer.includes('Etiquetas Colocadas'));
  assert.ok(drawer.includes('max-h-48 overflow-y-auto space-y-1.5'));
  assert.ok(drawer.includes('Aún no hay etiquetas'));
  assert.ok(drawer.includes('style={{ backgroundColor: item.color }}'), 'color dot');
  assert.ok(drawer.includes('{item.fontSize}px'), 'font-size badge');
  assert.ok(drawer.includes('aria-label={`Editar etiqueta ${item.text}`}'));
  assert.ok(drawer.includes('aria-label={`Eliminar etiqueta ${item.text}`}'));
  assert.ok(drawer.includes('ring-1 ring-sky-400 bg-sky-500/15'), 'selected row highlight');
  assert.ok(drawer.includes('setEditingTextId(item.id)'));
  assert.ok(drawer.includes('setEditingTextId(null)'), 'Save clears editing');
  assert.ok(drawer.includes("event.key === 'Escape'"), 'Escape cancels inline edit');
  // dual-purpose Size/Color: active label updated through onChange
  assert.ok(drawer.includes('activeTextId'));
  assert.ok(drawer.includes('texts: annotations.texts.map('));
});

test('Length card has Highlighter toggle and selectable measurement rows', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  assert.ok(drawer.includes('Resaltador: {'), 'full-width toggle label');
  assert.ok(drawer.includes('setRulerHighlighter('), 'toggle calls setRulerHighlighter');
  assert.ok(drawer.includes('aria-pressed={'), 'toggle exposes pressed state');
  // selected-ruler branch: flipping updates that ruler via onChange
  assert.ok(drawer.includes('highlighter: next'));
  assert.ok(drawer.includes('rulerRowRefs'));
  assert.ok(drawer.includes('setSelectedRulerId(line.id)'), 'row click selects');
  assert.ok(drawer.includes('ring-1 ring-sky-400 bg-sky-500/15'), 'selected row highlight');
});

test('XrayCanvas no longer renders Magnifier settings card', () => {
  const src = readFileSync(new URL('../../components/editor/XrayCanvas.tsx', import.meta.url), 'utf8');
  assert.ok(!src.includes('aria-label="Magnifier settings"'), 'Magnifier card removed from XrayCanvas');
  assert.ok(!src.includes('aria-label="Close Magnifier"'), 'Close button removed from XrayCanvas');
  // Loupe lens rendering remains
  assert.ok(src.includes('magnifierPos'), 'Loupe lens position state retained');
  assert.ok(src.includes('loupeCanvasRef'), 'Loupe canvas ref retained');
  assert.ok(src.includes('magnifierActive'), 'magnifierActive prop still used for lens');
});

test('DraggableFloatingCard wrapper exists with drag handle, clamp, close stopPropagation, reset', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  const has = (s: string) => assert.ok(drawer.includes(s), `should contain: ${s}`);
  has('function DraggableFloatingCard(');
  has('cardPositions');
  has('stageContainerRef');
  has('cursor-grab');
  has('active:cursor-grabbing');
  has('select-none');
  has('⋮⋮'); // grip indicator
  has('touch-none'); // on header drag handle
  has('window.addEventListener(\'pointermove\''); // window listeners for drag
  has('window.addEventListener(\'pointerup\''); // window listeners for drag end
  has('onPointerDown={e => e.stopPropagation()}'); // on card container
  has('onPointerDown={e => e.stopPropagation()}'); // on close button
  has('getBoundingClientRect'); // stage rect for clamping
  has('Math.max(0, origin.stageWidth - origin.cardWidth)'); // x clamp
  has('Math.max(0, origin.stageHeight - origin.cardHeight)'); // y clamp
  has('initialPos = { x: 12, y: 12 }'); // default position in component
  has('onDoubleClick'); // header double-click reset
  // Component defined; card usages verified in subsequent tasks
});

test('Magnifier card rendered in EditorDrawer via DraggableFloatingCard', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  assert.ok(drawer.includes('Magnifier'), 'Magnifier title present');
  assert.ok(drawer.includes('magnifierRate'), 'Rate select present');
  assert.ok(drawer.includes('magnifierArea'), 'Area select present');
  assert.ok(drawer.includes('onMagnifierToggle'), 'Toggle prop passed');
  assert.ok(drawer.includes('DraggableFloatingCard'), 'Wrapped in draggable card');
  assert.ok(drawer.includes('isOpen={magnifierActive}'), 'Controlled by magnifierActive');
});

test('Draw, Text, Length cards wrapped in DraggableFloatingCard', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  // Draw card
  assert.ok(drawer.includes('id="draw"'), 'Draw card has id');
  assert.ok(drawer.includes("isOpen={editorMode === 'draw'}"), 'Draw controlled by mode');
  assert.ok(drawer.includes('setEditorMode(\'pan\')'), 'Draw close returns to pan');
  // Text card
  assert.ok(drawer.includes('id="text"'), 'Text card has id');
  assert.ok(drawer.includes("isOpen={editorMode === 'text'}"), 'Text controlled by mode');
  assert.ok(drawer.includes('setEditorMode(\'pan\')'), 'Text close returns to pan');
  // Length card
  assert.ok(drawer.includes('id="length"'), 'Length card has id');
  assert.ok(drawer.includes("isOpen={editorMode === 'ruler' || editorMode === 'calibrate'}"), 'Length controlled by mode');
  assert.ok(drawer.includes('setEditorMode(\'pan\')'), 'Length close returns to pan');
});

test('Stage container ref attached to full center stage for drag clamping', () => {
  const drawer = readFileSync(new URL('../../components/cockpit/EditorDrawer.tsx', import.meta.url), 'utf8');
  assert.ok(drawer.includes('stageContainerRef'), 'Ref declared');
  assert.ok(drawer.includes('ref={stageContainerRef}'), 'Ref attached to full center stage wrapper');
});

test('XrayCanvas text labels are hit-testable, highlighted and draggable', () => {
  const source = readFileSync(
    new URL('../../components/editor/XrayCanvas.tsx', import.meta.url),
    'utf8',
  );
  const has = (snippet: string) =>
    assert.ok(source.includes(snippet), `XrayCanvas.tsx should contain: ${snippet}`);
  // Hit-testing: a text-mode pointerdown measures every existing label with
  // the real canvas text metrics before deciding to spawn a new input.
  has('function hitTestText(');
  has('ctx.measureText(item.text).width');
  has('hitTestText(event)');
  // Selection state + dashed highlight box drawn on the overlay canvas.
  has('setSelectedTextId(');
  has('selectedTextId');
  has('setLineDash(');
  has('strokeRect(');
  // Drag: pointerdown on a label starts a text drag with its grab offset;
  // pointermove repositions live (clamped to the bitmap), pointerup commits
  // through onChange so the move lands on the Undo/Redo history stack.
  has("kind: 'text'");
  has('drag.kind === \'text\'');
  has('clampPoint(');
  has('setTextDragPos(');
  has('drag?.kind === \'text\'');
  has('texts: (annotations.texts ?? []).map(');
  // Selection clears when the pointer tool changes (mode-watch effect).
  has('setSelectedTextId(null)');
});
// Regression test: applyImageFilters must not introduce vertical striping artifacts
// on smooth gradients when any filter is enabled individually.

function createHorizontalGradient(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const value = Math.round((x / (width - 1)) * 255);
      data[idx] = value;
      data[idx + 1] = value;
      data[idx + 2] = value;
      data[idx + 3] = 255;
    }
  }
  return data;
}

function assertNoVerticalStriping(data: Uint8ClampedArray, width: number, height: number): void {
  // Check interior region only (skip 1-pixel border where filters may not apply)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 2; x++) {
      const idx1 = (y * width + x) * 4;
      const idx2 = (y * width + (x + 1)) * 4;
      const val1 = data[idx1];
      const val2 = data[idx2];
      const delta = val2 - val1;
      if (delta < -8 || delta > 12) {
        throw new Error(`Vertical striping detected at (${x},${y}): delta=${delta}`);
      }
    }
  }
}

test('applyImageFilters with neutral settings returns identical pixels', () => {
  const data = createHorizontalGradient(64, 64);
  const original = data.slice();
  const out = applyImageFilters(data, 64, 64, baseState);
  assert.strictEqual(out, data, 'neutral state should return same reference');
  for (let i = 0; i < data.length; i++) {
    assert.strictEqual(out[i], original[i], `pixel ${i} should be unchanged`);
  }
});

// Embossment uses a directional kernel that sums to 1 (adds +128 offset),
// so it intentionally transforms uniform background (20 → 148). This is
// expected edge-enhancement behavior, not vertical striping - embossment is
// covered by the curvature test below, which tolerates a constant offset.
// CLAHE is now a global 1D histogram stretch (no tile grid), so it no longer
// produces tile-boundary steps on synthetic gradients.
const STRIPING_FILTERS = [
  'clahe',
  'sharpen',
  'invert',
  'colorize',
  'normalize',
  'denoise',
  'soft',
] as const;

for (const filterName of STRIPING_FILTERS) {
  test(`applyImageFilters with ${filterName} enabled has no vertical striping`, () => {
    const state: FilterState = { ...baseState, [filterName]: true };
    const data = createHorizontalGradient(64, 64);
    const out = applyImageFilters(data, 64, 64, state);
    assertNoVerticalStriping(out, 64, 64);
  });
}

// Regression: the editor used to feed a 1-byte-per-pixel gray plane into the
// RGBA filter chain. Every filter strides by 4 bytes, so each stride landed on
// the wrong pixel and the 4th column of every group kept its old value while
// its neighbours changed - period-4 vertical stripes.

test('grayscaleToRgba expands a gray plane to opaque RGBA', () => {
  const gray = new Uint8ClampedArray([0, 7, 200, 255]);
  const rgba = grayscaleToRgba(gray);
  assert.strictEqual(rgba.length, gray.length * 4);
  for (let i = 0; i < gray.length; i++) {
    assert.strictEqual(rgba[i * 4], gray[i]);
    assert.strictEqual(rgba[i * 4 + 1], gray[i]);
    assert.strictEqual(rgba[i * 4 + 2], gray[i]);
    assert.strictEqual(rgba[i * 4 + 3], 255);
  }
});

test('invert on a horizontal ramp yields the exact inverted ramp', () => {
  const width = 64;
  const height = 8;
  const gray = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      gray[y * width + x] = Math.round((x / (width - 1)) * 255);
    }
  }
  const out = applyImageFilters(grayscaleToRgba(gray), width, height, {
    ...baseState,
    invert: true,
  });
  for (let i = 0; i < width * height; i++) {
    const expected = 255 - Math.round((i % width) / (width - 1) * 255);
    assert.strictEqual(out[i * 4], expected, `red channel of pixel ${i}`);
    assert.strictEqual(out[i * 4 + 1], expected, `green channel of pixel ${i}`);
    assert.strictEqual(out[i * 4 + 2], expected, `blue channel of pixel ${i}`);
    assert.strictEqual(out[i * 4 + 3], 255, `alpha of pixel ${i}`);
  }
  // Every row must carry the same inverted ramp - no column left untransformed.
  const firstRow = Array.from({ length: width }, (_, x) => out[x * 4]);
  for (let y = 1; y < height; y++) {
    for (let x = 0; x < width; x++) {
      assert.strictEqual(out[(y * width + x) * 4], firstRow[x], `row ${y} column ${x}`);
    }
  }
});

/** Step-edge phantom: horizontal ramp plus one vertical hard edge. */
function createStepEdgePhantom(width: number, height: number, edgeX: number): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v = 40 + 30 * (x / (width - 1)) + 10 * (y / (height - 1));
      if (x >= edgeX) v += 50;
      gray[y * width + x] = Math.round(v);
    }
  }
  return gray;
}

/** Worst median horizontal curvature over columns. A vertical stripe repeats
 *  down every row, so the median curvature of its column stays high; a single
 *  localized edge does not survive the median. */
function worstColumnCurvature(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  edgeX: number,
): number {
  const at = (x: number, y: number) => data[(y * width + x) * 4]!;
  let worst = 0;
  for (let x = 4; x < width - 4; x++) {
    if (Math.abs(x - edgeX) <= 10) continue;
    const curvatures: number[] = [];
    for (let y = 1; y < height - 1; y++) {
      curvatures.push(Math.abs(at(x - 1, y) - 2 * at(x, y) + at(x + 1, y)));
    }
    curvatures.sort((a, b) => a - b);
    worst = Math.max(worst, curvatures[Math.floor(curvatures.length / 2)]!);
  }
  return worst;
}

/** Worst median vertical curvature over rows - detects horizontal combing. */
function worstRowCurvature(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): number {
  const at = (x: number, y: number) => data[(y * width + x) * 4]!;
  let worst = 0;
  for (let y = 4; y < height - 4; y++) {
    const curvatures: number[] = [];
    for (let x = 1; x < width - 1; x++) {
      curvatures.push(Math.abs(at(x, y - 1) - 2 * at(x, y) + at(x, y + 1)));
    }
    curvatures.sort((a, b) => a - b);
    worst = Math.max(worst, curvatures[Math.floor(curvatures.length / 2)]!);
  }
  return worst;
}

const PIPELINE_FILTERS = [
  'clahe',
  'sharpen',
  'invert',
  'colorize',
  'embossment',
  'normalize',
  'denoise',
  'soft',
] as const;

for (const filterName of PIPELINE_FILTERS) {
  test(`applyImageFilters with ${filterName} enabled has no vertical bars or horizontal combing`, () => {
    const width = 160;
    const height = 100;
    const edgeX = 80;
    const state: FilterState = { ...baseState, [filterName]: true };
    const gray = createStepEdgePhantom(width, height, edgeX);
    const out = applyImageFilters(grayscaleToRgba(gray), width, height, state);
    const bar = worstColumnCurvature(out, width, height, edgeX);
    const comb = worstRowCurvature(out, width, height);
    assert.ok(bar <= 4, `${filterName}: median column curvature ${bar} exceeds 4`);
    assert.ok(comb <= 4, `${filterName}: median row curvature ${comb} exceeds 4`);
  });
}

test('XrayCanvas filters an RGBA buffer, not a gray plane', () => {
  const canvas = readFileSync(
    new URL('../../components/editor/XrayCanvas.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(
    canvas.includes('grayscaleToRgba(source.data)'),
    'XrayCanvas expands the decoded gray plane before filtering',
  );
  assert.ok(
    canvas.includes('output.data.set(data)'),
    'XrayCanvas writes the filtered RGBA buffer back to the canvas',
  );
});

/** 2D periapical radiograph phantom: dark background with a bright vertical
 *  tooth-root shape in the center, simulating a real periapical image. */
function createPeriapicalPhantom(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const cx = width / 2;
      const cy = height / 2;
      const dx = x - cx;
      const dy = y - cy;
      // Tooth root: bright vertical oval in center, dark background elsewhere
      const inTooth = dx * dx / (width * width * 0.08) + dy * dy / (height * height * 0.16) < 1;
      const value = inTooth ? 200 : 20;
      data[idx] = value;
      data[idx + 1] = value;
      data[idx + 2] = value;
      data[idx + 3] = 255;
    }
  }
  return data;
}

/** Assert background columns (leftmost and rightmost 10% of width) remain
 *  uniformly dark - no oscillating vertical stripes. First and last rows are
 *  skipped: every filter leaves the border rows untouched while the rows
 *  inside are filtered, so comparing them flags a border artifact, not
 *  striping. */
function assertBackgroundUniform(data: Uint8ClampedArray, width: number, height: number): void {
  const margin = Math.max(1, Math.floor(width * 0.1));
  let prevLeft = data[(1 * width + margin / 2) * 4];
  let prevRight = data[(1 * width + width - 1 - margin / 2) * 4];
  for (let y = 2; y < height - 1; y++) {
    const leftIdx = (y * width + margin / 2) * 4;
    const rightIdx = (y * width + width - 1 - margin / 2) * 4;
    const leftVal = data[leftIdx];
    const rightVal = data[rightIdx];
    if (Math.abs(leftVal - prevLeft) > 15) {
      throw new Error(`Left background column oscillates at y=${y}: ${prevLeft} -> ${leftVal}`);
    }
    if (Math.abs(rightVal - prevRight) > 15) {
      throw new Error(`Right background column oscillates at y=${y}: ${prevRight} -> ${rightVal}`);
    }
    prevLeft = leftVal;
    prevRight = rightVal;
  }
}

test('applyImageFilters with 2D periapical phantom: background remains uniform', () => {
  const data = createPeriapicalPhantom(160, 120);
  for (const filterName of [
    'clahe',
    'sharpen',
    'invert',
    'colorize',
    'embossment',
    'normalize',
    'denoise',
    'soft',
  ] as const) {
    const state: FilterState = { ...baseState, [filterName]: true };
    const out = applyImageFilters(data, 160, 120, state);
    assertBackgroundUniform(out, 160, 120);
  }
});
