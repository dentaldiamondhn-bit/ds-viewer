'use client';

import { useEffect, useRef, useState } from 'react';
import * as sensorAdapter from '../../lib/ds-viewer/sensorAdapter.ts';

type CaptureResult = Awaited<ReturnType<typeof sensorAdapter.armAndCapture>>;

interface PreviewRenderer {
  render(luma: Uint8Array): void;
}

const IMAGE_WIDTH = 1200;
const IMAGE_HEIGHT = 1600;

const STATUS_LABELS: Record<string, string> = {
  disconnected: 'Desconectado',
  connecting: 'Conectando',
  initialized: 'Inicializado',
  armed: 'Armado',
  capturing: 'Capturando',
  ready: 'Listo',
  error: 'Error',
};

export default function SensorTestPage() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<PreviewRenderer | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [status, setStatus] = useState<string>('disconnected');
  const [logs, setLogs] = useState<string[]>([]);
  const [frameData, setFrameData] = useState<CaptureResult | null>(null);

  const [f34, setF34] = useState<number>(73);
  const [f38, setF38] = useState<number>(1488);
  const [gamma, setGamma] = useState<number>(0.8);

  const log = (msg: string) => {
    const ts = new Date().toLocaleTimeString();
    setLogs((prev) => [`[${ts}] ${msg}`, ...prev.slice(0, 49)]);
  };

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      // HMR/reload must release the claimed interface before a new session opens it.
      void sensorAdapter.disconnect().catch(() => {});
    };
  }, []);

  const renderLuma = (luma8: Uint8Array) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = IMAGE_WIDTH;
    canvas.height = IMAGE_HEIGHT;
    rendererRef.current ??= sensorAdapter.createPreviewRenderer(canvas, {
      width: IMAGE_WIDTH,
      height: IMAGE_HEIGHT,
    });
    rendererRef.current.render(luma8);
  };

  const assertWebUsbReady = () => {
    if (typeof navigator === 'undefined' || !('usb' in navigator)) {
      throw new Error('WebUSB no está disponible en este navegador');
    }
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      throw new Error('WebUSB requiere un contexto seguro (https o localhost)');
    }
  };

  const acceptFrame = (result: CaptureResult) => {
    setFrameData(result);
    setF34(result.decoded.window.f34);
    setF38(result.decoded.window.f38);
    setGamma(0.8);
    renderLuma(result.luma8);
    setStatus('ready');
    log(
      `Fotograma decodificado. Ventana automática: F34=${result.decoded.window.f34}, F38=${result.decoded.window.f38}`,
    );
  };

  const handleConnect = async () => {
    try {
      assertWebUsbReady();
      setStatus('connecting');
      log('Solicitando dispositivo WebUSB (VID 0x04b4, PID 0x0042)...');
      const info = await sensorAdapter.connectWebUsb();
      setStatus('initialized');
      log(`Conectado e inicializado: ${JSON.stringify(info)}`);
    } catch (err) {
      setStatus('error');
      log(`Error de conexión: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleArmAndCapture = async () => {
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      assertWebUsbReady();
      setStatus('armed');
      log('Armando el bucle de disparo de rayos X (0xb7 -> 0xb8 -> 0xb5)...');
      const result = await sensorAdapter.armAndCapture({ signal: ac.signal });
      acceptFrame(result);
    } catch (err) {
      setStatus('initialized');
      log(`Armado/captura detenido: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      abortRef.current = null;
    }
  };

  const handleManualCapture = async () => {
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      assertWebUsbReady();
      setStatus('capturing');
      log('Forzando lectura completa inmediata (0xbe -> 0xb6 -> 3,884,888 bytes)...');
      const result = await sensorAdapter.captureAndDecode({ signal: ac.signal });
      acceptFrame(result);
    } catch (err) {
      setStatus('error');
      log(`Error de captura manual: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    log('Señal de cancelación enviada.');
  };

  const handleDisconnect = async () => {
    try {
      abortRef.current?.abort();
      await sensorAdapter.disconnect();
      setStatus('disconnected');
      log('Sensor desconectado (0xbd teardown enviado).');
    } catch (err) {
      log(`Error de desconexión: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSliderChange = (nextF34: number, nextF38: number, nextGamma: number) => {
    setF34(nextF34);
    setF38(nextF38);
    setGamma(nextGamma);
    if (!frameData) return;

    const updated = sensorAdapter.retoneMapFrame(frameData.decoded, {
      f34: nextF34,
      f38: nextF38,
      gamma: nextGamma,
    });
    renderLuma(updated.tonemapped);
  };

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="space-y-4 bg-slate-900/80 border border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold">Banco de pruebas WebUSB Handy</h1>
            <span className="px-2.5 py-1 text-xs rounded-full bg-cyan-950 text-cyan-300 border border-cyan-800">
              {STATUS_LABELS[status] ?? status}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleConnect}
              className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-medium"
            >
              1. Conectar USB
            </button>
            <button
              onClick={handleDisconnect}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-medium"
            >
              Desconectar
            </button>
            <button
              onClick={handleArmAndCapture}
              className="px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-sm font-medium"
            >
              2. Armar Rayos X
            </button>
            <button
              onClick={handleManualCapture}
              className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium"
            >
              Forzar Fotograma Oscuro
            </button>
            <button
              onClick={handleCancel}
              className="col-span-2 px-3 py-2 rounded-lg bg-amber-700/80 hover:bg-amber-600 text-sm font-medium"
            >
              Cancelar / Abortar Operación
            </button>
          </div>

          <div className="space-y-3 pt-3 border-t border-slate-800">
            <h2 className="text-sm font-medium text-slate-300">Window &amp; Gamma</h2>
            <label className="block text-xs text-slate-400">
              Corte Bajo (F34): {f34}
              <input
                type="range"
                min={0}
                max={4095}
                value={f34}
                onChange={(e) => handleSliderChange(Number(e.target.value), f38, gamma)}
                className="w-full"
              />
            </label>
            <label className="block text-xs text-slate-400">
              Corte Alto (F38): {f38}
              <input
                type="range"
                min={0}
                max={4095}
                value={f38}
                onChange={(e) => handleSliderChange(f34, Number(e.target.value), gamma)}
                className="w-full"
              />
            </label>
            <label className="block text-xs text-slate-400">
              Gamma: {gamma.toFixed(2)}
              <input
                type="range"
                min={0.1}
                max={3.0}
                step={0.05}
                value={gamma}
                onChange={(e) => handleSliderChange(f34, f38, Number(e.target.value))}
                className="w-full"
              />
            </label>
          </div>

          <div className="pt-3 border-t border-slate-800">
            <h2 className="text-sm font-medium text-slate-300 mb-2">USB &amp; Pipeline Log</h2>
            <div className="h-56 overflow-y-auto bg-black/50 rounded-lg p-2.5 font-mono text-xs space-y-1 text-slate-300">
              {logs.length === 0 ? (
                <div className="text-slate-500">Listo...</div>
              ) : (
                logs.map((entry, index) => <div key={index}>{entry}</div>)
              )}
            </div>
          </div>
        </section>

        <section className="lg:col-span-2 bg-slate-900/80 border border-slate-800 rounded-xl p-5 flex items-center justify-center">
          <canvas
            ref={canvasRef}
            className="max-h-[80vh] w-auto border border-slate-700 rounded bg-black"
          />
        </section>
      </div>
    </main>
  );
}
