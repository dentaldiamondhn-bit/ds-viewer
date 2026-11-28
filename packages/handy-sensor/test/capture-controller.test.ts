import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BM_REQUEST_IN,
  BM_REQUEST_OUT,
  CALIBRATION_CYCLES,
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
  TRIGGER_PIXEL_LIMIT,
  WIRE_BYTES,
} from '../src/constants.ts';
import { TransferTimeoutError, UserAbortError } from '../src/errors.ts';
import { BusyError, type DeviceInfo } from '../src/transport/SensorTransport.ts';
import {
  CaptureController,
  type TriggerTelemetry,
} from '../src/state/CaptureController.ts';

interface OutCall {
  bRequest: number;
  wIndex: number;
  data: Uint8Array;
}

interface InCall {
  bRequest: number;
  wIndex: number;
  length: number;
}

class MockPrimitive {
  readonly kind = 'webusb' as const;
  connectCalls = 0;
  disconnectCalls = 0;
  outCalls: OutCall[] = [];
  inCalls: InCall[] = [];
  bulkCalls: number[] = [];
  bulkSignals: Array<AbortSignal | undefined> = [];
  delayCalls: number[] = [];
  delaySignals: Array<AbortSignal | undefined> = [];
  inResponses = new Map<number, Uint8Array[]>();
  bulkResponses: Array<Uint8Array | Error> = [];
  onBulk?: (index: number, signal?: AbortSignal) => void;
  onDelay?: (index: number, signal?: AbortSignal) => void;
  onVendorIn?: (bRequest: number) => void;
  connectError?: Error;
  connectExistingCalls = 0;
  connectExistingResult?: DeviceInfo;

  async connect() {
    this.connectCalls += 1;
    if (this.connectError) throw this.connectError;
    return { vendorId: 0x04b4, productId: 0x0042, interface: 0 };
  }

  async disconnect() {
    this.disconnectCalls += 1;
  }

  async connectExisting() {
    this.connectExistingCalls += 1;
    return this.connectExistingResult;
  }

  async vendorOut(bRequest: number, wIndex: number, data: Uint8Array) {
    this.outCalls.push({ bRequest, wIndex, data: Uint8Array.from(data) });
  }

  async vendorIn(bRequest: number, wIndex: number, length: number) {
    this.inCalls.push({ bRequest, wIndex, length });
    this.onVendorIn?.(bRequest);
    const queued = this.inResponses.get(bRequest)?.shift();
    if (queued) return queued;
    if (bRequest === CMD_C4) return new Uint8Array(length);
    if (bRequest === CMD_B1) return new Uint8Array(length);
    return Uint8Array.of(bRequest);
  }

  async bulkInByteCount(byteCount: number, signal?: AbortSignal) {
    const index = this.bulkCalls.length;
    this.bulkCalls.push(byteCount);
    this.bulkSignals.push(signal);
    this.onBulk?.(index, signal);
    if (signal?.aborted) throw new Error('aborted');
    const response = this.bulkResponses.shift();
    if (!response) return new Uint8Array(byteCount);
    if (response instanceof Error) throw response;
    return response;
  }

  async delay(ms: number, signal?: AbortSignal) {
    const index = this.delayCalls.length;
    this.delayCalls.push(ms);
    this.delaySignals.push(signal);
    this.onDelay?.(index, signal);
    if (signal?.aborted) throw new Error('aborted');
  }

  response(bRequest: number, ...bytes: number[]) {
    if (!this.inResponses.has(bRequest)) this.inResponses.set(bRequest, []);
    this.inResponses.get(bRequest)!.push(Uint8Array.from(bytes));
  }

  commands(): string[] {
    const events: Array<{ at: number; text: string }> = [];
    for (const call of this.outCalls) {
      events.push({ at: this.outIndex.get(call)!, text: `OUT ${hex(call.bRequest)}` });
    }
    return events.sort((a, b) => a.at - b.at).map((event) => event.text);
  }

  private outIndex = new WeakMap<OutCall, number>();
}

function hex(value: number): string {
  return `0x${value.toString(16).padStart(2, '0')}`;
}

function controllerFor(primitive: MockPrimitive, maxTriggerPolls?: number) {
  return new CaptureController(primitive, {
    triggerBaseline: 0,
    triggerSampleBytes: 22528,
    thresholdBytes: 64,
    triggerPollDelayMs: 7,
    preambleDelayMs: 500,
    tailDelayMs: 500,
    recoveryDelayMs: 100,
    recoveryTailDelayMs: 100,
    maxCaptureRetries: 1,
    ...(maxTriggerPolls === undefined ? {} : { maxTriggerPolls }),
  });
}

function encodeTriggerPixel(pixel: number): [number, number] {
  const raw = Math.max(0, Math.min(4095, pixel)) * 4;
  const highPart = Math.ceil(raw / 128);
  const lowPart = highPart * 128 - raw;
  const high = (128 - highPart) & 0x7f;
  const low = (lowPart << 1) & 0xff;
  return [high, low];
}

function calibrationPayload(byteCount: number, mean: number): Uint8Array {
  const payload = new Uint8Array(byteCount);
  const [high, low] = encodeTriggerPixel(mean);
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 1200; column += 1) {
      const source = 1 + (row + 1) * 1211 + column + 9;
      payload[source * 2] = high;
      payload[source * 2 + 1] = low;
    }
  }
  return payload;
}

function calibrationPayloadWithBad(byteCount: number, mean: number, bad: number): Uint8Array {
  const payload = calibrationPayload(byteCount, mean);
  const [saturatedHigh, saturatedLow] = encodeTriggerPixel(TRIGGER_PIXEL_LIMIT + 1);
  for (let i = 0; i < bad; i += 1) {
    const row = Math.floor(i / 1200);
    const column = i % 1200;
    const source = 1 + (row + 1) * 1211 + column + 9;
    payload[source * 2] = saturatedHigh;
    payload[source * 2 + 1] = saturatedLow;
  }
  return payload;
}

async function calibratedController(
  primitive: MockPrimitive,
  baselines: number[] = [1, 1, 1],
  maxTriggerPolls?: number,
) {
  const controller = await initializedController(primitive, maxTriggerPolls);
  for (const mean of baselines) {
    primitive.bulkResponses.push(calibrationPayload(22528, mean));
  }
  const snapshot = await controller.calibrateTriggerBaseline();
  primitive.outCalls.length = 0;
  primitive.inCalls.length = 0;
  primitive.bulkCalls.length = 0;
  primitive.bulkSignals.length = 0;
  primitive.delayCalls.length = 0;
  primitive.delaySignals.length = 0;
  return { controller, snapshot };
}

async function initializedController(primitive: MockPrimitive, maxTriggerPolls?: number) {
  primitive.response(CMD_B9, 2);
  primitive.response(CMD_C3, 0);
  primitive.response(CMD_C6, 1);
  const controller = controllerFor(primitive, maxTriggerPolls);
  await controller.connect();
  await controller.initialize();
  primitive.outCalls.length = 0;
  primitive.inCalls.length = 0;
  primitive.bulkCalls.length = 0;
  primitive.bulkSignals.length = 0;
  primitive.delayCalls.length = 0;
  primitive.delaySignals.length = 0;
  return controller;
}

function triggerPayload(byteCount: number): Uint8Array {
  const payload = new Uint8Array(byteCount);
  for (let index = 0; index < payload.length; index += 2) payload[index] = 3;
  return payload;
}

function zeroPixelPayload(byteCount: number): Uint8Array {
  const payload = new Uint8Array(byteCount);
  for (let index = 0; index < payload.length; index += 2) {
    payload[index] = 0x7f;
    payload[index + 1] = 0xfe;
  }
  return payload;
}

test('initialize performs the exact vendor sequence and exposes only semantic values', async () => {
  const primitive = new MockPrimitive();
  primitive.response(CMD_B9, 2);
  primitive.response(CMD_C3, 0);
  primitive.response(CMD_C6, 1);
  const controller = controllerFor(primitive);
  await controller.connect();
  const info = await controller.initialize();

  assert.deepEqual(info, { mode: 2, binning: 0, payStatus: 1 });
  assert.deepEqual(
    primitive.inCalls.map((call) => [call.bRequest, call.wIndex, call.length]),
    [
      [CMD_B9, 0, 1],
      [CMD_C4, 0, 36],
      [CMD_B1, 0, 16],
      [CMD_C3, 0, 1],
      [CMD_C6, 0, 1],
      [CMD_BC, 0, 1],
    ],
  );
  assert.deepEqual(primitive.bulkCalls, []);
  assert.deepEqual(
    primitive.outCalls.map((call) => [call.bRequest, call.wIndex, Array.from(call.data)]),
    [[CMD_BC, 0, [0]]],
  );
  assert.equal(controller.state, 'initialized');
});

test('initialize rejects a non-full-frame mode', async () => {
  const primitive = new MockPrimitive();
  primitive.response(CMD_B9, 1);
  const controller = controllerFor(primitive);
  await controller.connect();
  await assert.rejects(controller.initialize(), /mode 2 required/);
  assert.equal(controller.state, 'error');
});

test('all operations are serialized with BusyError', async () => {
  const primitive = new MockPrimitive();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const original = primitive.vendorIn.bind(primitive);
  primitive.vendorIn = async (bRequest, wIndex, length) => {
    if (bRequest === CMD_B9) await gate;
    return original(bRequest, wIndex, length);
  };
  primitive.response(CMD_B9, 2);
  const controller = controllerFor(primitive);
  await controller.connect();
  const pending = controller.initialize();
  await assert.rejects(controller.captureFullFrame(), BusyError);
  await assert.rejects(controller.armXrayTrigger(new AbortController().signal), BusyError);
  release();
  await pending;
});

test('calibrateTriggerBaseline averages three dark cycles and rejects exposure', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  primitive.bulkResponses.push(
    calibrationPayload(22528, 100),
    calibrationPayload(22528, 110),
    calibrationPayload(22528, 120),
  );

  const snapshot = await controller.calibrateTriggerBaseline();

  assert.equal(snapshot.baseline, 110);
  assert.deepEqual(
    snapshot.cycles.map((cycle) => cycle.mean),
    [100, 110, 120],
  );
  assert.ok(snapshot.cycles.every((cycle) => cycle.bad <= TRIGGER_BAD_LIMIT));
  assert.deepEqual(
    primitive.outCalls.map((call) => [call.bRequest, Array.from(call.data)]),
    [
      [CMD_B7, [0]],
      [CMD_B5, [0]],
      [CMD_B7, [0]],
      [CMD_B5, [0]],
      [CMD_B7, [0]],
      [CMD_B5, [0]],
    ],
  );
  assert.deepEqual(
    primitive.inCalls.map((call) => [call.bRequest, call.wIndex]),
    [
      [CMD_B7, 0],
      [CMD_B8, 1],
      [CMD_B5, 0],
      [CMD_B7, 0],
      [CMD_B8, 1],
      [CMD_B5, 0],
      [CMD_B7, 0],
      [CMD_B8, 1],
      [CMD_B5, 0],
    ],
  );
  assert.deepEqual(primitive.bulkCalls, [22528, 22528, 22528]);
  assert.equal(controller.state, 'initialized');
});

test('calibration rejects when any dark cycle has bad > 50', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  primitive.bulkResponses.push(calibrationPayloadWithBad(22528, 100, TRIGGER_BAD_LIMIT + 1));

  await assert.rejects(
    controller.calibrateTriggerBaseline(),
    /exposure.*zeroing|zeroing.*exposure/,
  );
  assert.equal(controller.state, 'initialized');
});

test('armXrayTrigger uses the measured baseline and emits live telemetry', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  primitive.bulkResponses.push(
    calibrationPayload(22528, 100),
    calibrationPayload(22528, 100),
    calibrationPayload(22528, 100),
  );
  const telemetry: TriggerTelemetry[] = [];
  controller.setTriggerTelemetryListener((event) => telemetry.push(event));
  await controller.calibrateTriggerBaseline();
  telemetry.length = 0;
  primitive.outCalls.length = 0;
  primitive.inCalls.length = 0;
  primitive.bulkCalls.length = 0;
  primitive.delayCalls.length = 0;

  primitive.bulkResponses.push(calibrationPayload(22528, 110), calibrationPayload(22528, 130));
  await controller.armXrayTrigger(new AbortController().signal);

  assert.deepEqual(primitive.bulkCalls, [22528, 22528]);
  assert.equal(telemetry.length, 2);
  assert.deepEqual(telemetry[0], {
    phase: 'armed',
    baseline: 100,
    signal: 110,
    bad: 0,
    margin: 20,
    triggered: false,
  });
  assert.deepEqual(telemetry[1], {
    phase: 'armed',
    baseline: 100,
    signal: 130,
    bad: 0,
    margin: 20,
    triggered: true,
  });
  assert.equal(controller.state, 'initialized');
});

test('armXrayTrigger measures an uncalibrated dark baseline before polling', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  const telemetry: TriggerTelemetry[] = [];
  controller.setTriggerTelemetryListener((event) => telemetry.push(event));
  primitive.bulkResponses.push(
    calibrationPayload(22528, 2496),
    calibrationPayload(22528, 2497),
    calibrationPayload(22528, 2498),
    calibrationPayload(22528, 2500),
    calibrationPayload(22528, 2538),
  );

  await controller.armXrayTrigger(new AbortController().signal);

  assert.equal(controller.baselineSnapshot?.baseline, 2497);
  assert.deepEqual(
    telemetry.map((event) => [event.phase, event.baseline]),
    [
      ['calibrating', null],
      ['calibrating', null],
      ['calibrating', null],
      ['calibrating', 2497],
      ['armed', 2497],
      ['armed', 2497],
    ],
  );
  assert.deepEqual(telemetry[4], {
    phase: 'armed',
    baseline: 2497,
    signal: 2500,
    bad: 0,
    margin: 20,
    triggered: false,
  });
  assert.equal(telemetry[5]?.triggered, true);
  assert.equal(controller.state, 'initialized');
});

test('a steady dark signal cannot trigger until exposure exceeds baseline plus margin', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  const telemetry: TriggerTelemetry[] = [];
  controller.setTriggerTelemetryListener((event) => telemetry.push(event));
  primitive.bulkResponses.push(
    calibrationPayload(22528, 2497),
    calibrationPayload(22528, 2497),
    calibrationPayload(22528, 2497),
    calibrationPayload(22528, 2500),
    calibrationPayload(22528, 2500),
    calibrationPayload(22528, 2538),
  );

  await controller.armXrayTrigger(new AbortController().signal);

  const armed = telemetry.filter((event) => event.phase === 'armed');
  assert.deepEqual(
    armed.map((event) => [event.signal, event.triggered]),
    [
      [2500, false],
      [2500, false],
      [2538, true],
    ],
  );
  assert.ok(armed.every((event) => event.baseline === 2497));
  assert.deepEqual(primitive.bulkCalls, [22528, 22528, 22528, 22528, 22528, 22528]);
  assert.equal(primitive.outCalls.some((call) => call.bRequest === CMD_BE), false);
  assert.equal(primitive.outCalls.some((call) => call.bRequest === CMD_B6), false);
  assert.equal(controller.state, 'initialized');
});

test('a measured zero baseline is reused instead of recalibrating on every arm', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  primitive.bulkResponses.push(
    zeroPixelPayload(22528),
    zeroPixelPayload(22528),
    zeroPixelPayload(22528),
  );
  await controller.calibrateTriggerBaseline();
  primitive.bulkCalls.length = 0;
  primitive.outCalls.length = 0;
  primitive.inCalls.length = 0;
  primitive.bulkResponses.push(calibrationPayload(22528, 40));

  await controller.armXrayTrigger(new AbortController().signal);

  assert.equal(controller.baselineSnapshot?.baseline, 0);
  assert.deepEqual(primitive.bulkCalls, [22528]);
  assert.equal(controller.state, 'initialized');
});

test('armXrayTrigger polls the recovered cycle and stops when the trigger fires', async () => {
  const primitive = new MockPrimitive();
  const { controller } = await calibratedController(primitive, [1, 1, 1]);
  primitive.bulkResponses.push(triggerPayload(22528));

  await controller.armXrayTrigger(new AbortController().signal);

  assert.deepEqual(
    primitive.inCalls.map((call) => [call.bRequest, call.wIndex]),
    [
      [CMD_B7, 0],
      [CMD_B8, 1],
      [CMD_B5, 0],
    ],
  );
  assert.deepEqual(
    primitive.outCalls.map((call) => [call.bRequest, Array.from(call.data)]),
    [
      [CMD_B7, [0]],
      [CMD_B5, [0]],
    ],
  );
  assert.deepEqual(primitive.bulkCalls, [22528]);
  assert.equal(controller.state, 'initialized');
});

test('armXrayTrigger recovers to initialized after an unexpected 0xb5 echo', async () => {
  const primitive = new MockPrimitive();
  const { controller } = await calibratedController(primitive, [1, 1, 1]);
  primitive.response(CMD_B8, 1);
  primitive.response(CMD_B5, 0x00);
  primitive.bulkResponses.push(triggerPayload(22528));

  await assert.rejects(controller.armXrayTrigger(new AbortController().signal), /expected 0xb5 echo/);

  assert.equal(controller.state, 'initialized');
  assert.deepEqual(
    primitive.outCalls.map((call) => call.bRequest),
    [CMD_B7, CMD_B5, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
  assert.deepEqual(primitive.bulkCalls, [22528, 64, 64]);
});

test('armXrayTrigger timeout runs recovery and returns to initialized', async () => {
  const primitive = new MockPrimitive();
  const { controller } = await calibratedController(primitive, [1, 1, 1], 4);
  // Allow the three calibration cycles, then shorten only the arm polling loop.
  (controller as unknown as { maxTriggerPolls: number }).maxTriggerPolls = 1;
  primitive.response(CMD_B8, 1);
  primitive.bulkResponses.push(zeroPixelPayload(22528));

  await assert.rejects(controller.armXrayTrigger(new AbortController().signal), /xray trigger timeout/);

  assert.equal(controller.state, 'initialized');
  assert.deepEqual(primitive.bulkCalls, [22528, 64, 64]);
});

test('armXrayTrigger abort runs recovery with a fresh signal', async () => {
  const primitive = new MockPrimitive();
  const { controller } = await calibratedController(primitive, [1, 1, 1]);
  const abort = new AbortController();
  primitive.bulkResponses.push(new Uint8Array(64), new Uint8Array(64));
  primitive.onBulk = (index) => {
    if (index === 0) abort.abort();
  };

  await assert.rejects(controller.armXrayTrigger(abort.signal), /aborted/);

  assert.equal(controller.state, 'initialized');
  assert.deepEqual(primitive.bulkCalls, [22528, 64, 64]);
  assert.equal(primitive.bulkSignals[0], abort.signal);
  assert.deepEqual(primitive.bulkSignals.slice(1), [undefined, undefined]);
  assert.deepEqual(primitive.delayCalls, [100, 100, 100]);
  assert.deepEqual(primitive.delaySignals, [undefined, undefined, undefined]);
  assert.deepEqual(
    primitive.outCalls.map((call) => call.bRequest),
    [CMD_B7, CMD_B5, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
  assert.deepEqual(
    primitive.inCalls.map((call) => call.bRequest),
    [CMD_B7, CMD_B8, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
  assert.equal(primitive.disconnectCalls, 0);
});

test('captureFullFrame follows the exact preamble/read/tail sequence', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  primitive.bulkResponses.push(new Uint8Array(WIRE_BYTES));

  const wire = await controller.captureFullFrame();

  assert.equal(wire.length, WIRE_BYTES);
  assert.deepEqual(
    primitive.outCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B6, CMD_B7],
  );
  assert.deepEqual(
    primitive.inCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B7],
  );
  assert.deepEqual(primitive.bulkCalls, [WIRE_BYTES]);
  assert.deepEqual(primitive.delayCalls, [500, 500]);
  assert.equal(controller.state, 'ready');
});

test('armXrayTrigger can re-arm from ready for consecutive radiographs', async () => {
  const primitive = new MockPrimitive();
  const { controller } = await calibratedController(primitive, [1, 1, 1]);
  primitive.bulkResponses.push(
    triggerPayload(22528),
    new Uint8Array(WIRE_BYTES),
    triggerPayload(22528),
    new Uint8Array(WIRE_BYTES),
  );

  await controller.armXrayTrigger(new AbortController().signal);
  await controller.captureFullFrame();
  await controller.armXrayTrigger(new AbortController().signal);
  await controller.captureFullFrame();

  assert.deepEqual(primitive.bulkCalls, [22528, WIRE_BYTES, 22528, WIRE_BYTES]);
  assert.equal(controller.state, 'ready');
});

test('captureFullFrame treats an echo mismatch as fatal and names the expected byte', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  primitive.response(CMD_BE, 0x00);

  await assert.rejects(controller.captureFullFrame(), /expected 0xbe echo/);
  assert.equal(controller.state, 'error');
  assert.deepEqual(primitive.bulkCalls, []);
});

test('a signal aborted before capture starts issues no commands', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  const abort = new AbortController();
  abort.abort();

  await assert.rejects(controller.captureFullFrame(abort.signal), UserAbortError);

  assert.equal(controller.state, 'initialized');
  assert.deepEqual(primitive.outCalls, []);
  assert.deepEqual(primitive.bulkCalls, []);
});

test('abort during the preamble delay runs §8.5 recovery exactly once', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  const abort = new AbortController();
  primitive.onDelay = (index, signal) => {
    if (index === 0) abort.abort();
  };
  primitive.bulkResponses.push(new Uint8Array(64), new Uint8Array(64));

  await assert.rejects(controller.captureFullFrame(abort.signal), UserAbortError);

  assert.equal(controller.state, 'initialized');
  assert.deepEqual(primitive.bulkCalls, [64, 64]);
  assert.deepEqual(primitive.delayCalls, [500, 100, 100, 100]);
  assert.deepEqual(primitive.delaySignals, [abort.signal, undefined, undefined, undefined]);
  assert.deepEqual(
    primitive.outCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
  assert.deepEqual(
    primitive.inCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
});

test('abort during the 0xbe echo runs recovery with a fresh signal', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  const abort = new AbortController();
  primitive.onVendorIn = (bRequest) => {
    if (bRequest === CMD_BE) {
      abort.abort();
      throw new Error('aborted');
    }
  };
  primitive.bulkResponses.push(new Uint8Array(64), new Uint8Array(64));

  await assert.rejects(controller.captureFullFrame(abort.signal), UserAbortError);

  assert.equal(controller.state, 'initialized');
  assert.deepEqual(primitive.bulkCalls, [64, 64]);
  assert.deepEqual(primitive.delayCalls, [100, 100, 100]);
  assert.deepEqual(primitive.delaySignals, [undefined, undefined, undefined]);
  assert.deepEqual(
    primitive.outCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
  assert.deepEqual(
    primitive.inCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
});

test('non-abort bulk failure recovers and retries the full-frame read', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  primitive.bulkResponses.push(
    new Error('bulk transfer status stall'),
    new Uint8Array(64),
    new Uint8Array(64),
    new Uint8Array(WIRE_BYTES),
  );

  const wire = await controller.captureFullFrame();

  assert.equal(wire.length, WIRE_BYTES);
  assert.equal(controller.state, 'ready');
  assert.deepEqual(primitive.bulkCalls, [WIRE_BYTES, 64, 64, WIRE_BYTES]);
  assert.deepEqual(
    primitive.outCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B6, CMD_B7, CMD_BD, CMD_BC, CMD_B5, CMD_BE, CMD_B6, CMD_B7],
  );
  assert.deepEqual(
    primitive.inCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B7, CMD_BD, CMD_BC, CMD_B5, CMD_BE, CMD_B7],
  );
});

test('a device error containing cancel is not misclassified as a user abort', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  primitive.bulkResponses.push(
    new Error('device cancel status'),
    new Uint8Array(64),
    new Uint8Array(64),
    new Uint8Array(WIRE_BYTES),
  );

  const wire = await controller.captureFullFrame();

  assert.equal(wire.length, WIRE_BYTES);
  assert.equal(controller.state, 'ready');
  assert.deepEqual(primitive.bulkCalls, [WIRE_BYTES, 64, 64, WIRE_BYTES]);
});

test('calibration transfer timeout clears the baseline and runs recovery', async () => {
  const primitive = new MockPrimitive();
  const { controller, snapshot } = await calibratedController(primitive);
  assert.ok(snapshot);
  primitive.bulkResponses.push(new TransferTimeoutError());

  await assert.rejects(controller.calibrateTriggerBaseline(), /bulk transfer timed out/);

  assert.equal(controller.state, 'initialized');
  assert.equal(controller.baselineSnapshot, undefined);
  assert.deepEqual(primitive.bulkCalls, [22528, 64, 64]);
  assert.deepEqual(primitive.delayCalls, [100, 100, 100]);
  assert.deepEqual(
    primitive.outCalls.map((call) => call.bRequest),
    [CMD_B7, CMD_B5, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
  assert.deepEqual(
    primitive.inCalls.map((call) => call.bRequest),
    [CMD_B7, CMD_B8, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
});

test('user abort during calibration preserves the baseline and runs recovery', async () => {
  const primitive = new MockPrimitive();
  const { controller, snapshot } = await calibratedController(primitive);
  const abort = new AbortController();
  primitive.bulkResponses.push(new Uint8Array(64), new Uint8Array(64));
  primitive.onBulk = (index) => {
    if (index === 0) abort.abort();
  };

  await assert.rejects(controller.calibrateTriggerBaseline(abort.signal), UserAbortError);

  assert.equal(controller.state, 'initialized');
  assert.deepEqual(controller.baselineSnapshot, snapshot);
  assert.deepEqual(primitive.bulkCalls, [22528, 64, 64]);
  assert.deepEqual(
    primitive.outCalls.map((call) => call.bRequest),
    [CMD_B7, CMD_B5, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
});

test('bulk transfer timeout and user cancel both run recovery and return to initialized', async () => {
  const timeoutPrimitive = new MockPrimitive();
  const timeoutController = await initializedController(timeoutPrimitive);
  timeoutPrimitive.bulkResponses.push(
    new TransferTimeoutError(),
    new Uint8Array(64),
    new Uint8Array(64),
  );

  const timeoutError = await timeoutController.captureFullFrame().then(
    () => undefined,
    (error: unknown) => error,
  );
  assert.ok(timeoutError instanceof TransferTimeoutError);
  assert.match(timeoutError.message, /bulk transfer timed out/);
  assert.match(timeoutError.message, /abort/);

  assert.equal(timeoutController.state, 'initialized');
  assert.deepEqual(timeoutPrimitive.bulkCalls, [WIRE_BYTES, 64, 64]);
  assert.deepEqual(timeoutPrimitive.bulkSignals, [undefined, undefined, undefined]);
  assert.deepEqual(timeoutPrimitive.delayCalls, [500, 100, 100, 100]);
  assert.deepEqual(timeoutPrimitive.delaySignals, [undefined, undefined, undefined, undefined]);
  assert.deepEqual(
    timeoutPrimitive.outCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B6, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
  assert.deepEqual(
    timeoutPrimitive.inCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );

  const cancelPrimitive = new MockPrimitive();
  const cancelController = await initializedController(cancelPrimitive);
  const abort = new AbortController();
  cancelPrimitive.bulkResponses.push(new Uint8Array(64), new Uint8Array(64));
  cancelPrimitive.onBulk = (index) => {
    if (index === 0) abort.abort();
  };

  await assert.rejects(cancelController.captureFullFrame(abort.signal), /aborted/);

  assert.equal(cancelController.state, 'initialized');
  assert.deepEqual(cancelPrimitive.bulkCalls, [WIRE_BYTES, 64, 64]);
  assert.equal(cancelPrimitive.bulkSignals[0], abort.signal);
  assert.deepEqual(cancelPrimitive.bulkSignals.slice(1), [undefined, undefined]);
  assert.deepEqual(cancelPrimitive.delayCalls, [500, 100, 100, 100]);
  assert.equal(cancelPrimitive.delaySignals[0], abort.signal);
  assert.deepEqual(cancelPrimitive.delaySignals.slice(1), [undefined, undefined, undefined]);
  assert.deepEqual(
    cancelPrimitive.outCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B6, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
  assert.deepEqual(
    cancelPrimitive.inCalls.map((call) => call.bRequest),
    [CMD_BE, CMD_B7, CMD_BD, CMD_BC, CMD_B5],
  );
});

test('abort recovery failure is swallowed and the original abort is rethrown', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  const abort = new AbortController();
  primitive.response(CMD_BD, 0x00);
  primitive.onBulk = (index) => {
    if (index === 0) abort.abort();
  };

  await assert.rejects(controller.captureFullFrame(abort.signal), /aborted/);

  assert.equal(controller.state, 'initialized');
  assert.deepEqual(primitive.bulkCalls, [WIRE_BYTES]);
  assert.ok(primitive.outCalls.some((call) => call.bRequest === CMD_BD));
});

test('disconnect attempts 0xbd echo after an error then releases the device', async () => {
  const primitive = new MockPrimitive();
  const controller = await initializedController(primitive);
  primitive.response(CMD_BE, 0x00);
  await assert.rejects(controller.captureFullFrame(), /expected 0xbe echo/);

  await controller.disconnect();

  assert.deepEqual(
    primitive.outCalls.slice(-1).map((call) => [call.bRequest, Array.from(call.data)]),
    [[CMD_BD, [0]]],
  );
  assert.equal(primitive.inCalls.at(-1)!.bRequest, CMD_BD);
  assert.equal(primitive.disconnectCalls, 1);
  assert.equal(controller.state, 'disconnected');
});

test('failed connect attempts best-effort 0xbd teardown and returns to disconnected', async () => {
  const primitive = new MockPrimitive();
  primitive.connectError = new Error('open failed');
  const controller = controllerFor(primitive);

  await assert.rejects(controller.connect(), /open failed/);
  assert.equal(controller.state, 'disconnected');
  assert.deepEqual(primitive.outCalls, []);
  assert.equal(primitive.disconnectCalls, 0);
});

test('connectExisting marks connected only when an authorized device was opened', async () => {
  const primitive = new MockPrimitive();
  const info: DeviceInfo = { vendorId: 0x04b4, productId: 0x0042, interface: 0 };
  primitive.connectExistingResult = info;
  const controller = controllerFor(primitive);

  assert.deepEqual(await controller.connectExisting(), info);
  assert.equal(primitive.connectExistingCalls, 1);
  assert.equal(primitive.connectCalls, 0);
  assert.equal(controller.state, 'connected');
});

test('connectExisting stays disconnected when no authorized device is found', async () => {
  const primitive = new MockPrimitive();
  const controller = controllerFor(primitive);

  assert.equal(await controller.connectExisting(), undefined);
  assert.equal(primitive.connectExistingCalls, 1);
  assert.equal(primitive.connectCalls, 0);
  assert.equal(controller.state, 'disconnected');
});

test('vendor setup primitives use the recovered request types', async () => {
  assert.equal(BM_REQUEST_OUT, 0x40);
  assert.equal(BM_REQUEST_IN, 0xc0);
});
