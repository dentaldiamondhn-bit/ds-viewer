import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  BM_REQUEST_IN,
  BM_REQUEST_OUT,
  PRODUCT_ID,
  VENDOR_ID,
} from '../src/constants.ts';
import {
  CapacitorAndroidTransport,
  type CapacitorHandySensorPlugin,
  type PluginEvent,
} from '../src/transport/CapacitorAndroidTransport.ts';

type Listener = (value: unknown) => void;

class MockPlugin {
  permissionCalls: Array<Record<string, unknown>> = [];
  outCalls: Array<Record<string, unknown>> = [];
  inCalls: Array<Record<string, unknown>> = [];
  bulkCalls: Array<Record<string, unknown>> = [];
  cancelCalls: Array<Record<string, unknown>> = [];
  disconnectCalls = 0;
  listeners = new Map<PluginEvent, Set<Listener>>();
  granted = true;
  device = { vendorId: VENDOR_ID, productId: PRODUCT_ID, interface: 0 };
  inBase64 = Buffer.from([0xb7]).toString('base64');
  bulkBase64 = Buffer.from([1, 2, 3]).toString('base64');
  bulkError?: Error;

  async requestPermission(options: Record<string, unknown>) {
    this.permissionCalls.push(options);
    return { granted: this.granted, device: this.device };
  }

  async vendorOut(options: Record<string, unknown>) {
    this.outCalls.push(options);
  }

  async vendorIn(options: Record<string, unknown>) {
    this.inCalls.push(options);
    return { dataBase64: this.inBase64 };
  }

  async bulkIn(options: Record<string, unknown>) {
    this.bulkCalls.push(options);
    if (this.bulkError) throw this.bulkError;
    return { dataBase64: this.bulkBase64 };
  }

  async cancel(options: Record<string, unknown>) {
    this.cancelCalls.push(options);
  }

  async disconnect() {
    this.disconnectCalls += 1;
  }

  async addListener(event: PluginEvent, callback: Listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(callback);
    return { async remove() {} };
  }

  emit(event: PluginEvent, value: unknown) {
    for (const callback of this.listeners.get(event) ?? []) callback(value);
  }
}

function plugin(impl: MockPlugin): CapacitorHandySensorPlugin {
  return impl as unknown as CapacitorHandySensorPlugin;
}

test('CapacitorAndroidTransport requests permission and verifies the filtered device', async () => {
  const impl = new MockPlugin();
  const transport = new CapacitorAndroidTransport({ plugin: plugin(impl) });
  const info = await transport.connect();

  assert.equal(impl.permissionCalls.length, 1);
  assert.deepEqual(info, { vendorId: VENDOR_ID, productId: PRODUCT_ID, interface: 0 });

  impl.device = { vendorId: 0x0000, productId: PRODUCT_ID, interface: 0 };
  const wrong = new CapacitorAndroidTransport({ plugin: plugin(impl) });
  await assert.rejects(wrong.connect(), /unexpected Android USB device/);
});

test('CapacitorAndroidTransport rejects when permission is denied', async () => {
  const impl = new MockPlugin();
  impl.granted = false;
  const transport = new CapacitorAndroidTransport({ plugin: plugin(impl) });
  await assert.rejects(transport.connect(), /USB permission denied/);
});

test('CapacitorAndroidTransport vendorOut uses bmRequestType 0x40', async () => {
  const impl = new MockPlugin();
  const transport = new CapacitorAndroidTransport({ plugin: plugin(impl) });
  await transport.connect();
  await transport.vendorOut(0xbe, 3, Uint8Array.of(0xaa, 0xbb));

  assert.equal(impl.outCalls[0]!.bmRequestType, BM_REQUEST_OUT);
  assert.equal(impl.outCalls[0]!.bRequest, 0xbe);
  assert.equal(impl.outCalls[0]!.wIndex, 3);
  assert.equal(Buffer.from(impl.outCalls[0]!.dataBase64 as string, 'base64').toString('hex'), 'aabb');
});

test('CapacitorAndroidTransport vendorIn uses bmRequestType 0xc0 and decodes base64', async () => {
  const impl = new MockPlugin();
  const transport = new CapacitorAndroidTransport({ plugin: plugin(impl) });
  await transport.connect();
  const value = await transport.vendorIn(0xb7, 0, 1);

  assert.deepEqual(Array.from(value), [0xb7]);
  assert.equal(impl.inCalls[0]!.bmRequestType, BM_REQUEST_IN);
  assert.equal(impl.inCalls[0]!.bRequest, 0xb7);
  assert.equal(impl.inCalls[0]!.length, 1);
});

test('CapacitorAndroidTransport bulk reads and forwards native events', async () => {
  const impl = new MockPlugin();
  const transport = new CapacitorAndroidTransport({ plugin: plugin(impl) });
  const progress: unknown[] = [];
  const errors: unknown[] = [];
  transport.on('progress', (value) => progress.push(value));
  transport.on('error', (value) => errors.push(value));
  await transport.connect();

  const payload = await transport.bulkInByteCount(3);
  assert.deepEqual(Array.from(payload), [1, 2, 3]);
  assert.equal(impl.bulkCalls[0]!.byteCount, 3);

  impl.emit('progress', { bytesRead: 512, total: 3884888 });
  impl.emit('error', { message: 'native fault' });
  assert.deepEqual(progress, [{ bytesRead: 512, total: 3884888 }]);
  assert.deepEqual(errors, [{ message: 'native fault' }]);
});

test('CapacitorAndroidTransport cancels native bulk reads on abort', async () => {
  const impl = new MockPlugin();
  impl.bulkError = new Error('cancelled');
  const transport = new CapacitorAndroidTransport({ plugin: plugin(impl) });
  await transport.connect();
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(transport.bulkInByteCount(3, controller.signal), /aborted/);
  assert.equal(impl.bulkCalls.length, 0);
});

test('CapacitorAndroidTransport maps native cancellation to an abort error', async () => {
  const impl = new MockPlugin();
  impl.bulkError = new Error('operation cancelled');
  const transport = new CapacitorAndroidTransport({ plugin: plugin(impl) });
  await transport.connect();

  await assert.rejects(transport.bulkInByteCount(3), /aborted/);
  assert.equal(impl.cancelCalls.length, 0);
});

test('CapacitorAndroidTransport disconnects through the native plugin', async () => {
  const impl = new MockPlugin();
  const transport = new CapacitorAndroidTransport({ plugin: plugin(impl) });
  await transport.connect();
  await transport.disconnect();
  assert.equal(impl.disconnectCalls, 1);
});

test('native Android plugin declares permission, control/bulk bridge, and device filter', () => {
  const android = fileURLToPath(new URL('../android/', import.meta.url));
  const java = readFileSync(
    `${android}src/main/java/com/dentaldiamond/handysensor/HandySensorPlugin.java`,
    'utf8',
  );
  const manifest = readFileSync(`${android}src/main/AndroidManifest.xml`, 'utf8');
  const filter = readFileSync(`${android}src/main/res/xml/device_filter.xml`, 'utf8');

  assert.match(java, /@CapacitorPlugin\(name = "HandySensor"\)/);
  assert.match(java, /UsbManager/);
  assert.match(java, /ACTION_USB_PERMISSION/);
  assert.match(java, /controlTransfer\(/);
  assert.match(java, /bulkTransfer\(/);
  assert.match(java, /0x82/);
  assert.match(java, /notifyListeners\("progress"/);
  assert.match(java, /notifyListeners\("error"/);
  assert.match(manifest, /USB_DEVICE_ATTACHED/);
  assert.match(filter, /vendor-id="1204"/);
  assert.match(filter, /product-id="66"/);
});
