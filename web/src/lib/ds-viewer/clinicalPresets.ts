/**
 * Clinical enhancement presets mapped from the original `C:\DS Viewer`
 * `[X_Ray_PreTreatment]` / `[StrengthenSet]` dialog parameters.
 *
 * Each preset is a non-destructive viewport filter configuration. Applying a
 * preset only changes the on-screen brightness/contrast/gamma/CLAHE/sharpen/
 * invert state; it never alters the raw `sensorFrames` or the uploaded JPEG.
 * The active preset (+ slider state) is persisted in the image's
 * `annotations_json` (`EnhancementPreset[]`) so the look survives reloads.
 */
import type { EnhancementPreset, ImageAnnotations } from './types.ts';

export const CLINICAL_PRESETS: readonly EnhancementPreset[] = [
  {
    name: 'Original',
    brightness: 0,
    contrast: 1,
    gamma: 1,
    clahe: false,
    sharpen: false,
    invert: false,
  },
  {
    name: 'Endodoncia Alto Contraste',
    brightness: 0,
    contrast: 1.5,
    gamma: 0.8,
    clahe: true,
    sharpen: false,
    invert: false,
  },
  {
    name: 'Detalle Óseo Periodontal',
    brightness: 12,
    contrast: 1.25,
    gamma: 0.9,
    clahe: true,
    sharpen: true,
    invert: false,
  },
  {
    name: 'Dentina / Caries',
    brightness: -10,
    contrast: 1.15,
    gamma: 1.1,
    clahe: true,
    sharpen: true,
    invert: false,
  },
  {
    name: 'Negativo',
    brightness: 0,
    contrast: 1,
    gamma: 1,
    clahe: false,
    sharpen: false,
    invert: true,
  },
  {
    name: 'Nitidez',
    brightness: 0,
    contrast: 1,
    gamma: 1,
    clahe: false,
    sharpen: true,
    invert: false,
  },
];

/** Look up a built-in clinical preset by display name. */
export function findClinicalPreset(name: string): EnhancementPreset | undefined {
  return CLINICAL_PRESETS.find(preset => preset.name === name);
}

/** Apply a clinical preset to an annotation snapshot, appending it to the
 *  preset history without mutating the input. */
export function applyClinicalPreset(
  annotations: ImageAnnotations,
  preset: EnhancementPreset,
): ImageAnnotations {
  return {
    ...annotations,
    presets: [
      ...annotations.presets,
      { ...preset, id: `${preset.name}-${Date.now()}-${Math.random().toString(36).slice(2)}` },
    ],
  };
}

export type { EnhancementPreset };
