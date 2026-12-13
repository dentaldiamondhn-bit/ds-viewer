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
  type TriggerSensitivity,
  type TriggerTelemetry,
  type TriggerTelemetryListener,
  TRIGGER_SENSITIVITY_MARGINS,
  TRIGGER_SAMPLE_BYTES_SMALL,
  type UsbDeviceLike,
  type UsbLike,
  type WebGlCanvasLike,
  type WebUsbTransportOptions,
} from '../../../../packages/handy-sensor/src/index.ts';
import { loadClinicalCalibration } from './sensorCalibration.ts';

export type {
  TriggerBaselineSnapshot,
  TriggerSensitivity,
  TriggerTelemetry,
  TriggerTelemetryListener,
} from '../../../../packages/handy-sensor/src/index.ts';

export { TRIGGER_SENSITIVITY_MARGINS } from '../../../../packages/handy-sensor/src/index.ts';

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
  const controllerOptions = {
    ...options.controllerOptions,
    triggerSampleBytesSmall: TRIGGER_SAMPLE_BYTES_SMALL,
  };
  return {
    transport,
    controller: new CaptureController(transport, controllerOptions),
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
    /** Re-zero before arming, even when a baseline snapshot already exists. */
    rezero?: boolean;
    onCalibrating?: () => void;
    onArmingStart?: () => void;
    onCaptureStart?: () => void;
  }): Promise<BenchCaptureResult>;
  captureAndDecode(options?: {
    signal?: AbortSignal;
    decodeOptions?: DecodeOptions;
  }): Promise<BenchCaptureResult>;
  /** Cancels an active arm, waits for its lock release, then reads one frame. */
  captureNow(options?: {
    signal?: AbortSignal;
    decodeOptions?: DecodeOptions;
  }): Promise<BenchCaptureResult>;
  /** Captures a frame with hardware trigger and validates it contains genuine X-ray exposure. */
  captureValidatedFrame(options?: {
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

  const calibrateBaselineInternal = async ({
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

  const captureAndDecodeInternal = async ({
    signal,
    decodeOptions,
  }: { signal?: AbortSignal; decodeOptions?: DecodeOptions } = {}): Promise<BenchCaptureResult> => {
    const wire = await controller.captureFullFrame(signal);
    const decoded = decodeWire(wire, { ...defaultDecodeOptions, ...decodeOptions });
    return { wire, decoded, luma8: decoded.tonemapped };
  };

  const captureValidatedInternal = async ({
    signal,
    decodeOptions,
  }: { signal?: AbortSignal; decodeOptions?: DecodeOptions } = {}): Promise<BenchCaptureResult> => {
    const wire = await controller.captureValidatedFrame(signal);
    const decoded = decodeWire(wire, { ...defaultDecodeOptions, ...decodeOptions });
    return { wire, decoded, luma8: decoded.tonemapped };
  };

  interface ActiveOperation {
    signal: AbortController;
    promise: Promise<unknown>;
  }
  let activeOperation: ActiveOperation | undefined;

  const linkAbortSignal = (
    external: AbortSignal | undefined,
    internal: AbortController,
  ): (() => void) => {
    if (!external) return () => {};
    if (external.aborted) {
      internal.abort();
      return () => {};
    }
    const forward = () => internal.abort();
    external.addEventListener('abort', forward, { once: true });
    return () => external.removeEventListener('abort', forward);
  };

  const startOperation = <T>(
    externalSignal: AbortSignal | undefined,
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    const previous = activeOperation;
    const internal = new AbortController();
    const detach = linkAbortSignal(externalSignal, internal);
    const record: ActiveOperation = { signal: internal, promise: Promise.resolve() };
    activeOperation = record;
    const pending = (async () => {
      try {
        if (previous) {
          previous.signal.abort();
          await previous.promise.catch(() => {});
        }
        if (internal.signal.aborted) throw new Error('The operation was aborted');
        return await run(internal.signal);
      } finally {
        if (activeOperation === record) activeOperation = undefined;
        detach();
      }
    })();
    record.promise = pending;
    pending.catch(() => {});
    return pending;
  };

  const calibrateBaseline = ({
    signal,
    onTelemetry,
  }: {
    signal?: AbortSignal;
    onTelemetry?: TriggerTelemetryListener;
  } = {}): Promise<TriggerBaselineSnapshot> =>
    startOperation(signal, internalSignal =>
      calibrateBaselineInternal({ signal: internalSignal, onTelemetry }),
    );

  const captureAndDecode = ({
    signal,
    decodeOptions,
  }: { signal?: AbortSignal; decodeOptions?: DecodeOptions } = {}): Promise<BenchCaptureResult> =>
    startOperation(signal, internalSignal =>
      captureAndDecodeInternal({ signal: internalSignal, decodeOptions }),
    );

  const captureValidated = ({
    signal,
    decodeOptions,
  }: { signal?: AbortSignal; decodeOptions?: DecodeOptions } = {}): Promise<BenchCaptureResult> =>
    startOperation(signal, internalSignal =>
      captureValidatedInternal({ signal: internalSignal, decodeOptions }),
    );

  const armAndCapture = ({
    signal,
    decodeOptions,
    rezero,
    onCalibrating,
    onArmingStart,
    onCaptureStart,
  }: {
    signal?: AbortSignal;
    decodeOptions?: DecodeOptions;
    rezero?: boolean;
    onCalibrating?: () => void;
    onArmingStart?: () => void;
    onCaptureStart?: () => void;
  } = {}): Promise<BenchCaptureResult> =>
    startOperation(signal, async internalSignal => {
      if (rezero || controller.baselineSnapshot === undefined) {
        onCalibrating?.();
        await calibrateBaselineInternal({ signal: internalSignal });
      }
      onArmingStart?.();
      await controller.armXrayTrigger(internalSignal);
      onCaptureStart?.();
      return captureValidatedInternal({ signal: internalSignal, decodeOptions });
    });

  const captureNow = ({
    signal,
    decodeOptions,
  }: { signal?: AbortSignal; decodeOptions?: DecodeOptions } = {}): Promise<BenchCaptureResult> =>
    captureAndDecode({ signal, decodeOptions });

  return {
    controller,
    connectWebUsb,
    connectExistingWebUsb,
    ensureReadyWebUsb,
    calibrateBaseline,
    armAndCapture,
    captureAndDecode,
    captureNow,
    captureValidatedFrame: captureValidated,
    async disconnect() {
      await controller.disconnect();
    },
  };
}

let defaultSession: BenchSession | undefined;
export function session(): BenchSession {
  defaultSession ??= createBenchSession();
  return defaultSession;
}

export const connectWebUsb = (): Promise<DeviceInfo> => session().connectWebUsb();
export const requestWebUsbSensor = (): Promise<DeviceInfo> => session().connectWebUsb();
export const connectExistingWebUsb = (): Promise<DeviceInfo | undefined> =>
  session().connectExistingWebUsb();
export const calibrateClinicalBaseline = (
  options?: Pick<ClinicalCaptureOptions, 'signal' | 'onTelemetry' | 'session'>,
): Promise<TriggerBaselineSnapshot> => (options?.session ?? session()).calibrateBaseline(options);
export const armAndCapture = (
  options?: Parameters<BenchSession['armAndCapture']>[0],
): Promise<BenchCaptureResult> => session().armAndCapture(options);
export const captureAndDecode = (options?: { signal?: AbortSignal }): Promise<BenchCaptureResult> =>
  session().captureAndDecode(options);
export const captureNow = (options?: {
  signal?: AbortSignal;
  decodeOptions?: DecodeOptions;
  session?: BenchSession;
}): Promise<BenchCaptureResult> => (options?.session ?? session()).captureNow(options);
export const captureValidatedFrame = (options?: {
  signal?: AbortSignal;
  decodeOptions?: DecodeOptions;
  session?: BenchSession;
}): Promise<BenchCaptureResult> => (options?.session ?? session()).captureValidatedFrame(options);
export const disconnect = (): Promise<void> => session().disconnect();

/** Applies a UI sensitivity preset to the shared controller before arming. */
export function setTriggerSensitivity(
  sensitivity: TriggerSensitivity,
  options?: Pick<ClinicalCaptureOptions, 'session'>,
): void {
  (options?.session ?? session()).controller.setTriggerMargin(
    TRIGGER_SENSITIVITY_MARGINS[sensitivity],
  );
}

export function retoneMapFrame(decoded: DecodedFrame, sliders: PreviewSliders): ToneMapResult {
  return toneMap(decoded.corrected, {
    gamma: sliders.gamma,
    window: { ...decoded.window, f34: sliders.f34, f38: sliders.f38 },
  });
}

/**
 * Clinical entry point: one calibrated capture with UI-facing status updates.
 * `auto-trigger` uses hardware trigger (CMD_B5) + frame validation.
 * `immediate` reads a frame directly (for testing).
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
      captureResult = await activeSession.armAndCapture({
        signal,
        decodeOptions: calibration,
        rezero: true,
        onCalibrating: () => onStatus?.('calibrating'),
        onArmingStart: () => onStatus?.('armed'),
        onCaptureStart: () => onStatus?.('capturing'),
      });
    } else {
      onStatus?.('capturing');
      captureResult = await activeSession.captureValidatedFrame({ signal, decodeOptions: calibration });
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

/**
 * Creates a preview renderer for the sensor.
 * Two calling conventions:
 *   - createPreviewRenderer(canvas, source?) -> CanvasRenderer (2D canvas)
 *   - createPreviewRenderer(webglCanvas, fallbackCanvas, source?) -> WebGlRenderer
 */
function createCanvasRenderer(canvas: Canvas2DLike, source: ImageSize): CanvasRenderer {
  return new CanvasRenderer(canvas, source);
}

function createWebGlRenderer(webglCanvas: WebGlCanvasLike, fallbackCanvas: Canvas2DLike, source: ImageSize): WebGlRenderer {
  // WebGlRenderer constructor: (canvas, source, fallbackCanvas)
  return new WebGlRenderer(webglCanvas, source, fallbackCanvas);
}

export function createPreviewRenderer(
  canvasOrWebgl: Canvas2DLike | WebGlCanvasLike,
  fallbackOrSource: Canvas2DLike | ImageSize = PREVIEW_SOURCE,
  source: ImageSize = PREVIEW_SOURCE,
): CanvasRenderer | WebGlRenderer {
  const isCanvas2D = 'getContext' in canvasOrWebgl && 'width' in canvasOrWebgl;
  if (isCanvas2D) {
    const canvas: Canvas2DLike = canvasOrWebgl as Canvas2DLike;
    const src: ImageSize = fallbackOrSource as ImageSize;
    const renderer = createCanvasRenderer(canvas, src);
    return renderer;
  }
  const webglCanvas: WebGlCanvasLike = canvasOrWebgl as WebGlCanvasLike;
  const fallbackCanvas: Canvas2DLike = fallbackOrSource as Canvas2DLike;
  return createWebGlRenderer(webglCanvas, fallbackCanvas, source);
}