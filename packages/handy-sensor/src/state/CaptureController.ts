import {
  CLINICAL_TRIGGER_WAIT_MS,
  CMD_B1,
  CMD_B5,
  CMD_B6,
  CMD_B7,
  CMD_B8,
  CMD_B9,
  CMD_BC,
  CMD_BD,
  CMD_BE,
  CMD_C3,
  CMD_C4,
  CMD_C6,
  TRIGGER_BAD_LIMIT,
  TRIGGER_MARGIN_DEFAULT,
  TRIGGER_PIXEL_LIMIT,
  WIRE_BYTES,
  WIRE_WORDS_PER_ROW,
  PIXEL_WORD_OFFSET,
} from '../constants.ts';
import { TransferTimeoutError, UserAbortError } from '../errors.ts';
import {
  BusyError,
  type DeviceInfo,
  type InitInfo,
  type SensorTransport,
  type UsbPrimitiveTransport,
} from '../transport/SensorTransport.ts';

export type CaptureState =
  | 'disconnected'
  | 'connected'
  | 'initializing'
  | 'initialized'
  | 'armed'
  | 'capturing'
  | 'decoding'
  | 'ready'
  | 'recovering'
  | 'error';

export interface CapturePrimitiveTransport extends UsbPrimitiveTransport {
  readonly kind: 'webusb' | 'capacitor-android';
  connect(): Promise<DeviceInfo>;
  connectExisting?(): Promise<DeviceInfo | undefined>;
  disconnect(): Promise<void>;
}

export interface TriggerTelemetry {
  phase: 'calibrating' | 'armed';
  baseline: number | null;
  signal: number;
  /** Running maximum for the current arm session; falls back to `signal`. */
  peakSignal?: number;
  bad: number;
  margin: number;
  triggered: boolean;
  cycle?: number;
}

export interface TriggerSample {
  mean: number;
  bad: number;
}

export interface TriggerBaselineSnapshot {
  baseline: number;
  signal: number;
  bad: number;
  cycles: readonly TriggerSample[];
  calibratedAt: number;
}

export type TriggerTelemetryListener = (telemetry: TriggerTelemetry) => void;

export interface CaptureControllerOptions {
  width?: number;
  marker?: number;
  triggerBaseline?: number;
  triggerMargin?: number;
  triggerSampleBytes?: number;
  triggerPollDelayMs?: number;
  triggerWaitTimeoutMs?: number;
  maxTriggerPolls?: number;
  preambleDelayMs?: number;
  tailDelayMs?: number;
  recoveryDelayMs?: number;
  recoveryTailDelayMs?: number;
  thresholdBytes?: number;
  maxCaptureRetries?: number;
  onTriggerTelemetry?: TriggerTelemetryListener;
}

function hex(value: number): string {
  return `0x${value.toString(16).padStart(2, '0')}`;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new UserAbortError();
}

function isAbortRecovery(error: unknown): boolean {
  return error instanceof UserAbortError || error instanceof TransferTimeoutError;
}

/**
 * Platform transports outside this package may still emit plain abort errors.
 * An aborted signal is authoritative; device message text never is.
 */
function normalizeAbort(error: unknown, signal?: AbortSignal): unknown {
  if (isAbortRecovery(error)) return error;
  if (signal?.aborted) {
    return new UserAbortError(error instanceof Error ? error.message : String(error), error);
  }
  return error;
}

/**
 * Serializes every USB operation and owns the recovered state machine.
 * The controller never stores the redacted device-info bytes from 0xb1.
 */
export class CaptureController implements SensorTransport {
  readonly kind: 'webusb' | 'capacitor-android';
  private currentState: CaptureState = 'disconnected';
  private activeOperation: string | undefined;
  private deviceOpened = false;
  private readonly width: number;
  private readonly marker: number;
  private readonly configuredBaseline: number;
  private triggerBaseline: number;
  private baselineMeasured = false;
  private triggerMargin: number;
  private readonly triggerSampleBytes: number;
  private readonly triggerPollDelayMs: number;
  private readonly triggerWaitTimeoutMs: number;
  private readonly maxTriggerPolls: number;
  private readonly preambleDelayMs: number;
  private readonly tailDelayMs: number;
  private readonly recoveryDelayMs: number;
  private readonly recoveryTailDelayMs: number;
  private readonly thresholdBytes: number;
  private readonly maxCaptureRetries: number;
  private readonly transport: CapturePrimitiveTransport;
  private baseline: TriggerBaselineSnapshot | undefined;
  private readonly optionTriggerTelemetry?: TriggerTelemetryListener;
  private mutableTriggerTelemetry?: TriggerTelemetryListener;

  constructor(transport: CapturePrimitiveTransport, options: CaptureControllerOptions = {}) {
    this.transport = transport;
    this.kind = transport.kind;
    this.width = options.width ?? 1200;
    this.marker = options.marker ?? 1;
    this.configuredBaseline = options.triggerBaseline ?? 0;
    this.triggerBaseline = this.configuredBaseline;
    this.triggerMargin = options.triggerMargin ?? TRIGGER_MARGIN_DEFAULT;
    this.triggerSampleBytes = options.triggerSampleBytes ?? 22528;
    this.triggerPollDelayMs = options.triggerPollDelayMs ?? 30;
    this.triggerWaitTimeoutMs = options.triggerWaitTimeoutMs ?? CLINICAL_TRIGGER_WAIT_MS;
    this.maxTriggerPolls = options.maxTriggerPolls ?? 1000;
    this.preambleDelayMs = options.preambleDelayMs ?? 500;
    this.tailDelayMs = options.tailDelayMs ?? 500;
    this.recoveryDelayMs = options.recoveryDelayMs ?? 100;
    this.recoveryTailDelayMs = options.recoveryTailDelayMs ?? 100;
    this.thresholdBytes =
      options.thresholdBytes ??
      Math.floor((10 * (this.width + 25)) / 1024) * 1024;
    this.maxCaptureRetries = options.maxCaptureRetries ?? 2;
    this.optionTriggerTelemetry = options.onTriggerTelemetry;
  }

  get state(): CaptureState {
    return this.currentState;
  }

  get baselineSnapshot(): TriggerBaselineSnapshot | undefined {
    return this.baseline;
  }

  setTriggerTelemetryListener(listener: TriggerTelemetryListener | undefined): void {
    this.mutableTriggerTelemetry = listener;
  }

  /** Adjusts the exposure threshold between arm attempts without a new session. */
  setTriggerMargin(margin: number): void {
    if (!Number.isFinite(margin) || margin < 0) {
      throw new RangeError('trigger margin must be a non-negative finite number');
    }
    this.triggerMargin = margin;
  }

  private notifyTriggerTelemetry(telemetry: TriggerTelemetry): void {
    this.optionTriggerTelemetry?.(telemetry);
    this.mutableTriggerTelemetry?.(telemetry);
  }

  private async serialize<T>(operation: string, work: () => Promise<T>): Promise<T> {
    if (this.activeOperation) throw new BusyError(this.activeOperation);
    this.activeOperation = operation;
    try {
      return await work();
    } finally {
      this.activeOperation = undefined;
    }
  }

  private async vendorOut(bRequest: number, data: Uint8Array, wIndex = 0): Promise<void> {
    throwIfAborted();
    await this.transport.vendorOut(bRequest, wIndex, data);
  }

  private async echoIn(bRequest: number, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    const response = await this.transport.vendorIn(bRequest, 0, 1);
    if (response[0] !== bRequest) {
      throw new Error(`expected ${hex(bRequest)} echo`);
    }
  }

  private async outEcho(bRequest: number, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    await this.vendorOut(bRequest, Uint8Array.of(0));
    await this.echoIn(bRequest, signal);
  }

  private delay(ms: number, signal?: AbortSignal): Promise<void> {
    return this.transport.delay(ms, signal);
  }

  private bestEffortTeardown(): Promise<void> {
    return this.outEcho(CMD_BD).catch(() => {});
  }

  async connect(): Promise<DeviceInfo> {
    return this.serialize('connect', async () => {
      try {
        const info = await this.transport.connect();
        this.deviceOpened = true;
        this.currentState = 'connected';
        return info;
      } catch (error) {
        if (this.deviceOpened) await this.bestEffortTeardown();
        this.deviceOpened = false;
        this.currentState = 'disconnected';
        throw error;
      }
    });
  }

  async connectExisting(): Promise<DeviceInfo | undefined> {
    return this.serialize('connectExisting', async () => {
      const info = await this.transport.connectExisting?.();
      if (!info) return undefined;
      this.deviceOpened = true;
      this.currentState = 'connected';
      return info;
    });
  }

  async initialize(): Promise<InitInfo> {
    return this.serialize('initialize', async () => {
      if (this.currentState !== 'connected') {
        throw new Error(`cannot initialize from ${this.currentState}`);
      }
      this.currentState = 'initializing';
      try {
        const modeResponse = await this.transport.vendorIn(CMD_B9, 0, 1);
        const mode = modeResponse[0];
        if (mode === undefined) throw new Error('mode response is empty');
        await this.transport.vendorIn(CMD_C4, 0, 36);
        await this.transport.vendorIn(CMD_B1, 0, 16);
        const binningResponse = await this.transport.vendorIn(CMD_C3, 0, 1);
        const payResponse = await this.transport.vendorIn(CMD_C6, 0, 1);
        const binning = binningResponse[0];
        const payStatus = payResponse[0];
        if (binning === undefined || payStatus === undefined) {
          throw new Error('initialization response is incomplete');
        }
        await this.outEcho(CMD_BC);
        if (mode !== 2) throw new Error(`mode 2 required, received ${mode}`);
        this.currentState = 'initialized';
        return { mode, binning, payStatus };
      } catch (error) {
        this.currentState = 'error';
        throw error;
      }
    });
  }

  private measureTrigger(payload: Uint8Array, signal?: AbortSignal): TriggerSample {
    let bad = 0;
    let sum = 0;
    for (let row = 0; row < 8; row += 1) {
      for (let column = 0; column < this.width; column += 1) {
        throwIfAborted(signal);
        const source =
          this.marker + (row + 1) * WIRE_WORDS_PER_ROW + column + PIXEL_WORD_OFFSET;
        const high = payload[source * 2] ?? 0;
        const low = payload[source * 2 + 1] ?? 0;
        const pixel =
          ((((128 - (high & 0x7f)) << 7) - (low >> 1)) >>> 0) >> 2;
        if (pixel > TRIGGER_PIXEL_LIMIT) bad += 1;
        sum += pixel;
      }
    }
    const mean = Math.trunc((2 * sum) / (16 * this.width));
    return { mean, bad };
  }

  private async sampleTrigger(signal?: AbortSignal): Promise<TriggerSample | undefined> {
    throwIfAborted(signal);
    await this.outEcho(CMD_B7, signal);
    const ready = await this.transport.vendorIn(CMD_B8, 1, 1);
    if (ready[0] === 0 || ready[0] === undefined) {
      await this.delay(this.triggerPollDelayMs, signal);
      return undefined;
    }
    await this.vendorOut(CMD_B5, Uint8Array.of(0));
    const payload = await this.transport.bulkInByteCount(
      this.triggerSampleBytes,
      signal,
      this.triggerWaitTimeoutMs,
    );
    await this.echoIn(CMD_B5, signal);
    return this.measureTrigger(payload, signal);
  }

  /**
   * `0xb5` blocks on the bulk-IN pipe until X-ray flux arrives, so a dark
   * baseline cannot be sampled with that command. Reset to the configured
   * baseline without issuing any USB traffic; the armed wait below is the
   * hardware's own trigger.
   */
  async calibrateTriggerBaseline(signal?: AbortSignal): Promise<TriggerBaselineSnapshot> {
    return this.serialize('calibrateTriggerBaseline', async () => {
      throwIfAborted(signal);
      this.triggerBaseline = this.configuredBaseline;
      this.baselineMeasured = false;
      const snapshot: TriggerBaselineSnapshot = {
        baseline: this.triggerBaseline,
        signal: 0,
        bad: 0,
        cycles: Object.freeze([]),
        calibratedAt: Date.now(),
      };
      this.baseline = snapshot;
      this.notifyTriggerTelemetry({
        phase: 'calibrating',
        baseline: null,
        signal: 0,
        peakSignal: 0,
        bad: 0,
        margin: this.triggerMargin,
        triggered: false,
      });
      return snapshot;
    });
  }

  async armXrayTrigger(signal: AbortSignal): Promise<void> {
    return this.serialize('armXrayTrigger', async () => {
      const reusable =
        this.currentState === 'initialized' ||
        this.currentState === 'armed' ||
        this.currentState === 'ready';
      if (!reusable) throw new Error(`cannot arm from ${this.currentState}`);
      this.currentState = 'armed';

      // 0xb5 blocks until X-ray flux arrives. Bound that wait to the clinical
      // window and forward an operator Cancel into the same abort signal.
      const wait = new AbortController();
      const forwardAbort = () => wait.abort();
      if (signal.aborted) wait.abort();
      else signal.addEventListener('abort', forwardAbort, { once: true });
      const waitTimer = setTimeout(() => wait.abort(), this.triggerWaitTimeoutMs);
      // Keep the last known reading so even a gated 0xb8 poll (which returns
      // no 0xb5 packet) emits a heartbeat the UI can display.
      let lastSignal = 0;
      let lastBad = 0;
      let peakSignal = 0;
      try {
        for (let poll = 0; poll < this.maxTriggerPolls; poll += 1) {
          throwIfAborted(wait.signal);
          const sample = await this.sampleTrigger(wait.signal);
          if (sample) {
            lastSignal = sample.mean;
            lastBad = sample.bad;
            peakSignal = Math.max(peakSignal, sample.mean);
          }
          if (sample && !this.baselineMeasured) {
            // The first returned packet is the resting sensor state. A 0xb8
            // gate alone cannot distinguish dark from exposure, so learn this
            // mean once and require a real rise before capturing.
            this.triggerBaseline = sample.mean;
            this.baselineMeasured = true;
            this.baseline = {
              baseline: sample.mean,
              signal: sample.mean,
              bad: sample.bad,
              cycles: Object.freeze([{ ...sample }]),
              calibratedAt: Date.now(),
            };
          }
          const triggered =
            sample !== undefined &&
            this.baselineMeasured &&
            sample.bad <= TRIGGER_BAD_LIMIT &&
            sample.mean > this.triggerBaseline + this.triggerMargin;
          this.notifyTriggerTelemetry({
            phase: 'armed',
            baseline: this.baselineMeasured ? this.triggerBaseline : null,
            signal: lastSignal,
            peakSignal,
            bad: lastBad,
            margin: this.triggerMargin,
            triggered,
            cycle: poll + 1,
          });
          if (triggered) {
            this.currentState = 'initialized';
            return;
          }
        }
        throw new Error('xray trigger timeout');
      } catch (error) {
        // A timeout, bad echo or aborted poll can leave the sensor mid-read.
        // Recover from every failure so the next arm/Capture Now starts clean.
        return this.recoverAfterAbort(normalizeAbort(error, wait.signal));
      } finally {
        clearTimeout(waitTimer);
        signal.removeEventListener('abort', forwardAbort);
      }
    });
  }

  private async recoverAfterAbort(error: unknown): Promise<never> {
    this.currentState = 'initialized';
    try {
      await this.recover();
    } catch {
      this.currentState = 'initialized';
    }
    throw error;
  }

  private async recover(signal?: AbortSignal): Promise<void> {
    this.currentState = 'recovering';
    await this.outEcho(CMD_B7, signal);
    await this.outEcho(CMD_BD, signal);
    await this.delay(this.recoveryDelayMs, signal);
    await this.outEcho(CMD_BC, signal);
    await this.delay(this.recoveryTailDelayMs, signal);
    await this.vendorOut(CMD_B5, Uint8Array.of(0));
    await this.transport.bulkInByteCount(this.thresholdBytes, signal);
    await this.transport.bulkInByteCount(this.thresholdBytes, signal);
    await this.echoIn(CMD_B5, signal);
    await this.delay(this.recoveryTailDelayMs, signal);
    this.currentState = 'initialized';
  }

  async captureFullFrame(signal?: AbortSignal): Promise<Uint8Array> {
    return this.serialize('captureFullFrame', async () => {
      const reusable =
        this.currentState === 'initialized' ||
        this.currentState === 'ready' ||
        this.currentState === 'armed';
      if (!reusable) throw new Error(`cannot capture from ${this.currentState}`);
      // A signal already aborted on entry issued no commands, so there is no
      // mid-command state to flush. In-flight aborts are recovered below.
      const abortedOnEntry = signal?.aborted === true;
      if (abortedOnEntry) {
        this.currentState = 'initialized';
        throw new UserAbortError();
      }

      for (let attempt = 0; attempt <= this.maxCaptureRetries; attempt += 1) {
        this.currentState = 'capturing';
        try {
          await this.outEcho(CMD_BE, signal);
          await this.delay(this.preambleDelayMs, signal);
          await this.vendorOut(CMD_B6, Uint8Array.of(0));
          let wire: Uint8Array;
          try {
            wire = await this.transport.bulkInByteCount(WIRE_BYTES, signal);
          } catch (error) {
            const classified = normalizeAbort(error, signal);
            // Aborts own a single recovery in the outer catch; only device
            // failures are recovered here and retried.
            if (isAbortRecovery(classified)) throw classified;
            if (attempt >= this.maxCaptureRetries) throw classified;
            await this.recover(signal);
            continue;
          }
          await this.delay(this.tailDelayMs, signal);
          await this.outEcho(CMD_B7, signal);
          this.currentState = 'decoding';
          this.currentState = 'ready';
          return wire;
        } catch (error) {
          const classified = normalizeAbort(error, signal);
          if (isAbortRecovery(classified)) return this.recoverAfterAbort(classified);
          this.currentState = 'error';
          throw classified;
        }
      }
      throw new Error('capture retry limit reached');
    });
  }

  async disconnect(): Promise<void> {
    return this.serialize('disconnect', async () => {
      if (this.deviceOpened) await this.bestEffortTeardown();
      try {
        await this.transport.disconnect();
      } finally {
        this.deviceOpened = false;
        this.currentState = 'disconnected';
      }
    });
  }
}
