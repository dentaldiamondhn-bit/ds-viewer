import type {
  Calibration,
  EnhancementPreset,
  ImageAnnotations,
  RulerLine,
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
    (value.mm === null || isFiniteNumber(value.mm))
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

export function emptyAnnotations(): ImageAnnotations {
  return { calibration: null, rulerLines: [], presets: [] };
}

export function normaliseAnnotations(raw: unknown): ImageAnnotations {
  const result = emptyAnnotations();
  if (!isRecord(raw)) return result;

  const { calibration, rulerLines, presets } = raw;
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

  if (presets !== undefined) {
    if (!Array.isArray(presets) || !presets.every(isEnhancementPreset)) return emptyAnnotations();
    result.presets = presets.map((preset) => ({ ...preset }));
  }

  return result;
}
