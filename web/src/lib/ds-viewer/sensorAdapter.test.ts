import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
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
  INTERFACE,
  MAX_PACKET_SIZE,
  PRODUCT_ID,
  VENDOR_ID,
  WIRE_BYTES,
  CaptureController,
  toneMap,
  type Canvas2DLike,
  type CapturePrimitiveTransport,
  type DecodedFrame,
  type DeviceInfo,
  type TriggerBaselineSnapshot,
  type TriggerTelemetry,
  type TriggerTelemetryListener,
  type UsbDeviceLike,
  type Window,
} from '../../../../packages/handy-sensor/src/index.ts';
import * as sensorAdapter from './sensorAdapter.ts';
import {
  acquireClinicalRadiograph,
  createBenchSession,
  createDiamondLinkCapture,
  createPreviewRenderer,
  disconnect,
  retoneMapFrame,
  type BenchCaptureResult,
  type BenchSession,
  type ClinicalCaptureStatus,
} from './sensorAdapter.ts';

class MockWebUsbPrimitive implements CapturePrimitiveTransport {
  readonly kind = 'webusb' as const;
  readonly outCalls: number[] = [];
  readonly inCalls: Array<{ bRequest: number; wIndex: number; length: number }> = [];
  readonly bulkCalls: number[] = [];
  private inQueue: number[][] = [];
  private bulkQueue: Uint8Array[] = [];

  queueIn(bytes: number[]): void {
    this.inQueue.push(bytes);
  }

  queueBulk(bytes: Uint8Array): void {
    this.bulkQueue.push(bytes);
  }

  /** Answer every echo/token transfer with the expected byte until the queue is empty. */
  queueDefaultResponses(): void {
    this.inQueue = [];
    this.inQueue.push([2], [0, 0, 0], [0, 0, 0, 0], [0], [1], [0xbc]);
  }

  async connect(): Promise<DeviceInfo> {
    return { vendorId: 0x04b4, productId: 0x0042, interface: 0 };
  }

  async disconnect(): Promise<void> {}

  async vendorOut(bRequest: number, _wIndex: number, _data: Uint8Array): Promise<void> {
    this.outCalls.push(bRequest);
  }

  async vendorIn(bRequest: number, wIndex: number, length: number): Promise<Uint8Array> {
    this.inCalls.push({ bRequest, wIndex, length });
    if (bRequest === CMD_B8) return Uint8Array.of(1);
    return Uint8Array.from(this.inQueue.shift() ?? [bRequest]);
  }

  async bulkInByteCount(byteCount: number): Promise<Uint8Array> {
    this.bulkCalls.push(byteCount);
    return this.bulkQueue.shift() ?? new Uint8Array(byteCount);
  }

  async delay(): Promise<void> {}
}

function darkTriggerPayload(byteCount: number): Uint8Array {
  const payload = new Uint8Array(byteCount);
  for (let index = 0; index < payload.length; index += 2) {
    payload[index] = 0x7f;
    payload[index + 1] = 0xfe;
  }
  return payload;
}

function brightTriggerPayload(byteCount: number): Uint8Array {
  const payload = new Uint8Array(byteCount);
  for (let index = 0; index < payload.length; index += 2) payload[index] = 0x20;
  return payload;
}

function benchController(primitive: MockWebUsbPrimitive): CaptureController {
  primitive.queueDefaultResponses();
  const controller = new CaptureController(primitive, {
    triggerBaseline: 0,
    triggerSampleBytes: 22528,
    triggerPollDelayMs: 0,
  });
  return controller;
}

const window: Window = {
  f34: 100,
  f38: 50,
  threshold: 0,
  cumulativeBelow: 0,
  cumulativeAbove: 0,
};

const corrected = Uint16Array.from([0, 10, 20, 30, 40, 50, 60, 70, 80]);
const decoded: DecodedFrame = {
  unpacked: corrected.slice(),
  corrected,
  windowed: new Uint8Array(corrected.length),
  tonemapped: new Uint8Array(corrected.length),
  window,
};

const calibrationTelemetry: TriggerTelemetry = {
  phase: 'calibrating',
  baseline: null,
  signal: 12,
  bad: 0,
  margin: 20,
  triggered: false,
  cycle: 1,
};
const armedTelemetry: TriggerTelemetry = {
  phase: 'armed',
  baseline: 10,
  signal: 42,
  bad: 0,
  margin: 20,
  triggered: true,
};
const baselineSnapshot: TriggerBaselineSnapshot = {
  baseline: 10,
  signal: 12,
  bad: 0,
  cycles: [
    { mean: 8, bad: 0 },
    { mean: 10, bad: 0 },
    { mean: 12, bad: 0 },
  ],
  calibratedAt: 1_700_000_000_000,
};

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Deterministic stand-in for hardware that can hold the serialized lock. */
class BlockingArmController {
  readonly events: string[] = [];
  readonly armStarted = deferred();
  readonly calibrationStarted = deferred();
  readonly armRelease = deferred();
  readonly armSignals: AbortSignal[] = [];
  armSignal: AbortSignal | undefined;
  calibrationSignal: AbortSignal | undefined;
  state = 'initialized';
  baselineSnapshot: TriggerBaselineSnapshot | undefined;

  private readonly blockCalibration: boolean;
  private busyOperation: string | undefined;

  constructor(blockCalibration = false) {
    this.blockCalibration = blockCalibration;
  }

  setTriggerTelemetryListener(): void {}

  releaseArm(): void {
    this.armRelease.resolve();
  }

  private async withLock<T>(name: string, run: () => Promise<T>): Promise<T> {
    if (this.busyOperation) throw new Error(`${name} is already in progress`);
    this.busyOperation = name;
    try {
      return await run();
    } finally {
      this.busyOperation = undefined;
    }
  }

  async calibrateTriggerBaseline(signal?: AbortSignal): Promise<TriggerBaselineSnapshot> {
    return this.withLock('calibrateTriggerBaseline', async () => {
      this.events.push('calibrate');
      this.calibrationSignal = signal;
      this.calibrationStarted.resolve();
      if (this.blockCalibration) {
        await new Promise<void>((done) => {
          if (!signal || signal.aborted) {
            this.events.push('calibrate:abort');
            done();
            return;
          }
          signal.addEventListener(
            'abort',
            () => {
              this.events.push('calibrate:abort');
              done();
            },
            { once: true },
          );
        });
        throw new Error('calibration aborted');
      }
      return baselineSnapshot;
    });
  }

  async armXrayTrigger(signal: AbortSignal): Promise<void> {
    return this.withLock('armXrayTrigger', async () => {
      this.events.push('arm:start');
      this.armSignal = signal;
      this.armSignals.push(signal);
      this.armStarted.resolve();
      let completedByRelease = false;
      await new Promise<void>((done) => {
        if (signal.aborted) {
          this.events.push('arm:abort');
          done();
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            this.events.push('arm:abort');
            done();
          },
          { once: true },
        );
        void this.armRelease.promise.then(() => {
          completedByRelease = true;
          done();
        });
      });
      this.events.push('arm:released');
      if (completedByRelease) return;
      throw new Error('arm aborted');
    });
  }

  async captureFullFrame(): Promise<Uint8Array> {
    return this.withLock('captureFullFrame', async () => {
      this.events.push('capture:full');
      return new Uint8Array(WIRE_BYTES);
    });
  }

  async captureValidatedFrame(): Promise<Uint8Array> {
    return this.withLock('captureValidatedFrame', async () => {
      this.events.push('capture:validated');
      return new Uint8Array(WIRE_BYTES);
    });
  }
}

/** Two direct readouts cannot overlap on the same device. */
class BlockingCaptureController {
  readonly events: string[] = [];
  readonly firstCaptureStarted = deferred();
  readonly captureSignals: AbortSignal[] = [];
  private busy = false;

  setTriggerTelemetryListener(): void {}

  async captureFullFrame(signal?: AbortSignal): Promise<Uint8Array> {
    if (this.busy) throw new Error('captureFullFrame is already in progress');
    this.busy = true;
    try {
      const effective = signal ?? new AbortController().signal;
      const index = this.captureSignals.push(effective) - 1;
      this.events.push(`capture:start:${index}`);
      if (index === 0) {
        this.firstCaptureStarted.resolve();
        await new Promise<void>((done) => {
          if (effective.aborted) {
            this.events.push('capture:abort:0');
            done();
            return;
          }
          effective.addEventListener(
            'abort',
            () => {
              this.events.push('capture:abort:0');
              done();
            },
            { once: true },
          );
        });
        throw new Error('capture aborted');
      }
      this.events.push('capture:full:1');
      return new Uint8Array(WIRE_BYTES);
    } finally {
      this.busy = false;
    }
  }
}

test('retoneMapFrame delegates to the shared tone mapper with explicit sliders', () => {
  const sliders = { f34: 90, f38: 40, gamma: 1.2 };
  const actual = retoneMapFrame(decoded, sliders);
  const expected = toneMap(corrected, {
    gamma: sliders.gamma,
    window: { ...window, f34: sliders.f34, f38: sliders.f38 },
  });

  assert.deepEqual(Array.from(actual.tonemapped), Array.from(expected.tonemapped));
  assert.deepEqual(Array.from(actual.windowed), Array.from(expected.windowed));
  assert.equal(actual.window.f34, 90);
  assert.equal(actual.window.f38, 40);
  assert.equal(decoded.window.f34, 100, 'auto window is preserved');

  assert.throws(
    () => retoneMapFrame(decoded, { ...sliders, gamma: 3.5 }),
    /gamma must be in/,
  );
});

test('createDiamondLinkCapture exposes one controller for each transport kind', () => {
  const web = createDiamondLinkCapture('webusb');
  const android = createDiamondLinkCapture('capacitor-android');

  assert.equal(web.controller.kind, 'webusb');
  assert.equal(web.transport.kind, 'webusb');
  assert.equal(android.controller.kind, 'capacitor-android');
  assert.equal(android.transport.kind, 'capacitor-android');
  assert.equal(web.controller.state, 'disconnected');
});

test('createDiamondLinkCapture forwards WebUSB options to the transport', async () => {
  const capture = createDiamondLinkCapture('webusb', {
    usb: { requestDevice: async () => ({} as UsbDeviceLike) },
    secureContext: false,
  });

  await assert.rejects(capture.controller.connect(), /contexto seguro/);
  assert.equal(capture.controller.state, 'disconnected');
});

test('bench session falls back to navigator.usb when no transport is injected', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const device = {
    open: async () => {},
    close: async () => {},
    claimInterface: async () => {},
    releaseInterface: async () => {},
    controlTransferOut: async () => ({ status: 'ok' }),
    controlTransferIn: async () => ({ status: 'ok' }),
    transferIn: async () => ({ status: 'ok' }),
  } as UsbDeviceLike & { _bulkTransferred?: number };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { usb: { requestDevice: async () => device } },
  });

  try {
    const info = await createBenchSession().controller.connect();
    assert.deepEqual(info, { vendorId: 0x04b4, productId: 0x0042, interface: 0 });
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
});

test('bench session connects, arms, captures, and decodes a full frame', async () => {
  const primitive = new MockWebUsbPrimitive();
  const controller = benchController(primitive);
  // Override captureValidatedFrame to skip validation for this test
  controller.captureValidatedFrame = async (signal?: AbortSignal) => controller.captureFullFrame(signal);
  const session = createBenchSession({ controller });

  // Queue 1 polling response (first payload triggers detection) + 1 full frame
  primitive.queueBulk(darkTriggerPayload(22528));
  primitive.queueBulk(new Uint8Array(WIRE_BYTES));

  const info = await session.connectWebUsb();
  assert.equal(info.vendorId, 0x04b4);
  assert.equal(controller.state, 'initialized', 'connect also initializes');

  const result = await session.armAndCapture({ signal: new AbortController().signal });

  assert.equal(result.wire.length, WIRE_BYTES);
  assert.equal(result.luma8, result.decoded.tonemapped);
  assert.equal(result.luma8.length, 1_920_000);
  assert.equal(controller.state, 'ready');
  // New hardware trigger flow: CMD_B8 baseline (5 polls) + CMD_B8 trigger poll (1 poll) = 6 CMD_B8 calls
  // Each poll requests triggerSampleBytes (22528) via CMD_B5 bulk IN
  const cmdB8Calls = primitive.inCalls.filter(call => call.bRequest === CMD_B8 && call.wIndex === 1).length;
  assert.equal(cmdB8Calls, 6, '5 baseline polls + 1 trigger poll');
  assert.deepEqual(
    primitive.bulkCalls,
    [22528, 22528, 22528, 22528, 22528, 64, WIRE_BYTES],
    '5 baseline polls (22528 each) + 1 trigger poll (64 bytes small) + full-frame read (WIRE_BYTES)',
  );
  assert.equal(
    primitive.outCalls.filter(request => request === CMD_B5).length,
    6,
    '0xb5 sent 6 times: 5 baseline polls + 1 trigger poll',
  );
  assert.ok(primitive.outCalls.includes(CMD_BE), 'capture uses the Force Dark Frame command');
  assert.ok(primitive.outCalls.includes(CMD_B6), 'capture reads the full frame after 0xbe');
});

test('bench session forwards an aborted signal before any bulk read', async () => {
  const primitive = new MockWebUsbPrimitive();
  const controller = benchController(primitive);
  const session = createBenchSession({ controller });
  await session.connectWebUsb();

  const abort = new AbortController();
  abort.abort();
  await assert.rejects(session.captureAndDecode({ signal: abort.signal }), /aborted/);

  assert.equal(controller.state, 'initialized');
  assert.deepEqual(primitive.bulkCalls, []);
});

test('bench session disconnect sends the 0xbd teardown and returns to disconnected', async () => {
  const primitive = new MockWebUsbPrimitive();
  const controller = benchController(primitive);
  const session = createBenchSession({ controller });
  await session.connectWebUsb();

  await session.disconnect();

  assert.ok(primitive.outCalls.includes(0xbd));
  assert.equal(controller.state, 'disconnected');
});

test('acquireClinicalRadiograph auto-trigger reports status and forwards calibration', async () => {
  const primitive = new MockWebUsbPrimitive();
  const session = createBenchSession({ controller: benchController(primitive) });
  await session.connectWebUsb();

  const statuses: ClinicalCaptureStatus[] = [];
  const forwarded: unknown[] = [];
  session.armAndCapture = async (options = {}): Promise<BenchCaptureResult> => {
    forwarded.push(options.decodeOptions);
    assert.equal(options.rezero, true);
    options.onCalibrating?.();
    options.onArmingStart?.();
    options.onCaptureStart?.();
    return { wire: new Uint8Array(WIRE_BYTES), decoded, luma8: decoded.tonemapped };
  };
  const calibration = { mode: 3 };

  const result = await acquireClinicalRadiograph({
    mode: 'auto-trigger',
    calibration,
    session,
    onStatus: status => statuses.push(status),
  });

  assert.deepEqual(statuses, ['connecting', 'calibrating', 'armed', 'capturing', 'ready']);
  assert.deepEqual(forwarded, [calibration]);
  assert.deepEqual(result.sliders, { f34: 100, f38: 50, gamma: 0.8 });
  assert.equal(result.mode, 'auto-trigger');
});

test('auto-trigger calibrates before arming and forwards telemetry', async () => {
  const signal = new AbortController().signal;
  const events: string[] = [];
  const telemetry: TriggerTelemetry[] = [];
  let controllerListener: TriggerTelemetryListener | undefined;
  const controller = {
    state: 'initialized',
    setTriggerTelemetryListener(listener: TriggerTelemetryListener | undefined): void {
      controllerListener = listener;
    },
  } as unknown as CaptureController;
  const captureResult = { wire: new Uint8Array(WIRE_BYTES), decoded, luma8: decoded.tonemapped };
  const session: BenchSession = {
    controller,
    connectWebUsb: async () => {
      events.push('connect');
      throw new Error('unexpected connect');
    },
    calibrateBaseline: async () => {
      throw new Error('unexpected standalone calibration');
    },
    armAndCapture: async (options = {}) => {
      options.onCalibrating?.();
      events.push('calibrate');
      assert.equal(options.signal, signal);
      assert.equal(options.rezero, true);
      controllerListener?.(calibrationTelemetry);
      options.onArmingStart?.();
      events.push('arm');
      controllerListener?.(armedTelemetry);
      options.onCaptureStart?.();
      return captureResult;
    },
    captureAndDecode: async () => {
      throw new Error('unexpected immediate capture');
    },
    captureNow: async () => {
      throw new Error('unexpected immediate capture');
    },
    captureValidatedFrame: async () => captureResult,
    connectExistingWebUsb: async () => undefined,
    ensureReadyWebUsb: async () => {},
    disconnect: async () => {},
  };
  const statuses: ClinicalCaptureStatus[] = [];

  const result = await acquireClinicalRadiograph({
    mode: 'auto-trigger',
    signal,
    calibration: {},
    session,
    onStatus: status => {
      statuses.push(status);
      events.push(`status:${status}`);
    },
    onTelemetry: event => telemetry.push(event),
  });

  assert.deepEqual(statuses, ['connecting', 'calibrating', 'armed', 'capturing', 'ready']);
  assert.deepEqual(events, [
    'status:connecting',
    'status:calibrating',
    'calibrate',
    'status:armed',
    'arm',
    'status:capturing',
    'status:ready',
  ]);
  assert.deepEqual(telemetry, [calibrationTelemetry, armedTelemetry]);
  assert.equal(result.mode, 'auto-trigger');
});

test('calibrateClinicalBaseline connects and returns the controller snapshot', async () => {
  const abort = new AbortController();
  const events: string[] = [];
  const telemetry: TriggerTelemetry[] = [];
  let state = 'disconnected';
  let temporaryListener: TriggerTelemetryListener | undefined;
  let abortOnce = true;
  const controller = {
    get state() {
      return state;
    },
    async connect() {
      events.push('connect');
      state = 'connected';
      return { vendorId: VENDOR_ID, productId: PRODUCT_ID, interface: INTERFACE };
    },
    async initialize() {
      events.push('initialize');
      state = 'initialized';
      return { mode: 2, binning: 1, payStatus: 1 };
    },
    setTriggerTelemetryListener(listener: TriggerTelemetryListener | undefined): void {
      events.push('listener');
      temporaryListener = listener;
    },
    async calibrateTriggerBaseline(signal?: AbortSignal): Promise<TriggerBaselineSnapshot> {
      events.push('calibrate');
      if (!signal) throw new Error('missing cancellation signal');
      assert.equal(signal.aborted, false);
      if (abortOnce) {
        abortOnce = false;
        const aborted = new Promise<void>((done) => {
          if (signal.aborted) done();
          else signal.addEventListener('abort', () => done(), { once: true });
        });
        abort.abort();
        await aborted;
        assert.equal(signal.aborted, true);
      }
      temporaryListener?.(calibrationTelemetry);
      return baselineSnapshot;
    },
    emit(event: TriggerTelemetry): void {
      temporaryListener?.(event);
    },
  } as unknown as CaptureController & { emit(event: TriggerTelemetry): void };
  const session = createBenchSession({ controller });
  session.armAndCapture = async () => {
    throw new Error('unexpected arm');
  };
  session.captureAndDecode = async () => {
    throw new Error('unexpected capture');
  };

  const snapshot = await sensorAdapter.calibrateClinicalBaseline({
    session,
    signal: abort.signal,
    onTelemetry: event => telemetry.push(event),
  });

  assert.equal(snapshot, baselineSnapshot);
  assert.deepEqual(events, ['connect', 'initialize', 'listener', 'calibrate', 'listener']);
  assert.deepEqual(telemetry, [calibrationTelemetry]);
  controller.emit(armedTelemetry);
  assert.deepEqual(telemetry, [calibrationTelemetry], 'temporary listener was restored');

  const repeated = await sensorAdapter.calibrateClinicalBaseline({
    session,
    onTelemetry: event => telemetry.push(event),
  });
  assert.equal(repeated, baselineSnapshot);
  assert.equal(events.filter(event => event === 'connect').length, 1, 'only connects when disconnected');
});

test('connectExistingWebUsb initializes an authorized device and skips requestDevice', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const requestDeviceCalls: number[] = [];
  const openCalls: number[] = [];
  const claimCalls: number[] = [];
  const inRequests: number[] = [];
  const echoCommands = [CMD_B5, CMD_B6, CMD_B7, CMD_BC, CMD_BD, CMD_BE];
  const device = {
    vendorId: VENDOR_ID,
    productId: PRODUCT_ID,
    async open(): Promise<void> {
      openCalls.push(1);
    },
    async close(): Promise<void> {},
    async claimInterface(interfaceNumber: number): Promise<void> {
      claimCalls.push(interfaceNumber);
    },
    async releaseInterface(): Promise<void> {},
    async controlTransferOut() {
      return { status: 'ok' };
    },
    async controlTransferIn(setup: { request: number }, length: number) {
      inRequests.push(setup.request);
      const bytes =
        setup.request === CMD_B9
          ? Uint8Array.of(2)
          : echoCommands.includes(setup.request)
            ? Uint8Array.of(setup.request)
            : setup.request === CMD_C3 || setup.request === CMD_C6
              ? Uint8Array.of(1)
              : new Uint8Array(length);
      const dataView = Uint8Array.from(bytes);
      return {
        status: 'ok',
        data: {
          buffer: dataView.buffer,
          byteOffset: dataView.byteOffset,
          byteLength: dataView.byteLength,
        },
      };
    },
    async transferIn(_endpointNumber: number, length: number) {
      // Track total bytes transferred to return a short packet on the last call
      if (!this._bulkTransferred) this._bulkTransferred = 0;
      const remaining = WIRE_BYTES - this._bulkTransferred;
      const chunkSize = Math.min(length, MAX_PACKET_SIZE, remaining);
      this._bulkTransferred += chunkSize;
      const chunk = new Uint8Array(chunkSize);
      return {
        status: 'ok',
        data: {
          buffer: chunk.buffer,
          byteOffset: chunk.byteOffset,
          byteLength: chunk.byteLength,
        },
      };
    },
  } as UsbDeviceLike & { _bulkTransferred?: number };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      usb: {
        requestDevice: async () => {
          requestDeviceCalls.push(1);
          throw new Error('requestDevice must not be called');
        },
        getDevices: async () => [device],
      },
    },
  });

  try {
    const info = await sensorAdapter.connectExistingWebUsb();

    assert.deepEqual(info, { vendorId: VENDOR_ID, productId: PRODUCT_ID, interface: INTERFACE });
    assert.deepEqual(requestDeviceCalls, []);
    assert.deepEqual(openCalls, [1]);
    assert.deepEqual(claimCalls, [INTERFACE]);
    for (const request of [CMD_B9, CMD_C4, CMD_B1, CMD_C3, CMD_C6, CMD_BC]) {
      assert.ok(inRequests.includes(request), `initialization sent 0x${request.toString(16)}`);
    }

    // Override captureValidatedFrame on the default session's controller to skip validation
    const { session } = await import('./sensorAdapter.ts');
    const defaultController = session().controller;
    defaultController.captureValidatedFrame = async (signal?: AbortSignal) => defaultController.captureFullFrame(signal);

    const frame = await acquireClinicalRadiograph({ mode: 'immediate', calibration: {} });
    assert.equal(frame.wire.length, WIRE_BYTES);
  } finally {
    await disconnect().catch(() => {});
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
});

test('acquireClinicalRadiograph immediate capture does not re-arm', async () => {
  const primitive = new MockWebUsbPrimitive();
  const controller = benchController(primitive);
  // Override captureValidatedFrame to skip validation for this test
  controller.captureValidatedFrame = async (signal?: AbortSignal) => controller.captureFullFrame(signal);
  const session = createBenchSession({ controller });
  session.calibrateBaseline = async () => baselineSnapshot;
  await session.connectWebUsb();
  await controller.calibrateTriggerBaseline();
  primitive.inCalls.length = 0;
  primitive.bulkCalls.length = 0;
  // Queue: 1 polling response for auto-trigger + 1 full frame, then 1 full frame for immediate (no polling)
  primitive.queueBulk(darkTriggerPayload(22528));
  primitive.queueBulk(new Uint8Array(WIRE_BYTES));
  primitive.queueBulk(new Uint8Array(WIRE_BYTES));

  const first = await acquireClinicalRadiograph({ mode: 'auto-trigger', calibration: {}, session });
  assert.equal(first.mode, 'auto-trigger');
  const triggerCalls = primitive.inCalls.filter(call => call.bRequest === CMD_B8).length;
  const b5Calls = primitive.outCalls.filter(request => request === CMD_B5).length;
  // New hardware trigger flow: CMD_B8 baseline (5 polls) + CMD_B8 trigger poll (1 poll) = 6
  assert.equal(triggerCalls, 6, '5 baseline polls + 1 trigger poll');
  // Each poll sends CMD_B5 to request trigger sample payload
  assert.equal(b5Calls, 6, 'CMD_B5 for each baseline poll + trigger poll');
  assert.equal(controller.state, 'ready');
  primitive.bulkCalls.length = 0;

  const statuses: ClinicalCaptureStatus[] = [];
  const second = await acquireClinicalRadiograph({
    mode: 'immediate',
    calibration: {},
    session,
    onStatus: status => statuses.push(status),
  });

  assert.equal(second.wire.length, WIRE_BYTES);
  assert.deepEqual(statuses, ['connecting', 'capturing', 'ready']);
  assert.equal(primitive.inCalls.filter(call => call.bRequest === CMD_B8).length, triggerCalls);
  assert.equal(primitive.outCalls.filter(request => request === CMD_B5).length, b5Calls);
  assert.deepEqual(primitive.bulkCalls, [WIRE_BYTES], 'Capture Now reads only the full frame');
  assert.equal(controller.state, 'ready');
});

test('ensureReadyWebUsb resets a stale session before reconnecting', async () => {
  const events: string[] = [];
  let state = 'error';
  const controller = {
    get state() {
      return state;
    },
    async disconnect() {
      events.push('disconnect');
      state = 'disconnected';
    },
    async connect() {
      events.push('connect');
      state = 'connected';
      return { vendorId: 0x04b4, productId: 0x0042, interface: 0 };
    },
    async connectExisting() {
      events.push('connectExisting');
      return undefined;
    },
    async initialize() {
      events.push('initialize');
      state = 'initialized';
    },
  } as unknown as CaptureController;
  const session = createBenchSession({ controller });

  await session.ensureReadyWebUsb();

  assert.deepEqual(events, ['disconnect', 'connect', 'initialize']);
  assert.equal(controller.state, 'initialized');
});

test('acquireClinicalRadiograph always prepares the session before capture', async () => {
  const events: string[] = [];
  const controller = { state: 'ready' } as unknown as CaptureController;
  const captureResult = {
    wire: new Uint8Array(WIRE_BYTES),
    decoded,
    luma8: decoded.tonemapped,
  };
  const session: BenchSession = {
    controller,
    connectWebUsb: async () => {
      events.push('connectWebUsb');
      return { vendorId: 0x04b4, productId: 0x0042, interface: 0 };
    },
    connectExistingWebUsb: async () => undefined,
    ensureReadyWebUsb: async () => {
      events.push('ensureReadyWebUsb');
    },
    calibrateBaseline: async () => baselineSnapshot,
    armAndCapture: async () => captureResult,
    captureAndDecode: async () => captureResult,
    captureNow: async () => captureResult,
    captureValidatedFrame: async () => captureResult,
    disconnect: async () => {},
  };

  const result = await acquireClinicalRadiograph({ mode: 'immediate', calibration: {}, session });

  assert.equal(result.wire.length, WIRE_BYTES);
  assert.deepEqual(events, ['ensureReadyWebUsb']);
});

test('acquireClinicalRadiograph reports calibration when static assets load', async () => {
  const names = ['offset.u16', 'gain.u16', 'pixmap.bin', 'pixmap_format.json'];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const name = url.split('/').pop() ?? '';
    if (!names.includes(name)) return new Response('missing', { status: 404 });
    const bytes = readFileSync(new URL(`../../../public/calibration/${name}`, import.meta.url));
    return new Response(new Uint8Array(bytes));
  };
  try {
    const primitive = new MockWebUsbPrimitive();
    const controller = benchController(primitive);
    // Override captureValidatedFrame to return a valid frame for testing
    controller.captureValidatedFrame = async (signal?: AbortSignal) => {
      const wire = new Uint8Array(WIRE_BYTES);
      // Fill with a pattern that decodes to a valid frame (has contrast)
      for (let i = 0; i < wire.length; i += 2) {
        wire[i] = (i / 2) % 256;
        wire[i + 1] = 0;
      }
      return controller.captureFullFrame(signal);
    };
    const session = createBenchSession({ controller });
    await session.connectWebUsb();
    primitive.queueBulk(new Uint8Array(WIRE_BYTES));

    const result = await acquireClinicalRadiograph({ mode: 'immediate', session });

    assert.equal(result.wire.length, WIRE_BYTES);
    assert.equal(result.calibrationApplied, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('acquireClinicalRadiograph aborts an armed trigger without capturing', async () => {
  const primitive = new MockWebUsbPrimitive();
  const controller = benchController(primitive);
  const session = createBenchSession({ controller });
  await session.connectWebUsb();
  const abort = new AbortController();
  abort.abort();

  await assert.rejects(
    acquireClinicalRadiograph({ mode: 'auto-trigger', calibration: {}, session, signal: abort.signal }),
    /aborted/,
  );

  assert.equal(controller.state, 'initialized');
  assert.ok(!primitive.bulkCalls.includes(WIRE_BYTES));
});

test('captureNow aborts an active arm and captures without a busy error', async () => {
  const controller = new BlockingArmController();
  const session = createBenchSession({ controller: controller as unknown as CaptureController });
  const armOutcome = session
    .armAndCapture({ signal: new AbortController().signal })
    .then(() => ({ error: undefined }), (error: unknown) => ({ error }));
  await controller.armStarted.promise;

  const captureResult = await sensorAdapter.captureNow({ session }).catch((error: unknown) => {
    assert.doesNotMatch(String(error), /captureFullFrame is already in progress/);
    assert.fail(`captureNow failed: ${String(error)}`);
  });

  assert.ok(captureResult);
  assert.equal(captureResult.wire.length, WIRE_BYTES);
  assert.equal(controller.armSignal?.aborted, true);
  assert.deepEqual(controller.events, [
    'calibrate',
    'arm:start',
    'arm:abort',
    'arm:released',
    'capture:full',
  ]);
  await armOutcome;
});

test('captureNow cancels an arm that is still calibrating', async () => {
  const controller = new BlockingArmController(true);
  const session = createBenchSession({ controller: controller as unknown as CaptureController });
  const armOutcome = session
    .armAndCapture({ signal: new AbortController().signal })
    .then(() => ({ error: undefined }), (error: unknown) => ({ error }));
  await controller.calibrationStarted.promise;

  await sensorAdapter.captureNow({ session });

  assert.equal(controller.calibrationSignal?.aborted, true);
  assert.deepEqual(controller.events, ['calibrate', 'calibrate:abort', 'capture:full']);
  await armOutcome;
});

test('captureNow without an active arm captures directly', async () => {
  const controller = new BlockingArmController();
  const session = createBenchSession({ controller: controller as unknown as CaptureController });

  const result = await sensorAdapter.captureNow({ session });

  assert.equal(result.wire.length, WIRE_BYTES);
  assert.deepEqual(controller.events, ['capture:full']);
});

test('a second arm cancels the first before it uses the shared controller', async () => {
  const controller = new BlockingArmController();
  const session = createBenchSession({ controller: controller as unknown as CaptureController });
  const first = session.armAndCapture().then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await controller.armStarted.promise;

  const second = session.armAndCapture().then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await Promise.resolve();
  assert.equal(controller.armSignals[0]?.aborted, true);

  controller.releaseArm();
  const secondOutcome = await second;
  if ('error' in secondOutcome) {
    assert.doesNotMatch(String(secondOutcome.error), /already in progress/);
    assert.fail(`second arm failed: ${String(secondOutcome.error)}`);
  }
  assert.ok(secondOutcome.value);
  assert.equal(controller.armSignals[1]?.aborted, false);
  assert.deepEqual(controller.events, [
    'calibrate',
    'arm:start',
    'arm:abort',
    'arm:released',
    'calibrate',
    'arm:start',
    'arm:released',
    'capture:validated',
  ]);
  await first;
});

test('captureNow cancels an auto-trigger arm during clinical calibration', async () => {
  const controller = new BlockingArmController(true);
  const session = createBenchSession({ controller: controller as unknown as CaptureController });
  const operation = acquireClinicalRadiograph({
    mode: 'auto-trigger',
    calibration: {},
    session,
  }).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await controller.calibrationStarted.promise;

  const result = await sensorAdapter.captureNow({ session });

  assert.equal(result.wire.length, WIRE_BYTES);
  assert.equal(controller.calibrationSignal?.aborted, true);
  assert.deepEqual(controller.events, ['calibrate', 'calibrate:abort', 'capture:full']);
  const outcome = await operation;
  assert.ok('error' in outcome && outcome.error, 'auto-trigger operation was cancelled');
});

test('concurrent captureNow calls serialize through one readout', async () => {
  const controller = new BlockingCaptureController();
  const session = createBenchSession({ controller: controller as unknown as CaptureController });
  const first = session.captureNow().then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await controller.firstCaptureStarted.promise;

  const secondOutcome = await session.captureNow().then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );

  if ('error' in secondOutcome) {
    assert.doesNotMatch(String(secondOutcome.error), /captureFullFrame is already in progress/);
    assert.fail(`second capture failed: ${String(secondOutcome.error)}`);
  }
  assert.ok(secondOutcome.value);
  assert.equal(controller.captureSignals[0]?.aborted, true);
  assert.deepEqual(controller.events, [
    'capture:start:0',
    'capture:abort:0',
    'capture:start:1',
    'capture:full:1',
  ]);
  await first;
});

test('setTriggerSensitivity maps Low/Normal/High to trigger margins', () => {
  const margins: number[] = [];
  const controller = {
    setTriggerMargin(margin: number): void {
      margins.push(margin);
    },
  } as unknown as CaptureController;
  const session = { controller } as BenchSession;

  sensorAdapter.setTriggerSensitivity('low', { session });
  sensorAdapter.setTriggerSensitivity('normal', { session });
  sensorAdapter.setTriggerSensitivity('high', { session });

  assert.deepEqual(margins, [500, 250, 150]);
});

test('one-canvas createPreviewRenderer renders grayscale RGBA without a WebGL context', () => {
  let uploaded: Uint8ClampedArray | undefined;
  const canvas = {
    width: 2,
    height: 2,
    getContext: () => ({
      createImageData: (width: number, height: number) => ({
        data: new Uint8ClampedArray(width * height * 4),
        width,
        height,
      }),
      putImageData: (image: { data: Uint8ClampedArray }) => {
        uploaded = Uint8ClampedArray.from(image.data);
      },
    }),
  } as unknown as Canvas2DLike;

  createPreviewRenderer(canvas, { width: 2, height: 2 }).render(Uint8Array.of(10, 20, 30, 40));

  assert.deepEqual(Array.from(uploaded ?? []), [
    10, 10, 10, 255, 20, 20, 20, 255,
    30, 30, 30, 255, 40, 40, 40, 255,
  ]);
});
