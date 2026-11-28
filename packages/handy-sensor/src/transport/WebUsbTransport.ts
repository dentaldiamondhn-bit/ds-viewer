import {
  BULK_ENDPOINT_NUMBER,
  BULK_TIMEOUT_MS,
  INTERFACE,
  MAX_PACKET_SIZE,
  PRODUCT_ID,
  VENDOR_ID,
} from '../constants.ts';
import { TransferTimeoutError, UserAbortError } from '../errors.ts';
import type { DeviceInfo, UsbPrimitiveTransport } from './SensorTransport.ts';

export interface UsbSetup {
  requestType: 'vendor';
  recipient: 'device';
  request: number;
  value: number;
  index: number;
}

export interface UsbDataView {
  buffer: ArrayBufferLike;
  byteOffset: number;
  byteLength: number;
}

export interface UsbInResult {
  status: string;
  data?: UsbDataView;
}

export interface UsbOutResult {
  status: string;
  bytesWritten?: number;
}

export interface UsbDeviceLike {
  vendorId?: number;
  productId?: number;
  open(): Promise<void>;
  close(): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  controlTransferOut(setup: UsbSetup, data: Uint8Array): Promise<UsbOutResult>;
  controlTransferIn(setup: UsbSetup, length: number): Promise<UsbInResult>;
  transferIn(endpointNumber: number, length: number): Promise<UsbInResult>;
}

export interface UsbLike {
  requestDevice(options: {
    filters: Array<{ vendorId: number; productId: number }>;
  }): Promise<UsbDeviceLike>;
  getDevices?(): Promise<UsbDeviceLike[]>;
}

export interface WebUsbTransportOptions {
  usb?: UsbLike | null;
  secureContext?: boolean;
  device?: UsbDeviceLike;
  bulkTimeoutMs?: number;
}

function defaultUsb(): UsbLike | undefined {
  const navigatorLike = globalThis.navigator as (Navigator & { usb?: UsbLike }) | undefined;
  return navigatorLike?.usb;
}

function abortedError(): UserAbortError {
  return new UserAbortError();
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortedError();
}

function toBytes(data: UsbDataView | undefined): Uint8Array {
  if (!data) return new Uint8Array(0);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
}

/** Platform WebUSB adapter implementing the primitive USB contract. */
export class WebUsbTransport implements UsbPrimitiveTransport {
  readonly kind = 'webusb' as const;
  private readonly usb: UsbLike | null | undefined;
  private readonly secureContext: boolean;
  private readonly bulkTimeoutMs: number;
  private device: UsbDeviceLike | undefined;

  constructor(options: WebUsbTransportOptions = {}) {
    this.usb = 'usb' in options ? options.usb : defaultUsb();
    this.secureContext =
      'secureContext' in options ? options.secureContext !== false : globalThis.isSecureContext !== false;
    this.bulkTimeoutMs = options.bulkTimeoutMs ?? BULK_TIMEOUT_MS;
    this.device = options.device;
  }

  async connect(): Promise<DeviceInfo> {
    if (!this.secureContext) {
      throw new Error('WebUSB requires a secure context (https or localhost)');
    }
    if (!this.device && !this.usb) {
      throw new Error('WebUSB is unavailable in this browser');
    }
    const device = this.device ?? (await this.usb!.requestDevice({
      filters: [{ vendorId: VENDOR_ID, productId: PRODUCT_ID }],
    }));
    return this.openAndClaim(device);
  }

  async connectExisting(): Promise<DeviceInfo | undefined> {
    if (!this.secureContext || !this.usb?.getDevices) return undefined;
    const devices = await this.usb.getDevices();
    const device = devices.find(
      (candidate) => candidate.vendorId === VENDOR_ID && candidate.productId === PRODUCT_ID,
    );
    if (!device) return undefined;
    return this.openAndClaim(device);
  }

  private async openAndClaim(device: UsbDeviceLike): Promise<DeviceInfo> {
    try {
      await device.open();
      await device.claimInterface(INTERFACE);
    } catch (error) {
      this.device = undefined;
      try {
        await device.close();
      } catch {
        // The original open/claim failure is the useful diagnostic.
      }
      throw error;
    }
    this.device = device;
    return { vendorId: VENDOR_ID, productId: PRODUCT_ID, interface: INTERFACE };
  }

  private requireDevice(): UsbDeviceLike {
    if (!this.device) throw new Error('WebUSB device is not connected');
    return this.device;
  }

  private setup(bRequest: number, wIndex: number): UsbSetup {
    return {
      requestType: 'vendor',
      recipient: 'device',
      request: bRequest,
      value: 0,
      index: wIndex,
    };
  }

  async vendorOut(bRequest: number, wIndex: number, data: Uint8Array): Promise<void> {
    const result = await this.requireDevice().controlTransferOut(this.setup(bRequest, wIndex), data);
    if (result.status !== 'ok') {
      throw new Error(`control transfer out status ${result.status}`);
    }
    if (result.bytesWritten !== undefined && result.bytesWritten !== data.byteLength) {
      throw new Error(`control transfer out wrote ${result.bytesWritten} of ${data.byteLength} bytes`);
    }
  }

  async vendorIn(bRequest: number, wIndex: number, length: number): Promise<Uint8Array> {
    const result = await this.requireDevice().controlTransferIn(this.setup(bRequest, wIndex), length);
    if (result.status !== 'ok') {
      throw new Error(`control transfer in status ${result.status}`);
    }
    return toBytes(result.data);
  }

  private transferInWithTimeout(
    device: UsbDeviceLike,
    length: number,
    signal?: AbortSignal,
    timeoutMs?: number,
  ): Promise<UsbInResult> {
    if (signal?.aborted) return Promise.reject(abortedError());
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new TransferTimeoutError());
      }, timeoutMs ?? this.bulkTimeoutMs);
      if (signal) {
        onAbort = () => reject(abortedError());
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    const transfer = Promise.resolve().then(() => device.transferIn(BULK_ENDPOINT_NUMBER, length));
    return Promise.race([transfer, timeout]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    });
  }

  async bulkInByteCount(
    byteCount: number,
    signal?: AbortSignal,
    timeoutMs?: number,
  ): Promise<Uint8Array> {
    const device = this.requireDevice();
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (received < byteCount) {
      throwIfAborted(signal);
      const wanted = Math.min(MAX_PACKET_SIZE, byteCount - received);
      const result = await this.transferInWithTimeout(device, wanted, signal, timeoutMs);
      if (result.status !== 'ok') {
        throw new Error(`bulk transfer status ${result.status}`);
      }
      const chunk = toBytes(result.data);
      if (chunk.byteLength > wanted) {
        throw new Error('bulk transfer returned extra bytes');
      }
      if (chunk.byteLength === 0) {
        throw new Error('bulk transfer ended early');
      }
      chunks.push(chunk);
      received += chunk.byteLength;
      throwIfAborted(signal);
    }

    const payload = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      payload.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return payload;
  }

  delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortedError());
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(abortedError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
    });
  }

  async disconnect(): Promise<void> {
    const device = this.device;
    this.device = undefined;
    if (!device) return;
    try {
      await device.releaseInterface(INTERFACE);
    } finally {
      await device.close();
    }
  }
}
