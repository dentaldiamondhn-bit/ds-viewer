'use client';

import { useEffect, useRef, useState } from 'react';

/** Registers the production app-shell worker and offers a one-click update. */
export default function ServiceWorkerRegistrar() {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const refreshingRef = useRef(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);

  useEffect(() => {
    // Development uses unbundled assets; registering there would serve stale shell files.
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;

    let disposed = false;

    const onControllerChange = () => {
      if (refreshingRef.current) window.location.reload();
    };

    const onUpdateFound = () => {
      const worker = registrationRef.current?.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        // A first install claims the page itself; only a later worker needs a prompt.
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          setUpdateAvailable(true);
        }
      });
    };

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    navigator.serviceWorker.register('/sw.js')
      .then((registration) => {
        if (disposed) return;
        registrationRef.current = registration;
        registration.addEventListener('updatefound', onUpdateFound);
        if (registration.waiting && navigator.serviceWorker.controller) {
          setUpdateAvailable(true);
        }
      })
      .catch(() => {
        // Registration is best effort; the app works without an offline shell.
      });

    return () => {
      disposed = true;
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      registrationRef.current?.removeEventListener('updatefound', onUpdateFound);
    };
  }, []);

  function applyUpdate() {
    const waiting = registrationRef.current?.waiting;
    if (!waiting) {
      window.location.reload();
      return;
    }
    refreshingRef.current = true;
    setUpdateAvailable(false);
    waiting.postMessage({ type: 'SKIP_WAITING' });
  }

  if (!updateAvailable) return null;

  return (
    <div className="ds-glass ds-rim fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-lg px-3 py-2">
      <p className="text-xs font-medium text-clinical-ink">Nueva versión disponible</p>
      <button
        type="button"
        onClick={applyUpdate}
        className="rounded border border-clinical-accent/40 bg-clinical-accent/10 px-2 py-1 text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent"
      >
        Actualizar
      </button>
      <button
        type="button"
        onClick={() => setUpdateAvailable(false)}
        className="rounded border border-white/20 px-2 py-1 text-xs text-clinical-muted outline-none transition hover:text-clinical-ink focus-visible:ring-2 focus-visible:ring-clinical-accent"
      >
        Más tarde
      </button>
    </div>
  );
}
