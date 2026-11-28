/**
 * Thin Diamond Link adapter. All decoding, tone mapping, transport commands,
 * and rendering live in `handy-sensor`; this module only wires platform canvases
 * and exposes the capture/preview entry points.
 */
import {
  CanvasRenderer,
  CapacitorAndroidTransport,
  DEFAULT_GAMMA,
  CaptureController,
  WebGlRenderer,
  WebUsbTransport,
  decodeFrame,
  decodeWire,
  toneMap,
  type Canvas2DLike,
  type CapacitorHandySensorPlugin,
  type CaptureControllerOptions,
  type CapturePrimitiveTransport,
  type DecodedFrame,
  type DecodeOptions,
  type DeviceInfo,
  type ImageSize,
  type ToneMapResult,
  type TriggerBaselineSnapshot,
  type TriggerTelemetry,
  type TriggerTelemetryListener,
  type UsbDeviceLike,
  type UsbLike,
  type WebGlCanvasLike,
  type WebUsbTransportOptions,
} from '../../../../packages/handy-sensor/src/index.ts';
import { loadClinicalCalibration } from './sensorCalibration.ts';

export type {
  TriggerBaselineSnapshot,
  TriggerTelemetry,
  TriggerTelemetryListener,
} from '../../../../packages/handy-sensor/src/index.ts';

const controllerTelemetryListeners = new WeakMap<
  CaptureController,
  TriggerTelemetryListener | undefined
>();

function setTelemetryListener(
  controller: CaptureController,
  listener: TriggerTelemetryListener | undefined,
): void {
  controllerTelemetryListeners.set(controller, listener);
  controller.setTriggerTelemetryListener(listener);
}

export type SensorKind = 'webusb' | 'capacitor-android';

export interface PreviewSliders {
  f34: number;
  f38: number;
  gamma: number;
}

export type ClinicalCaptureMode = 'auto-trigger' | 'immediate';
export type ClinicalCaptureStatus = 'connecting' | 'calibrating' | 'armed' | 'capturing' | 'ready';

export interface ClinicalCaptureOptions {
  mode: ClinicalCaptureMode;
  calibration?: DecodeOptions;
  signal?: AbortSignal;
  onStatus?: (status: ClinicalCaptureStatus) => void;
  onTelemetry?: TriggerTelemetryListener;
  /** Injected for tests; production uses the shared bench session. */
  session?: BenchSession;
}

export interface ClinicalCaptureResult extends BenchCaptureResult {
  mode: ClinicalCaptureMode;
  sliders: PreviewSliders;
  calibrationApplied: boolean;
}

export interface DiamondLinkCapture {
  controller: CaptureController;
  transport: CapturePrimitiveTransport;
}

export interface CaptureAdapterOptions {
  controllerOptions?: CaptureControllerOptions;
  androidPlugin?: CapacitorHandySensorPlugin;
  usb?: UsbLike | null;
  device?: UsbDeviceLike;
  secureContext?: boolean;
}

export function createDiamondLinkCapture(
  kind: SensorKind,
  options: CaptureAdapterOptions = {},
): DiamondLinkCapture {
  const transportOptions: WebUsbTransportOptions = {};
  if ('usb' in options) transportOptions.usb = options.usb;
  if (options.device) transportOptions.device = options.device;
  if (options.secureContext !== undefined) transportOptions.secureContext = options.secureContext;
  const transport: CapturePrimitiveTransport =
    kind === 'webusb'
      ? new WebUsbTransport(transportOptions)
      : new CapacitorAndroidTransport({ plugin: options.androidPlugin });
  return {
    transport,
    controller: new CaptureController(transport, options.controllerOptions),
  };
}

export interface BenchCaptureResult {
  wire: Uint8Array;
  decoded: DecodedFrame;
  /** Alias for `decoded.tonemapped`, ready for a preview renderer. */
  luma8: Uint8Array;
}

export interface BenchSessionOptions {
  controller?: CaptureController;
  controllerOptions?: CaptureControllerOptions;
  usb?: UsbLike | null;
  device?: UsbDeviceLike;
  secureContext?: boolean;
  decodeOptions?: DecodeOptions;
}

export interface BenchSession {
  readonly controller: CaptureController;
  connectWebUsb(): Promise<DeviceInfo>;
  connectExistingWebUsb(): Promise<DeviceInfo | undefined>;
  /** Reuse an authorized sensor, or request one, after resetting a stale session. */
  ensureReadyWebUsb(): Promise<void>;
  calibrateBaseline(options?: {
    signal?: AbortSignal;
    onTelemetry?: TriggerTelemetryListener;
  }): Promise<TriggerBaselineSnapshot>;
  armAndCapture(options?: {
    signal?: AbortSignal;
    decodeOptions?: DecodeOptions;
    onCaptureStart?: () => void;
  }): Promise<BenchCaptureResult>;
  captureAndDecode(options?: {
    signal?: AbortSignal;
    decodeOptions?: DecodeOptions;
  }): Promise<BenchCaptureResult>;
  disconnect(): Promise<void>;
}

/** One serialized WebUSB session shared by every button on the bench page. */
export function createBenchSession(options: BenchSessionOptions = {}): BenchSession {
  const transportAdapterOptions: CaptureAdapterOptions = {
    controllerOptions: options.controllerOptions,
  };
  if ('usb' in options) transportAdapterOptions.usb = options.usb;
  if (options.device) transportAdapterOptions.device = options.device;
  if (options.secureContext !== undefined) {
    transportAdapterOptions.secureContext = options.secureContext;
  }
  const controller =
    options.controller ?? createDiamondLinkCapture('webusb', transportAdapterOptions).controller;
  const defaultDecodeOptions = options.decodeOptions ?? {};

  const connectWebUsb = async (): Promise<DeviceInfo> => {
    // A previous modal or failed capture may have left the shared device open
    // in a non-usable state; start every explicit connect from a clean slate.
    if (controller.state !== 'disconnected') await controller.disconnect();
    const info = await controller.connect();
    await controller.initialize();
    return info;
  };

  const connectExistingWebUsb = async (): Promise<DeviceInfo | undefined> => {
    if (controller.state !== 'disconnected') await controller.disconnect();
    const info = await controller.connectExisting();
    if (!info) return undefined;
    await controller.initialize();
    return info;
  };

  const ensureReadyWebUsb = async (): Promise<void> => {
    const state = controller.state;
    if (state === 'initialized' || state === 'armed' || state === 'ready') return;
    if (state === 'connected') {
      await controller.initialize();
      return;
    }
    await connectWebUsb();
  };

  const calibrateBaseline = async ({
    signal,
    onTelemetry,
  }: {
    signal?: AbortSignal;
    onTelemetry?: TriggerTelemetryListener;
  } = {}): Promise<TriggerBaselineSnapshot> => {
    await ensureReadyWebUsb();
    const previousListener = controllerTelemetryListeners.get(controller);
    if (onTelemetry) setTelemetryListener(controller, onTelemetry);
    try {
      return await controller.calibrateTriggerBaseline(signal);
    } finally {
      if (onTelemetry) setTelemetryListener(controller, previousListener);
    }
  };

  const captureAndDecode = async ({
    signal,
    decodeOptions,
  }: { signal?: AbortSignal; decodeOptions?: DecodeOptions } = {}): Promise<BenchCaptureResult> => {
    const wire = await controller.captureFullFrame(signal);
    const decoded = decodeWire(wire, { ...defaultDecodeOptions, ...decodeOptions });
    return { wire, decoded, luma8: decoded.tonemapped };
  };

  return {
    controller,
    connectWebUsb,
    connectExistingWebUsb,
    ensureReadyWebUsb,
    calibrateBaseline,
    async armAndCapture({ signal, decodeOptions, onCaptureStart } = {}) {
      if (controller.baselineSnapshot === undefined) await calibrateBaseline({ signal });
      await controller.armXrayTrigger(signal ?? new AbortController().signal);
      onCaptureStart?.();
      return captureAndDecode({ signal, decodeOptions });
    },
    captureAndDecode,
    async disconnect() {
      await controller.disconnect();
    },
  };
}

let defaultSession: BenchSession | undefined;
function session(): BenchSession {
  defaultSession ??= createBenchSession();
  return defaultSession;
}

export const connectWebUsb = (): Promise<DeviceInfo> => session().connectWebUsb();
export const connectExistingWebUsb = (): Promise<DeviceInfo | undefined> =>
  session().connectExistingWebUsb();
export const calibrateClinicalBaseline = (
  options?: Pick<ClinicalCaptureOptions, 'signal' | 'onTelemetry' | 'session'>,
): Promise<TriggerBaselineSnapshot> => (options?.session ?? session()).calibrateBaseline(options);
export const armAndCapture = (options?: { signal?: AbortSignal }): Promise<BenchCaptureResult> =>
  session().armAndCapture(options);
export const captureAndDecode = (options?: { signal?: AbortSignal }): Promise<BenchCaptureResult> =>
  session().captureAndDecode(options);
export const disconnect = (): Promise<void> => session().disconnect();

export function retoneMapFrame(decoded: DecodedFrame, sliders: PreviewSliders): ToneMapResult {
  return toneMap(decoded.corrected, {
    gamma: sliders.gamma,
    window: { ...decoded.window, f34: sliders.f34, f38: sliders.f38 },
  });
}

/**
 * Clinical entry point: one calibrated capture with UI-facing status updates.
 * `immediate` reuses a session already in `ready`, so it skips X-ray arming.
 */
export async function acquireClinicalRadiograph(
  options: ClinicalCaptureOptions,
): Promise<ClinicalCaptureResult> {
  const { mode, signal, onStatus, onTelemetry } = options;
  const calibration = options.calibration ?? (await loadClinicalCalibration());
  const calibrationApplied =
    options.calibration !== undefined || Object.keys(calibration).length > 0;
  const activeSession = options.session ?? session();
  const previousTelemetry = onTelemetry
    ? controllerTelemetryListeners.get(activeSession.controller)
    : undefined;
  if (onTelemetry) setTelemetryListener(activeSession.controller, onTelemetry);

  try {
    onStatus?.('connecting');
    await activeSession.ensureReadyWebUsb();

    let captureResult: BenchCaptureResult;
    if (mode === 'auto-trigger') {
      onStatus?.('calibrating');
      await activeSession.calibrateBaseline({ signal, onTelemetry });
      onStatus?.('armed');
      captureResult = await activeSession.armAndCapture({
        signal,
        decodeOptions: calibration,
        onCaptureStart: () => onStatus?.('capturing'),
      });
    } else {
      onStatus?.('capturing');
      captureResult = await activeSession.captureAndDecode({ signal, decodeOptions: calibration });
    }

    onStatus?.('ready');
    return {
      ...captureResult,
      mode,
      sliders: {
        f34: captureResult.decoded.window.f34,
        f38: captureResult.decoded.window.f38,
        gamma: DEFAULT_GAMMA,
      },
      calibrationApplied,
    };
  } finally {
    if (onTelemetry) setTelemetryListener(activeSession.controller, previousTelemetry);
  }
}

const PREVIEW_SOURCE: ImageSize = { width: 1200, height: 1600 };

export function createPreviewRenderer(canvas: Canvas2DLike, source?: ImageSize): CanvasRenderer;
export function createPreviewRenderer(
  webglCanvas: WebGlCanvasLike,
  fallbackCanvas: Canvas2DLike,
  source?: ImageSize,
): WebGlRenderer;
export function createPreviewRenderer(
  canvas: Canvas2DLike,
  fallbackOrSource?: Canvas2DLike | ImageSize,
  source: ImageSize = PREVIEW_SOURCE,
): CanvasRenderer | WebGlRenderer {
  if (fallbackOrSource && 'getContext' in fallbackOrSource) {
    return new WebGlRenderer(canvas as WebGlCanvasLike, source, fallbackOrSource);
  }
  return new CanvasRenderer(canvas, fallbackOrSource ?? source);
}

export const sensorDecode = {
  wire: decodeWire,
  frame: decodeFrame,
};
