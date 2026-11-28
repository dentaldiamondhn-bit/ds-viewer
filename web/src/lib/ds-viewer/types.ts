export interface ClinicPatient {
  legacyPatientId: number;
  patientNo: string;
  firstName: string;
  lastName: string;
  isDeleted: boolean;
}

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
}

export interface EnhancementPreset {
  name: string;
  brightness: number;
  contrast: number;
  gamma: number;
  clahe: boolean;
  sharpen: boolean;
  invert: boolean;
}

export interface ImageAnnotations {
  calibration: Calibration | null;
  rulerLines: RulerLine[];
  presets: EnhancementPreset[];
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
  annotations: ImageAnnotations;
  storagePath: string;
  publicUrl: string | null;
  /** Set on captures that exist only in Dexie until Supabase upload is wired. */
  localCapture?: boolean;
  pendingSync?: boolean;
}
