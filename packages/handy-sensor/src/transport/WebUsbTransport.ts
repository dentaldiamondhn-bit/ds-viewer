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
    filters: Array<{ vendorId: number; productId?: number }>;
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
      throw new Error('WebUSB requiere un contexto seguro (https o localhost)');
    }
    if (!this.device && !this.usb) {
      throw new Error('WebUSB no está disponible en este navegador');
    }
    const device = this.device ?? (await this.usb!.requestDevice({
      filters: [
        { vendorId: VENDOR_ID, productId: PRODUCT_ID },
        { vendorId: VENDOR_ID },
      ],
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
      const err = error as Error & { name?: string };
      if (err.name === 'SecurityError' || err.name === 'NotFoundError' || err.name === 'NetworkError') {
        throw new Error(
          `No se pudo conectar el sensor USB (VID 0x04B4 / PID 0x0042): ${err.message}. ` +
          `Verifique que el sensor esté conectado, autorizado en Chrome y usando el driver WinUSB (Zadig).`,
        );
      }
      throw error;
    }
    this.device = device;
    return { vendorId: VENDOR_ID, productId: PRODUCT_ID, interface: INTERFACE };
  }

  private requireDevice(): UsbDeviceLike {
    if (!this.device) throw new Error('El dispositivo WebUSB no está conectado');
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
    throwIfAborted();
    await this.requireDevice().controlTransferOut(this.setup(bRequest, wIndex), data);
  }

  async vendorIn(bRequest: number, wIndex: number, length: number): Promise<Uint8Array> {
    throwIfAborted();
    const result = await this.requireDevice().controlTransferIn(this.setup(bRequest, wIndex), length);
    return toBytes(result.data);
  }

  async bulkInByteCount(byteCount: number, signal?: AbortSignal): Promise<Uint8Array> {
    throwIfAborted(signal);
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < byteCount) {
      throwIfAborted(signal);
      const result = await this.requireDevice().transferIn(BULK_ENDPOINT_NUMBER, MAX_PACKET_SIZE);
      const chunk = toBytes(result.data);
      if (!chunk.length) break;
      chunks.push(chunk);
      total += chunk.length;
    }
    const combined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }
    return combined;
  }

  async delay(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0) return;
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener('abort', () => {
          clearTimeout(timeout);
          reject(abortedError());
        }, { once: true });
      }
    });
  }

  private async outEcho(bRequest: number, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    await this.vendorOut(bRequest, 0, Uint8Array.of(0));
    await this.vendorIn(bRequest, 0, 1);
  }

  async disconnect(): Promise<void> {
    if (this.device) {
      try {
        await this.device.close();
      } finally {
        this.device = undefined;
      }
    }
  }
}