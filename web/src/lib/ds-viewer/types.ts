export interface ClinicPatient {
  legacyPatientId: number;
  patientNo: string;
  firstName: string;
  lastName: string;
  isDeleted: boolean;
  deletedAt?: string;
}

export type SyncStatus = 'pending' | 'in-flight' | 'synced' | 'failed';

export interface ClinicStudy {
  studyId: string;
  clinicId: string;
  legacyPatientId: number;
  legacyStudyId: number;
  patientNo: string;
  patientName: string;
  studyDate: string;
  sAlignment: number;
  sDescription: string;
  sComments: string;
  isDeleted: boolean;
  deletedAt?: string;
  /** Supabase UUID; the stable `studyId` Dexie key never changes. */
  remoteId?: string;
  /** Set on studies that exist only locally until their first upsert to Supabase. */
  pendingSync?: boolean;
  syncStatus?: SyncStatus;
}

export interface Calibration {
  pixelDistance: number;
  mmDistance: number;
  ratio: number;
}

export interface RulerLine {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  mm: number | null;
  /** Stroke colour (CSS). Absent on legacy rulers; readers default to '#38bdf8'. */
  color?: string;
  /** Line width in CSS pixels. Absent on legacy rulers; readers default to 2. */
  strokeWidth?: number;
  /** Translucent highlighter ink (alpha 0.35, 3× width) — absent on legacy
   *  rulers; readers default to false. */
  highlighter?: boolean;
}

/** Freehand pencil stroke, or a drag-defined shape annotation. */
export type DrawingShape =
  | 'freehand'
  | 'circle'
  | 'square'
  | 'squircle'
  | 'triangle'
  | 'arrow';

export interface DrawingStroke {
  id: string;
  points: { x: number; y: number }[];
  /** Stroke colour (CSS). Optional so strokes persisted before colours were
   *  recorded still validate; readers fall back to the default cyan. */
  color?: string;
  /** Geometry kind — absent on legacy strokes; readers default to 'freehand'. */
  shape?: DrawingShape;
  /** Line width in CSS pixels — absent on legacy strokes; readers default to 2. */
  strokeWidth?: number;
  /** Translucent highlighter ink (alpha 0.35, 3× width) — absent on legacy
   *  strokes; readers default to false. */
  highlighter?: boolean;
}

export interface DiagnosisMarker {
  id: string;
  type: 'saprodontia' | 'root-canal' | 'periodontal' | 'crown' | 'diagnosis';
  center: { x: number; y: number };
  radius: number;
}

/** Free-floating text label placed with the Text tool. `x` / `y` are source
 *  pixels (like every other annotation) and `fontSize` is stage/screen pixels
 *  so the label renders WYSIWYG at any zoom. */
export interface TextAnnotation {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
}

export interface EnhancementPreset {
  name: string;
  brightness: number;
  contrast: number;
  gamma: number;
  clahe: boolean;
  sharpen: boolean;
  invert: boolean;
  /** Unique id assigned when a preset is applied to an image, so duplicate
   *  names (e.g. "Original" applied twice) never collide as React keys. */
  id?: string;
}

export interface ImageAnnotations {
  calibration: Calibration | null;
  rulerLines: RulerLine[];
  drawings: DrawingStroke[];
  diagnosisMarkers: DiagnosisMarker[];
  texts: TextAnnotation[];
  mmPerPixel: number | null;
  presets: EnhancementPreset[];
  diagnosis?: string | null;
}

export interface ClinicImage {
  imageId: string;
  studyId: string;
  clinicId: string;
  legacyImageId: number;
  iArrayPos: number | null;
  tLocationRaw: string;
  teethUniversal: number[];
  dentition: 'permanent' | 'legacy-deciduous';
  iComments: string;
  acquireMode: number | null;
  isDeleted: boolean;
  deletedAt?: string;
  annotations: ImageAnnotations;
  storagePath: string;
  publicUrl: string | null;
  /** Set on captures that exist only in Dexie until their first upload. */
  localCapture?: boolean;
  pendingSync?: boolean;
  syncStatus?: SyncStatus;
  /** Supabase UUID; the stable `imageId` Dexie key never changes. */
  remoteId?: string;
}

/** Local edits that must survive a metadata pull and reach Supabase. */
export interface MetadataPatch {
  iComments?: string;
  tLocationRaw?: string;
  teethUniversal?: number[];
  dentition?: 'permanent' | 'legacy-deciduous';
}
