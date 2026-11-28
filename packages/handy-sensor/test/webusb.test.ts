import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BULK_ENDPOINT_NUMBER,
  MAX_PACKET_SIZE,
  PRODUCT_ID,
  VENDOR_ID,
} from '../src/constants.ts';
import { TransferTimeoutError, UserAbortError } from '../src/errors.ts';
import {
  WebUsbTransport,
  type UsbDeviceLike,
  type UsbSetup,
} from '../src/transport/WebUsbTransport.ts';

interface ControlOutCall {
  setup: UsbSetup;
  data: Uint8Array;
}

interface TransferCall {
  endpoint: number;
  length: number;
}

class MockUsbDevice {
  openCalls = 0;
  closeCalls = 0;
  claimCalls: number[] = [];
  releaseCalls: number[] = [];
  outCalls: ControlOutCall[] = [];
  inCalls: Array<{ setup: UsbSetup; length: number }> = [];
  transferCalls: TransferCall[] = [];
  inResponses: Array<{ status: string; bytes?: number[] }> = [];
  bulkResponses: Array<{ status: string; bytes?: number[] }> = [];
  afterTransfer?: () => void;
  openError?: Error;
  pendingTransfer?: boolean;
  vendorId?: number;
  productId?: number;

  async open(): Promise<void> {
    this.openCalls += 1;
    if (this.openError) throw this.openError;
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
  }

  async claimInterface(interfaceNumber: number): Promise<void> {
    this.claimCalls.push(interfaceNumber);
  }

  async releaseInterface(interfaceNumber: number): Promise<void> {
    this.releaseCalls.push(interfaceNumber);
  }

  async controlTransferOut(setup: UsbSetup, data: Uint8Array) {
    this.outCalls.push({ setup, data: Uint8Array.from(data) });
    return { status: 'ok', bytesWritten: data.byteLength };
  }

  async controlTransferIn(setup: UsbSetup, length: number) {
    this.inCalls.push({ setup, length });
    const response = this.inResponses.shift() ?? { status: 'ok', bytes: [] };
    return { status: response.status, data: asDataView(response.bytes ?? []) };
  }

  async transferIn(endpoint: number, length: number) {
    this.transferCalls.push({ endpoint, length });
    if (this.pendingTransfer) return new Promise<never>(() => {});
    const response = this.bulkResponses.shift() ?? { status: 'ok', bytes: [] };
    this.afterTransfer?.();
    return { status: response.status, data: asDataView(response.bytes ?? []) };
  }
}

function asDataView(bytes: number[]): { buffer: ArrayBuffer; byteOffset: number; byteLength: number } {
  const array = Uint8Array.from(bytes);
  return { buffer: array.buffer, byteOffset: array.byteOffset, byteLength: array.byteLength };
}

function mockUsb(device: UsbDeviceLike, captured: { filters?: unknown[] } = {}) {
  return {
    async requestDevice(options: { filters: unknown[] }) {
      captured.filters = options.filters;
      return device;
    },
  };
}

test('WebUsbTransport requires an available navigator.usb', async () => {
  const transport = new WebUsbTransport({ usb: undefined, secureContext: true });
  await assert.rejects(transport.connect(), /WebUSB is unavailable/);
});

test('WebUsbTransport requires a secure context', async () => {
  const device = new MockUsbDevice();
  const transport = new WebUsbTransport({ usb: mockUsb(device), secureContext: false });
  await assert.rejects(transport.connect(), /secure context/);
  assert.equal(device.openCalls, 0);
});

test('WebUsbTransport opens and claims filtered interface zero', async () => {
  const device = new MockUsbDevice();
  const captured: { filters?: unknown[] } = {};
  const transport = new WebUsbTransport({ usb: mockUsb(device, captured), secureContext: true });
  const info = await transport.connect();

  assert.deepEqual(captured.filters, [{ vendorId: VENDOR_ID, productId: PRODUCT_ID }]);
  assert.equal(device.openCalls, 1);
  assert.deepEqual(device.claimCalls, [0]);
  assert.deepEqual(info, { vendorId: VENDOR_ID, productId: PRODUCT_ID, interface: 0 });
});

test('WebUsbTransport closes a device whose open failed', async () => {
  const device = new MockUsbDevice();
  device.openError = new Error('open failed');
  const transport = new WebUsbTransport({ usb: mockUsb(device), secureContext: true });
  await assert.rejects(transport.connect(), /open failed/);
  assert.equal(device.closeCalls, 1);
  assert.deepEqual(device.claimCalls, []);
});

test('WebUsbTransport vendorOut uses the vendor/device/out setup', async () => {
  const device = new MockUsbDevice();
  const transport = new WebUsbTransport({ usb: mockUsb(device), secureContext: true });
  await transport.connect();
  await transport.vendorOut(0xbe, 0, Uint8Array.of(0x00));

  assert.deepEqual(device.outCalls[0]!.setup, {
    requestType: 'vendor',
    recipient: 'device',
    request: 0xbe,
    value: 0,
    index: 0,
  });
  assert.deepEqual(Array.from(device.outCalls[0]!.data), [0]);
});

test('WebUsbTransport vendorIn rejects non-ok status and returns echo bytes', async () => {
  const device = new MockUsbDevice();
  device.inResponses.push({ status: 'stall' });
  const transport = new WebUsbTransport({ usb: mockUsb(device), secureContext: true });
  await transport.connect();
  await assert.rejects(transport.vendorIn(0xb7, 0, 1), /control transfer in status stall/);

  device.inResponses.push({ status: 'ok', bytes: [0xb7] });
  assert.deepEqual(Array.from(await transport.vendorIn(0xb7, 0, 1)), [0xb7]);
  assert.deepEqual(device.inCalls[1]!.setup, {
    requestType: 'vendor',
    recipient: 'device',
    request: 0xb7,
    value: 0,
    index: 0,
  });
});

test('WebUsbTransport bulk loop passes WebUSB endpoint number 2, not descriptor address 0x82', async () => {
  const device = new MockUsbDevice();
  device.bulkResponses.push(
    { status: 'ok', bytes: Array.from({ length: MAX_PACKET_SIZE }, (_, index) => index & 0xff) },
    { status: 'ok', bytes: [0xaa, 0xbb] },
  );
  const transport = new WebUsbTransport({ usb: mockUsb(device), secureContext: true });
  await transport.connect();
  const payload = await transport.bulkInByteCount(MAX_PACKET_SIZE + 2);

  assert.equal(payload.length, MAX_PACKET_SIZE + 2);
  assert.equal(payload[MAX_PACKET_SIZE], 0xaa);
  assert.equal(payload[MAX_PACKET_SIZE + 1], 0xbb);
  assert.equal(BULK_ENDPOINT_NUMBER, 2);
  assert.deepEqual(device.transferCalls, [
    { endpoint: BULK_ENDPOINT_NUMBER, length: MAX_PACKET_SIZE },
    { endpoint: BULK_ENDPOINT_NUMBER, length: 2 },
  ]);
});

test('WebUsbTransport bulk loop rejects early termination and extra bytes', async () => {
  const early = new MockUsbDevice();
  early.bulkResponses.push({ status: 'ok', bytes: [1, 2] });
  const earlyTransport = new WebUsbTransport({ usb: mockUsb(early), secureContext: true });
  await earlyTransport.connect();
  await assert.rejects(earlyTransport.bulkInByteCount(4), /bulk transfer ended early/);

  const extra = new MockUsbDevice();
  extra.bulkResponses.push({ status: 'ok', bytes: [1, 2, 3] });
  const extraTransport = new WebUsbTransport({ usb: mockUsb(extra), secureContext: true });
  await extraTransport.connect();
  await assert.rejects(extraTransport.bulkInByteCount(2), /bulk transfer returned extra bytes/);
});

test('WebUsbTransport bulk loop and delay honor AbortSignal', async () => {
  const device = new MockUsbDevice();
  device.bulkResponses.push({ status: 'ok', bytes: [1, 2] });
  const controller = new AbortController();
  device.afterTransfer = () => controller.abort();
  const transport = new WebUsbTransport({ usb: mockUsb(device), secureContext: true });
  await transport.connect();
  const bulkError = await transport.bulkInByteCount(4, controller.signal).then(
    () => undefined,
    (failure: unknown) => failure,
  );
  assert.ok(bulkError instanceof UserAbortError);
  assert.match(bulkError.message, /aborted/);

  const delayController = new AbortController();
  setTimeout(() => delayController.abort(), 5);
  const delayError = await transport.delay(1000, delayController.signal).then(
    () => undefined,
    (failure: unknown) => failure,
  );
  assert.ok(delayError instanceof UserAbortError);
  assert.match(delayError.message, /aborted/);
});

test('WebUsbTransport releases the interface and closes on disconnect', async () => {
  const device = new MockUsbDevice();
  const transport = new WebUsbTransport({ usb: mockUsb(device), secureContext: true });
  await transport.connect();
  await transport.disconnect();

  assert.deepEqual(device.releaseCalls, [0]);
  assert.equal(device.closeCalls, 1);
});

test('bulk transfer rejects on timeout instead of waiting forever', { timeout: 1000 }, async () => {
  const device = new MockUsbDevice();
  device.pendingTransfer = true;
  const transport = new WebUsbTransport({
    usb: mockUsb(device),
    secureContext: true,
    bulkTimeoutMs: 5,
  });
  await transport.connect();

  const error = await transport.bulkInByteCount(1).then(
    () => undefined,
    (failure: unknown) => failure,
  );
  assert.ok(error instanceof TransferTimeoutError);
  assert.equal(error.message, 'bulk transfer timed out (abort recovery)');
  assert.deepEqual(device.transferCalls, [{ endpoint: BULK_ENDPOINT_NUMBER, length: 1 }]);
});

test('bulk transfer honors a per-read timeout for the clinical trigger wait', { timeout: 1000 }, async () => {
  const device = new MockUsbDevice();
  const originalTransferIn = device.transferIn.bind(device);
  device.bulkResponses.push({ status: 'ok', bytes: [0xb5] });
  device.transferIn = async (endpoint, length) => {
    await new Promise(resolve => setTimeout(resolve, 15));
    return originalTransferIn(endpoint, length);
  };
  const transport = new WebUsbTransport({
    usb: mockUsb(device),
    secureContext: true,
    bulkTimeoutMs: 5,
  });
  await transport.connect();

  const payload = await transport.bulkInByteCount(1, undefined, 40);

  assert.deepEqual(Array.from(payload), [0xb5]);
});

test('connectExisting reuses an authorized device without requestDevice', async () => {
  const device = new MockUsbDevice();
  device.vendorId = VENDOR_ID;
  device.productId = PRODUCT_ID;
  const calls = { requestDevice: 0, getDevices: 0 };
  const usb = {
    async requestDevice() {
      calls.requestDevice += 1;
      return device;
    },
    async getDevices() {
      calls.getDevices += 1;
      return [device];
    },
  };
  const transport = new WebUsbTransport({ usb, secureContext: true });

  const info = await transport.connectExisting();

  assert.deepEqual(info, { vendorId: VENDOR_ID, productId: PRODUCT_ID, interface: 0 });
  assert.equal(device.openCalls, 1);
  assert.deepEqual(device.claimCalls, [0]);
  assert.equal(calls.getDevices, 1);
  assert.equal(calls.requestDevice, 0);
});

test('connectExisting returns undefined when no authorized device matches', async () => {
  const device = new MockUsbDevice();
  device.vendorId = 0x1234;
  device.productId = 0x5678;
  const calls = { requestDevice: 0, getDevices: 0 };
  const usb = {
    async requestDevice() {
      calls.requestDevice += 1;
      return device;
    },
    async getDevices() {
      calls.getDevices += 1;
      return [device];
    },
  };
  const transport = new WebUsbTransport({ usb, secureContext: true });

  assert.equal(await transport.connectExisting(), undefined);
  assert.equal(device.openCalls, 0);
  assert.deepEqual(device.claimCalls, []);
  assert.equal(calls.getDevices, 1);
  assert.equal(calls.requestDevice, 0);
});

test('connectExisting returns undefined when getDevices is unavailable', async () => {
  const device = new MockUsbDevice();
  let requestCalls = 0;
  const usb = {
    async requestDevice() {
      requestCalls += 1;
      return device;
    },
  };
  const transport = new WebUsbTransport({ usb, secureContext: true });

  assert.equal(await transport.connectExisting(), undefined);
  assert.equal(requestCalls, 0);
  assert.equal(device.openCalls, 0);
  assert.deepEqual(device.claimCalls, []);
});
