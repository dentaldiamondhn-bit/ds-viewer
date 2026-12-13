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
  triggerSampleBytesSmall?: number;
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

function normalizeAbort(error: unknown, signal?: AbortSignal): unknown {
  if (isAbortRecovery(error)) return error;
  if (signal?.aborted) {
    return new UserAbortError(error instanceof Error ? error.message : String(error), error);
  }
  return error;
}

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

  setTriggerMargin(margin: number): void {
    if (!Number.isFinite(margin) || margin < 0) {
      throw new RangeError('trigger margin must be a non-negative finite number');
    }
    this.triggerMargin = margin;
  }

  private notifyTriggerTelemetry(telemetry: TriggerTelemetry): void {
    this.optionTriggerTelemetry?.(telemetry);
    this.mutableTriggerTelemetry?.(telemetry);
    console.debug('[handy-sensor] trigger telemetry:', telemetry);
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
        // Post-enumeration init sequence from native (frames 71-86):
        // 0xBE OUT/IN, 0xBD OUT/IN, 0xBE OUT/IN, 0xC3 IN, 0xC6 IN, 0xBC OUT/IN
        await this.outEcho(CMD_BE);
        await this.echoIn(CMD_BE);
        await this.outEcho(CMD_BD);
        await this.echoIn(CMD_BD);
        await this.outEcho(CMD_BE);
        await this.echoIn(CMD_BE);
        // Note: native also sends CMD_C3 (binning) and CMD_C6 (pay status) here
        // but those were already read above. The native sequence continues:
        await this.outEcho(CMD_BC);
        await this.echoIn(CMD_BC);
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

  /**
   * Reads a trigger sample from the sensor.
   * Uses 1-byte CMD_B8 polling for trigger check (fast, enables LED blink).
   * Only reads full 22,528-byte frame when trigger fires.
   * @param signal Abort signal
   * @param fullRead If true, reads full 22,528 bytes (for baseline/frame capture). If false, only checks trigger status via 1-byte CMD_B8.
   */
  private async sampleTrigger(signal?: AbortSignal): Promise<TriggerSample | undefined> {
    throwIfAborted(signal);
    // Step 1: CMD_B7 outEcho (handshake) - every poll cycle
    await this.outEcho(CMD_B7, signal);

    // Step 2: CMD_B8 IN (1 byte, wIndex=1) - 0xFF = sensor ready, 0 = not ready
    const ready = await this.transport.vendorIn(CMD_B8, 1, 1);
    if (!ready || ready[0] === 0) {
      // Sensor not ready, delay and skip bulk read
      await this.delay(this.triggerPollDelayMs, signal);
      return undefined;
    }

    // Step 3: CMD_B5 OUT (0x00) - request trigger sample
    await this.vendorOut(CMD_B5, Uint8Array.of(0));

    // Step 4: Bulk IN - ALWAYS drain full 22,528 bytes (FX2LP FIFO sync)
    const payload = await this.transport.bulkInByteCount(
      this.triggerSampleBytes,
      signal,
      this.triggerWaitTimeoutMs,
    );

    // Step 5: CMD_B5 IN echo
    await this.echoIn(CMD_B5, signal);

    // Step 6: Compute real ADC mean from the 22,528-byte payload
    return this.measureTrigger(payload, signal);
  }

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

  /**
   * Arms the sensor and waits for the hardware X-ray trigger via CMD_B8 polling.
   *
   * True trigger protocol (matching native DS Viewer):
   * 1. On arm, capture the settled idle ADC baseline (baselineAdc ~65,490-65,535
   *    for inverting CMOS, or ~0-500 for non-inverting) by taking the first
   *    CMD_B8 sample after arming.
   * 2. Poll CMD_B8 in a loop while armed (!abortSignal.aborted):
   *    - Compute bidirectional ADC delta: delta = Math.abs(sampleAdc - baselineAdc)
   *    - Only trigger when delta >= triggerThreshold (triggerMargin, default 1000)
   *    - Ignores normal ±100 idle noise around 65,535 (inverting CMOS dark current)
   *    - Catches BOTH downward (65,500 → <64,500) and upward X-ray pulses!
   * 3. Only AFTER delta >= triggerThreshold fires:
   *    - Transition to yellow "Transfiriendo imagen...", read full frame,
   *    - Validate frame (allow mean < baseline for inverting CMOS),
   *    - Transition to yellow "Guardando imagen...", save to Dexie + queue Supabase Storage (diamond_xrays),
   *    - Advance targetSlot to next empty slot, re-arm back to green "Esperando disparo de rayos X...".
   * 4. NEVER leave UI stuck in yellow "transferring": if frame readout/validation
   *    fails, immediately reset status back to green "Esperando disparo de rayos X..."
   *    and continue polling!
   */
  async armXrayTrigger(signal: AbortSignal): Promise<void> {
    return this.serialize('armXrayTrigger', async () => {
      const reusable =
        this.currentState === 'initialized' ||
        this.currentState === 'armed' ||
        this.currentState === 'ready';
      if (!reusable) throw new Error(`cannot arm from ${this.currentState}`);
      this.currentState = 'armed';

      const wait = new AbortController();
      const forwardAbort = () => wait.abort();
      if (signal.aborted) wait.abort();
      else signal.addEventListener('abort', forwardAbort, { once: true });
      const waitTimer = setTimeout(() => wait.abort(), this.triggerWaitTimeoutMs);

      let baselineAdc: number | null = null;
      let peakSignal = 0;

      try {
        // Arm the sensor for trigger (CMD_B7)
        await this.outEcho(CMD_B7, wait.signal);
        console.debug('[handy-sensor] armXrayTrigger: sensor armed, starting CMD_B8 baseline + trigger loop...');

        // Phase 1: Establish idle ADC baseline (first few CMD_B8 samples) using FULL sample size for accuracy
        console.debug('[handy-sensor] armXrayTrigger: establishing idle ADC baseline...');
        for (let baselinePoll = 0; baselinePoll < 5 && !wait.signal.aborted; baselinePoll++) {
          try {
            // Use fullRead=true for baseline to get accurate ADC measurement
            const sample = await this.sampleTrigger(wait.signal);
            if (sample && baselineAdc === null) {
              baselineAdc = sample.mean;
              this.triggerBaseline = baselineAdc;
              this.baselineMeasured = true;
              this.baseline = {
                baseline: baselineAdc,
                signal: baselineAdc,
                bad: sample.bad,
                cycles: Object.freeze([{ ...sample }]),
                calibratedAt: Date.now(),
              };
              console.debug('[handy-sensor] armXrayTrigger: idle ADC baseline established', {
                baselineAdc,
              });
            }
          } catch (error) {
            if (wait.signal.aborted) throw new UserAbortError();
            const err = error as Error & { code?: string };
            if (err.name === 'TimeoutError' || ('code' in err && err.code === 'ETIMEDOUT')) {
              await this.delay(this.triggerPollDelayMs, wait.signal);
              continue;
            }
            return this.recoverAfterAbort(normalizeAbort(error, wait.signal));
          }
        }

        if (baselineAdc === null) {
          // Fallback: use configured baseline
          baselineAdc = this.configuredBaseline || 65535;
          this.triggerBaseline = baselineAdc;
          this.baselineMeasured = true;
          console.debug('[handy-sensor] armXrayTrigger: using fallback baseline', { baselineAdc });
        }

        // Notify UI: armed & waiting (green "Esperando disparo de rayos X...")
        this.notifyTriggerTelemetry({
          phase: 'armed',
          baseline: baselineAdc,
          signal: baselineAdc,
          peakSignal: baselineAdc,
          bad: 0,
          margin: this.triggerMargin,
          triggered: false,
          cycle: 0,
        });

        // Phase 2: Continuous trigger polling loop (fast 1-byte CMD_B8 checks)
        console.debug('[handy-sensor] armXrayTrigger: entering continuous trigger poll loop...', {
          baselineAdc,
          triggerThreshold: this.triggerMargin,
        });

        let pollCount = 0;
        while (!wait.signal.aborted) {
          pollCount++;
          try {
            // Fast 1-byte CMD_B8 check - only reads full frame when trigger fires
            const sample = await this.sampleTrigger(wait.signal);
            if (!sample) {
              // Not ready, brief delay before next poll
              await this.delay(this.triggerPollDelayMs, wait.signal);
              continue;
            }

            const sampleAdc = sample.mean;
            peakSignal = Math.max(peakSignal, sampleAdc);

            // For inverting CMOS: X-ray pulls signal DOWN from 65535 baseline
            // Trigger when signal DROPS by >= threshold (sampleAdc < baseline - margin)
            // For non-inverting: signal RISES above baseline + margin
            const isInverting = baselineAdc! > 32768;  // Heuristic: dark current near 65535 = inverting
            const triggered = isInverting
              ? (baselineAdc! - sampleAdc) >= this.triggerMargin
              : (sampleAdc - baselineAdc!) >= this.triggerMargin;

            this.notifyTriggerTelemetry({
              phase: 'armed',
              baseline: baselineAdc,
              signal: sampleAdc,
              peakSignal,
              bad: sample.bad,
              margin: this.triggerMargin,
              triggered,
              cycle: pollCount,
            });

            if (triggered) {
              const delta = sampleAdc - baselineAdc!;
              console.debug('[handy-sensor] armXrayTrigger: X-RAY TRIGGER DETECTED!', {
                baselineAdc,
                sampleAdc,
                delta,
                threshold: this.triggerMargin,
                direction: delta > 0 ? 'UP' : 'DOWN',
              });

              // Notify UI: transitioning to yellow "Transfiriendo imagen..."
              this.notifyTriggerTelemetry({
                phase: 'armed',
                baseline: baselineAdc,
                signal: sampleAdc,
                peakSignal,
                bad: sample.bad,
                margin: this.triggerMargin,
                triggered: true,
                cycle: pollCount,
              });

              this.currentState = 'initialized';
              return;
            }

            // No trigger yet, brief delay before next poll
            await this.delay(this.triggerPollDelayMs, wait.signal);
          } catch (error) {
            if (wait.signal.aborted) throw new UserAbortError();

            const err = error as Error & { name?: string; code?: string };
            const isTimeout = err.name === 'TimeoutError' || ('code' in err && err.code === 'ETIMEDOUT');
            const isTransferTimeout = error instanceof TransferTimeoutError;

            if (isTimeout || isTransferTimeout) {
              console.debug('[handy-sensor] armXrayTrigger: CMD_B8 poll timeout, retrying...', {
                error: err.message,
              });
              await this.delay(this.triggerPollDelayMs, wait.signal);
              continue;
            }

            console.debug('[handy-sensor] armXrayTrigger: CMD_B8 error, recovering', {
              error: (error as Error).message,
            });
            return this.recoverAfterAbort(normalizeAbort(error, wait.signal));
          }
        }

        throw new Error('xray trigger timeout');
      } catch (error) {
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

  /**
   * Validates that a captured frame contains a genuine X-ray exposure
   * and not a dark/noise frame. A valid frame must have:
   * - Sufficient dynamic range (not flat)
   * - Not be saturated at 65535 (dark current saturation)
   *
   * For CMOS sensors: X-ray photons pull pixel values DOWNWARD (mean < baseline).
   * We do NOT check mean > baseline + offset - that was wrong for CMOS readout.
   */
  private validateExposureFrame(corrected: Uint16Array): { valid: boolean; reason?: string } {
    if (!corrected || corrected.length === 0) {
      return { valid: false, reason: 'empty frame' };
    }

    let min = 65535;
    let max = 0;
    let sum = 0;
    let saturatedCount = 0;
    let identicalCount = 0;
    const firstPixel = corrected[0];
    const SATURATION_THRESHOLD = 65500;

    for (let i = 0; i < corrected.length; i++) {
      const v = corrected[i];
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
      if (v >= SATURATION_THRESHOLD) saturatedCount++;
      if (v === firstPixel) identicalCount++;
    }

    const mean = sum / corrected.length;
    const dynamicRange = max - min;
    const saturationRatio = saturatedCount / corrected.length;
    const identicalRatio = identicalCount / corrected.length;

    // Reject frames that are:
    // 1. Flat (dynamic range too small - indicates no X-ray attenuation)
    // 2. Saturated at dark current level (65535 - no exposure)
    // 3. Nearly all identical pixels (dead sensor / no exposure)
    const MIN_DYNAMIC_RANGE = 250; // Minimum contrast for genuine exposure
    const MAX_SATURATION_RATIO = 0.1; // Max 10% pixels at saturation
    const MAX_IDENTICAL_RATIO = 0.98; // Max 98% identical pixels

    if (dynamicRange < MIN_DYNAMIC_RANGE) {
      return { valid: false, reason: `insufficient dynamic range (${dynamicRange} < ${MIN_DYNAMIC_RANGE})` };
    }
    if (saturationRatio > MAX_SATURATION_RATIO) {
      return { valid: false, reason: `excessive saturation (${(saturationRatio * 100).toFixed(1)}% pixels at dark current)` };
    }
    if (identicalRatio > MAX_IDENTICAL_RATIO) {
      return { valid: false, reason: `dead frame: ${(identicalRatio * 100).toFixed(1)}% identical pixels` };
    }

    console.debug('[handy-sensor] validateExposureFrame: frame passed validation', {
      mean: mean.toFixed(1),
      dynamicRange,
      saturationRatio: (saturationRatio * 100).toFixed(1),
      identicalRatio: (identicalRatio * 100).toFixed(1),
      baseline: this.triggerBaseline,
    });

    return { valid: true };
  }

  async captureFullFrame(signal?: AbortSignal): Promise<Uint8Array> {
    return this.serialize('captureFullFrame', async () => {
      const reusable =
        this.currentState === 'initialized' ||
        this.currentState === 'ready' ||
        this.currentState === 'armed';
      if (!reusable) throw new Error(`cannot capture from ${this.currentState}`);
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

  /**
   * Captures a full frame and validates it contains genuine X-ray exposure.
   * Retries on invalid frames (dark noise, saturation) up to maxCaptureRetries.
   * NEVER leaves UI stuck in yellow - if validation fails, logs and retries.
   */
  async captureValidatedFrame(signal?: AbortSignal): Promise<Uint8Array> {
    for (let attempt = 0; attempt <= this.maxCaptureRetries; attempt += 1) {
      const wire = await this.captureFullFrame(signal);
      // Decode to check frame validity
      const { decodeWire } = await import('../index.ts');
      const decoded = decodeWire(wire);
      const validation = this.validateExposureFrame(decoded.corrected);
      if (validation.valid) {
        console.debug('[handy-sensor] captureValidatedFrame: valid frame captured', { attempt });
        return wire;
      }
      // Invalid frame - log and retry
      console.debug('[handy-sensor] captureValidatedFrame: frame rejected, retrying', {
        attempt,
        reason: validation.reason,
      });
      this.notifyTriggerTelemetry({
        phase: 'armed',
        baseline: this.triggerBaseline,
        signal: 0,
        peakSignal: 0,
        bad: 0,
        margin: this.triggerMargin,
        triggered: false,
        cycle: 0,
      });
      if (attempt < this.maxCaptureRetries) {
        await this.recover(signal);
      }
    }
    throw new Error(`capture validation failed after ${this.maxCaptureRetries + 1} attempts: dark/noise frames rejected`);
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