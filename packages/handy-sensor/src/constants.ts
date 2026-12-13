/** Numeric contracts recovered from the shipped capture and disassembly.
 *
 * No device identifier, license value, credential, or secret is stored here.
 */

export const WIDTH = 1200;
export const HEIGHT = 1600;
export const IMAGE_PIXELS = 1_920_000;

export const WIRE_BYTES = 3_884_888;
export const FRAME_BYTES = 3_840_000;
export const WIRE_STRIDE_WORDS = 0x976;
export const WIRE_WORDS_PER_ROW = 0x4bb;
export const WIRE_ROW_STRIDE_BYTES = WIRE_WORDS_PER_ROW * 2;
export const ROW_PAD_WORDS = 11;
export const WIRE_ROW_OFFSET = 3;
export const PIXEL_WORD_OFFSET = 9;
export const MARKER_SCAN_BYTES = 10;
export const MARKER_BYTE = 0xaa;
export const IMAGE_BITS = 4;

/** USB descriptor address (direction bit 0x80 + endpoint number 2). */
export const BULK_ENDPOINT = 0x82;
/** WebUSB transferIn()/transferOut() take the endpoint number, not its address. */
export const BULK_ENDPOINT_NUMBER = BULK_ENDPOINT & 0x0f;
export const MAX_PACKET_SIZE = 512;
/** Bulk transfer timeout — must be at least CLINICAL_TRIGGER_WAIT_MS so the
 *  clinician has the full clinical window to fire the X-ray tube. The sensor
 *  hardware blocks on the bulk-IN pipe until X-ray flux arrives. */
export const BULK_TIMEOUT_MS = 120_000;
export const BM_REQUEST_OUT = 0x40;
export const BM_REQUEST_IN = 0xc0;
export const VENDOR_ID = 0x04b4;
export const PRODUCT_ID = 0x0042;
export const INTERFACE = 0;

export const CMD_B5 = 0xb5;
export const CMD_B6 = 0xb6;
export const CMD_B7 = 0xb7;
export const CMD_B8 = 0xb8;
export const CMD_B9 = 0xb9;
export const CMD_B1 = 0xb1;
export const CMD_BC = 0xbc;
export const CMD_BD = 0xbd;
export const CMD_BE = 0xbe;
export const CMD_C3 = 0xc3;
export const CMD_C4 = 0xc4;
export const CMD_C6 = 0xc6;

export const TRIGGER_BAD_LIMIT = 50;
export const TRIGGER_PIXEL_LIMIT = 4000;
/**
 * Idle sensor ADC baseline sits at ~65490–65535 with noise of ±40–80 counts.
 * A real X-ray exposure produces a signal delta of 250–800 counts above noise.
 * Default margin of 250 safely exceeds idle noise (±45) while catching
 * short low-dose periapical X-ray pulses (Δ ≥ 250).
 */
export const TRIGGER_MARGIN_DEFAULT = 250;
/** Sensitivity presets, ordered from least to most responsive. */
export const TRIGGER_SENSITIVITY_MARGINS = {
  low: 500,
  normal: 250,
  high: 150,
} as const;
export type TriggerSensitivity = keyof typeof TRIGGER_SENSITIVITY_MARGINS;
/** Small trigger sample size for fast polling (header with ADC value only). */
export const TRIGGER_SAMPLE_BYTES_SMALL = 64;
export const CALIBRATION_CYCLES = 3;
/** Clinical operator wait for the blocking 0xb5 X-ray trigger packet. */
export const CLINICAL_TRIGGER_WAIT_MS = 120_000;

export const HIST_BINS = 4096;
export const CLAMP_MAX = 4095;
export const LOW_QUANTILE_CONST = 0.0020000000949949026;
export const HIGH_QUANTILE_CONST = 0.9979999999050051;
export const DEFAULT_GAMMA = 0.8;
export const GAMMA_MIN = 0.1;
export const GAMMA_MAX = 3.0;

export const PIXMAP_MAX_SIZE = 0x19000;
export const PIXMAP_MAX_RECORDS = 0x2710;
export const PIXMAP_RECORD_STRIDE = 0x0e;

export const XRAY_RANGES: ReadonlyArray<readonly [number, number]> = [
  [10026, 11922],
  [23272, 25168],
  [34938, 36834],
];
export const EXPECTED_EXPOSURE_MEANS: readonly number[] = [
  1329.8841390625,
  485.2581953125,
  583.3878015625,
];

export const USBPCAP_LINKTYPE = 249;
export const USBPCAP_ENDPOINT_OFFSET = 21;
export const USBPCAP_HEADER_BYTES = 27;
