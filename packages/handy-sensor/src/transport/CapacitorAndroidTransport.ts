import {
  BM_REQUEST_IN,
  BM_REQUEST_OUT,
  PRODUCT_ID,
  VENDOR_ID,
} from '../constants.ts';
import type { DeviceInfo, UsbPrimitiveTransport } from './SensorTransport.ts';

export type PluginEvent = 'progress' | 'trigger' | 'error';

export interface PluginListenerHandle {
  remove(): Promise<void> | void;
}

export interface CapacitorHandySensorPlugin {
  requestPermission(options: {
    vendorId: number;
    productId: number;
  }): Promise<{ granted: boolean; device: DeviceInfo }>;
  vendorOut(options: {
    bmRequestType: number;
    bRequest: number;
    wIndex: number;
    dataBase64: string;
    operationId: string;
  }): Promise<void>;
  vendorIn(options: {
    bmRequestType: number;
    bRequest: number;
    wIndex: number;
    length: number;
    operationId: string;
  }): Promise<{ dataBase64: string }>;
  bulkIn(options: {
    byteCount: number;
    operationId: string;
  }): Promise<{ dataBase64: string }>;
  cancel(options: { operationId: string }): Promise<void>;
  disconnect(): Promise<void>;
  addListener(
    event: PluginEvent,
    callback: (value: unknown) => void,
  ): Promise<PluginListenerHandle>;
}

export interface CapacitorAndroidTransportOptions {
  plugin?: CapacitorHandySensorPlugin;
}

const PLUGIN_EVENTS: readonly PluginEvent[] = ['progress', 'trigger', 'error'];

function defaultPlugin(): CapacitorHandySensorPlugin {
  const runtime = globalThis as unknown as {
    Capacitor?: { Plugins?: { HandySensor?: CapacitorHandySensorPlugin } };
  };
  const plugin = runtime.Capacitor?.Plugins?.HandySensor;
  if (!plugin) throw new Error('Capacitor HandySensor plugin is unavailable');
  return plugin;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]!);
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function abortedError(): Error {
  return new Error('aborted');
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortedError();
}

function isCancellation(error: unknown): boolean {
  return error instanceof Error && /cancel|abort/i.test(error.message);
}

/** Capacitor bridge adapter implementing the primitive USB contract. */
export class CapacitorAndroidTransport implements UsbPrimitiveTransport {
  readonly kind = 'capacitor-android' as const;
  private plugin: CapacitorHandySensorPlugin | undefined;
  private listenersRegistered = false;
  private readonly listeners = new Map<PluginEvent, Set<(value: unknown) => void>>();
  private readonly listenerHandles: Promise<PluginListenerHandle>[] = [];
  private device: DeviceInfo | undefined;
  private operationCounter = 0;

  constructor(options: CapacitorAndroidTransportOptions = {}) {
    this.plugin = options.plugin;
  }

  private getPlugin(): CapacitorHandySensorPlugin {
    if (!this.plugin) this.plugin = defaultPlugin();
    return this.plugin;
  }

  private ensureListeners(): void {
    if (this.listenersRegistered) return;
    const plugin = this.getPlugin();
    for (const event of PLUGIN_EVENTS) {
      this.listenerHandles.push(
        plugin
          .addListener(event, (value) => this.emit(event, value))
          .catch(() => ({ async remove() {} })),
      );
    }
    this.listenersRegistered = true;
  }

  private emit(event: PluginEvent, value: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) listener(value);
  }

  on(event: PluginEvent, listener: (value: unknown) => void): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener);
    return () => {
      this.listeners.get(event)?.delete(listener);
    };
  }

  private nextOperationId(): string {
    this.operationCounter += 1;
    return `handy-${this.operationCounter}`;
  }

  private requireDevice(): DeviceInfo {
    if (!this.device) throw new Error('Android USB device is not connected');
    return this.device;
  }

  async connect(): Promise<DeviceInfo> {
    this.ensureListeners();
    const result = await this.getPlugin().requestPermission({
      vendorId: VENDOR_ID,
      productId: PRODUCT_ID,
    });
    if (!result.granted) throw new Error('USB permission denied');
    if (
      result.device.vendorId !== VENDOR_ID ||
      result.device.productId !== PRODUCT_ID ||
      result.device.interface !== 0
    ) {
      throw new Error('unexpected Android USB device');
    }
    this.device = result.device;
    return result.device;
  }

  async vendorOut(bRequest: number, wIndex: number, data: Uint8Array): Promise<void> {
    this.requireDevice();
    await this.getPlugin().vendorOut({
      bmRequestType: BM_REQUEST_OUT,
      bRequest,
      wIndex,
      dataBase64: bytesToBase64(data),
      operationId: this.nextOperationId(),
    });
  }

  async vendorIn(bRequest: number, wIndex: number, length: number): Promise<Uint8Array> {
    this.requireDevice();
    const result = await this.getPlugin().vendorIn({
      bmRequestType: BM_REQUEST_IN,
      bRequest,
      wIndex,
      length,
      operationId: this.nextOperationId(),
    });
    return base64ToBytes(result.dataBase64);
  }

  async bulkInByteCount(
    byteCount: number,
    signal?: AbortSignal,
    _timeoutMs?: number,
  ): Promise<Uint8Array> {
    this.requireDevice();
    throwIfAborted(signal);
    const operationId = this.nextOperationId();
    const onAbort = () => {
      void this.getPlugin().cancel({ operationId }).catch(() => {});
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const result = await this.getPlugin().bulkIn({ byteCount, operationId });
      throwIfAborted(signal);
      return base64ToBytes(result.dataBase64);
    } catch (error) {
      if (signal?.aborted || isCancellation(error)) throw abortedError();
      throw error;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortedError());
        return;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = () => {
        if (timer !== undefined) clearTimeout(timer);
        reject(abortedError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
    });
  }

  async disconnect(): Promise<void> {
    this.device = undefined;
    await this.getPlugin().disconnect();
    for (const handle of this.listenerHandles) {
      try {
        await (await handle).remove();
      } catch {
        // Listener cleanup must not mask a native disconnect failure.
      }
    }
    this.listenerHandles.length = 0;
    this.listeners.clear();
  }
}
