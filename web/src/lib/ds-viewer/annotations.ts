import type {
  Calibration,
  DiagnosisMarker,
  DrawingShape,
  DrawingStroke,
  EnhancementPreset,
  ImageAnnotations,
  RulerLine,
  TextAnnotation,
} from './types.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRulerLine(value: unknown): value is RulerLine {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    isFiniteNumber(value.x1) &&
    isFiniteNumber(value.y1) &&
    isFiniteNumber(value.x2) &&
    isFiniteNumber(value.y2) &&
    (value.mm === null || isFiniteNumber(value.mm)) &&
    // Newer optional style fields: absent on legacy rulers (fully
    // compatible), but present values must be well-formed.
    (value.color === undefined || typeof value.color === 'string') &&
    (value.strokeWidth === undefined || isFiniteNumber(value.strokeWidth)) &&
    (value.highlighter === undefined || typeof value.highlighter === 'boolean')
  );
}

function isEnhancementPreset(value: unknown): value is EnhancementPreset {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    isFiniteNumber(value.brightness) &&
    isFiniteNumber(value.contrast) &&
    isFiniteNumber(value.gamma) &&
    typeof value.clahe === 'boolean' &&
    typeof value.sharpen === 'boolean' &&
    typeof value.invert === 'boolean'
  );
}

const DRAWING_SHAPES: readonly DrawingShape[] = [
  'freehand',
  'circle',
  'square',
  'squircle',
  'triangle',
  'arrow',
];

function isDrawingStroke(value: unknown): value is DrawingStroke {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    Array.isArray(value.points) &&
    value.points.every(
      (p) =>
        isRecord(p) &&
        isFiniteNumber(p.x) &&
        isFiniteNumber(p.y)
    ) &&
    // Newer optional fields: absent on legacy strokes (fully compatible),
    // but present values must be well-formed or the stroke is rejected.
    (value.shape === undefined ||
      (typeof value.shape === 'string' &&
        DRAWING_SHAPES.includes(value.shape as DrawingShape))) &&
    (value.strokeWidth === undefined || isFiniteNumber(value.strokeWidth)) &&
    (value.highlighter === undefined || typeof value.highlighter === 'boolean')
  );
}

function isDiagnosisMarker(value: unknown): value is DiagnosisMarker {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    (value.type === 'saprodontia' ||
      value.type === 'root-canal' ||
      value.type === 'periodontal' ||
      value.type === 'crown' ||
      value.type === 'diagnosis') &&
    isRecord(value.center) &&
    isFiniteNumber(value.center.x) &&
    isFiniteNumber(value.center.y) &&
    isFiniteNumber(value.radius)
  );
}

function isTextAnnotation(value: unknown): value is TextAnnotation {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    typeof value.text === 'string' &&
    typeof value.color === 'string' &&
    isFiniteNumber(value.fontSize)
  );
}

export function emptyAnnotations(): ImageAnnotations {
  return {
    calibration: null,
    rulerLines: [],
    drawings: [],
    diagnosisMarkers: [],
    texts: [],
    mmPerPixel: null,
    presets: [],
  };
}

export function normaliseAnnotations(raw: unknown): ImageAnnotations {
  const result = emptyAnnotations();
  if (!isRecord(raw)) return result;

  const { calibration, rulerLines, drawings, diagnosisMarkers, texts, mmPerPixel, presets } = raw;
  if (calibration !== undefined && calibration !== null) {
    if (
      !isRecord(calibration) ||
      !isFiniteNumber(calibration.pixelDistance) ||
      !isFiniteNumber(calibration.mmDistance) ||
      !isFiniteNumber(calibration.ratio)
    ) {
      return emptyAnnotations();
    }
    const valid: Calibration = {
      pixelDistance: calibration.pixelDistance,
      mmDistance: calibration.mmDistance,
      ratio: calibration.ratio,
    };
    result.calibration = valid;
  }

  if (rulerLines !== undefined) {
    if (!Array.isArray(rulerLines) || !rulerLines.every(isRulerLine)) return emptyAnnotations();
    result.rulerLines = rulerLines.map((line) => ({ ...line }));
  }

  if (drawings !== undefined) {
    if (!Array.isArray(drawings) || !drawings.every(isDrawingStroke)) return emptyAnnotations();
    result.drawings = drawings.map((d) => ({ ...d }));
  }

  if (diagnosisMarkers !== undefined) {
    if (
      !Array.isArray(diagnosisMarkers) ||
      !diagnosisMarkers.every(isDiagnosisMarker)
    ) {
      return emptyAnnotations();
    }
    result.diagnosisMarkers = diagnosisMarkers.map((m) => ({ ...m }));
  }

  if (texts !== undefined) {
    if (!Array.isArray(texts) || !texts.every(isTextAnnotation)) return emptyAnnotations();
    result.texts = texts.map((label) => ({ ...label }));
  }

  if (mmPerPixel !== undefined) {
    result.mmPerPixel =
      mmPerPixel === null || typeof mmPerPixel === 'number' ? mmPerPixel : null;
  }

  if (presets !== undefined) {
    if (!Array.isArray(presets) || !presets.every(isEnhancementPreset)) return emptyAnnotations();
    result.presets = presets.map((preset) => ({ ...preset }));
  }

  return result;
}
