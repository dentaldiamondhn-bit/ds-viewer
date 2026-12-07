'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { WIDTH, HEIGHT, type Frame16 } from '../../../../packages/handy-sensor/src/index.ts';
import type { Window } from '../../../../packages/handy-sensor/src/tonemap.ts';
import {
  type ClinicalCaptureResult,
  type PreviewSliders,
} from '../../lib/ds-viewer/sensorAdapter.ts';
import { saveCapturedRadiograph } from '../../lib/ds-viewer/localCapture.ts';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';
import type { ClinicStudy } from '../../lib/ds-viewer/types.ts';
import type { CockpitMode } from './Toolbar.actions.ts';

export interface VideoCameraModalProps {
  study: ClinicStudy | null;
  mode: CockpitMode;
  onClose: () => void;
  onSaved?: (imageId: string) => void;
}

const DEFAULT_SLIDERS: PreviewSliders = { f34: 73, f38: 1488, gamma: 0.8 };
const DEFAULT_WINDOW: Window = {
  f34: 73,
  f38: 1488,
  threshold: 3840,
  cumulativeBelow: 0,
  cumulativeAbove: 0,
};

const BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none transition ' +
  'hover:bg-clinical-accent/10 focus-visible:ring-2 focus-visible:ring-clinical-accent';
const PRIMARY_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-white bg-clinical-accent outline-none transition ' +
  'hover:bg-clinical-accent/90 focus-visible:ring-2 focus-visible:ring-clinical-accent';

/** Convert an 8-bit grayscale frame to a 16-bit corrected frame for the store. */
function toCorrectedFrame(gray: Uint8ClampedArray): Frame16 {
  const corrected = new Uint16Array(gray.length);
  for (let i = 0; i < gray.length; i++) corrected[i] = gray[i]! * 16;
  return corrected;
}

function synthesizeResult(
  gray: Uint8ClampedArray,
  sliders: PreviewSliders,
): ClinicalCaptureResult {
  const corrected = toCorrectedFrame(gray);
  return {
    wire: new Uint8Array(0),
    decoded: {
      unpacked: corrected.slice(),
      corrected,
      windowed: Uint8Array.from(gray),
      tonemapped: Uint8Array.from(gray),
      window: DEFAULT_WINDOW,
    },
    luma8: Uint8Array.from(gray),
    mode: 'immediate',
    sliders,
    calibrationApplied: false,
  };
}

export default function VideoCameraModal({
  study,
  mode,
  onClose,
  onSaved,
}: VideoCameraModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  const listDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices(all.filter(d => d.kind === 'videoinput'));
    } catch {
      // Devices unavailable in this environment.
    }
  }, []);

  useEffect(() => {
    void listDevices();
  }, [listDevices]);

  const start = useCallback(async () => {
    setLoading(true);
    setMessage('');
    try {
      const constraints: MediaStreamConstraints = {
        video: deviceId ? { deviceId: { exact: deviceId } } : true,
      };
      const stream = await navigator.mediaDevices!.getUserMedia(constraints);
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) video.srcObject = stream;
      setActive(true);
    } catch (cause) {
      setMessage(
        `No se pudo iniciar la cámara — ${cause instanceof Error ? cause.message : 'cámara no disponible'}.`,
      );
    } finally {
      setLoading(false);
    }
  }, [deviceId]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    };
  }, []);

  const snapshot = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !active || !study) return;
    setSaving(true);
    setMessage('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || WIDTH;
      canvas.height = video.videoHeight || HEIGHT;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Contexto de canvas no disponible');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const gray = new Uint8ClampedArray(canvas.width * canvas.height);
      for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
        gray[i] = Math.round(
          0.299 * imageData.data[p]! + 0.587 * imageData.data[p + 1]! + 0.114 * imageData.data[p + 2]!,
        );
      }

      // Resize to the canonical 1200x1600 sensor frame for storage.
      const fitCanvas = document.createElement('canvas');
      fitCanvas.width = WIDTH;
      fitCanvas.height = HEIGHT;
      const fitCtx = fitCanvas.getContext('2d');
      if (!fitCtx) throw new Error('Contexto de canvas de ajuste no disponible');
      fitCtx.drawImage(canvas, 0, 0, WIDTH, HEIGHT);
      const fitGray = new Uint8ClampedArray(WIDTH * HEIGHT);
      const fitData = fitCtx.getImageData(0, 0, WIDTH, HEIGHT).data;
      for (let i = 0; i < WIDTH * HEIGHT; i++) {
        fitGray[i] = fitData[i * 4]!;
      }

      const blob = await new Promise<Blob>((resolve, reject) => {
        fitCanvas.toBlob(
          b => (b ? resolve(b) : reject(new Error('Falló la codificación JPEG'))),
          'image/jpeg',
          0.9,
        );
      });

      const db = openViewerDb();
      const images = await db.images.where('studyId').equals(study.studyId).toArray();
      const result = synthesizeResult(fitGray, DEFAULT_SLIDERS);
      const saved = await saveCapturedRadiograph(db, {
        study,
        existingImages: images,
        result,
        sliders: DEFAULT_SLIDERS,
        invert: false,
      });
      setMessage(`Instantánea de video guardada en la ranura ${saved.iArrayPos ?? 0}.`);
      onSaved?.(saved.imageId);
    } catch (cause) {
      setMessage(`Falló la instantánea — ${cause instanceof Error ? cause.message : 'error desconocido'}.`);
    } finally {
      setSaving(false);
    }
  }, [active, study]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Cámara de video"
    >
      <div className="ds-glass ds-rim flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-3 py-2">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">Cámara de Video</h2>
            <p className="ds-floating-label">
              Instantánea de cámara intraoral · {mode === 'local' ? 'Modo local de prueba' : 'Modo clínico'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ds-rim rounded-lg px-3 py-1 text-xs text-clinical-ink outline-none hover:border-clinical-accent"
          >
            Cerrar
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
          {!study && (
            <p className="text-xs text-clinical-ink">
              Seleccione un estudio de paciente antes de capturar, para que la instantánea tenga un estudio donde guardarse.
            </p>
          )}

          <div className="relative flex items-center justify-center min-h-[24rem] bg-black">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="max-h-full max-w-full object-contain"
            />
            {!active && (
              <p className="absolute inset-0 flex flex-col items-center justify-center text-xs text-slate-300">
                Haga clic en Iniciar Cámara y luego en Instantánea para capturar.
              </p>
            )}
          </div>

          <fieldset className="ds-rim rounded-lg p-3 border border-clinical-rim/30">
            <legend className="px-2 text-[0.65rem] font-semibold uppercase tracking-widest text-clinical-muted">
              Cámara
            </legend>
            <div className="mt-3 space-y-3 sm:flex sm:items-center sm:gap-3">
              <label className="ds-floating-label text-[0.65rem] text-clinical-muted">
                Dispositivo
              </label>
              <select
                value={deviceId}
                onChange={event => setDeviceId(event.target.value)}
                disabled={!study || loading}
                className={`ds-rim rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent ${
                  !study || loading ? 'disabled:opacity-50' : ''
                }`}
              >
                <option value="">Cámara predeterminada</option>
                {devices.map(d => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Cámara ${d.deviceId.slice(0, 8)}`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={active ? undefined : start}
                disabled={loading || !active && !study}
                className={PRIMARY_CLASSES}
              >
                {loading ? 'Iniciando…' : active ? 'Cámara activa' : 'Iniciar Cámara'}
              </button>
            </div>
          </fieldset>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={snapshot}
              disabled={!active || !study || saving}
              className={PRIMARY_CLASSES}
            >
              {saving ? 'Guardando…' : 'Instantánea'}
            </button>
            {message && <p className="ds-floating-label text-xs text-clinical-ink">{message}</p>}
          </div>
        </div>

        <div className="border-t border-clinical-rim/30 px-3 py-2 flex items-center justify-between gap-2">
          <p className="ds-floating-label text-xs text-clinical-muted">
            Las instantáneas se guardan en Dexie local y se encolan en la cola de salida — ningún byte
            de imagen sale de este navegador hasta que se ejecute la sincronización.
          </p>
          <button type="button" onClick={onClose} disabled={saving} className={BUTTON_CLASSES}>
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}
