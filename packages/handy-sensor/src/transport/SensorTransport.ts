export interface DeviceInfo {
  vendorId: number;
  productId: number;
  interface: number;
  firmware?: string;
  mode?: number;
}

export interface InitInfo {
  mode: number;
  binning: number;
  payStatus: number;
}

export interface SensorTransport {
  readonly kind: 'webusb' | 'capacitor-android';

  connect(): Promise<DeviceInfo>;
  connectExisting?(): Promise<DeviceInfo | undefined>;
  initialize(): Promise<InitInfo>;
  armXrayTrigger(signal: AbortSignal): Promise<void>;
  captureFullFrame(signal?: AbortSignal): Promise<Uint8Array>;
  disconnect(): Promise<void>;
}

export interface UsbPrimitiveTransport {
  vendorOut(bRequest: number, wIndex: number, data: Uint8Array): Promise<void>;
  vendorIn(bRequest: number, wIndex: number, length: number): Promise<Uint8Array>;
  bulkInByteCount(byteCount: number, signal?: AbortSignal, timeoutMs?: number): Promise<Uint8Array>;
  delay(ms: number, signal?: AbortSignal): Promise<void>;
}

export class BusyError extends Error {
  constructor(operation: string) {
    super(`${operation} is already in progress`);
    this.name = 'BusyError';
  }
}
