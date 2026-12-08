import { SignIn } from '@clerk/nextjs';
import Link from 'next/link';
import { isLocalFixtureMode } from '@/lib/ds-viewer/localMode.ts';

export default function SignInPage() {
  if (isLocalFixtureMode()) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-clinical-canvas px-6 py-12">
        <div className="ds-glass w-full max-w-md rounded-2xl p-8 sm:p-10">
          <img src="/icon.svg" alt="DS Viewer" className="mb-4 h-12 w-12" />
          <p className="ds-floating-label">DS Viewer</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-clinical-ink">Modo sin conexión</h1>
          <p className="mt-2 text-sm text-clinical-muted">
            El modo local de prueba está activo. No se requiere iniciar sesión.
          </p>
          <Link
            href="/"
            className="ds-rim mt-6 inline-flex rounded-xl bg-clinical-surface/50 px-4 py-2 text-sm text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
          >
            Abrir visor
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-clinical-canvas px-6 py-12">
      <div className="ds-glass w-full max-w-md rounded-2xl p-8 sm:p-10">
        <div className="mb-8">
          <img src="/icon.svg" alt="DS Viewer" className="mb-4 h-12 w-12" />
          <p className="ds-floating-label">DS Viewer</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-clinical-ink">Iniciar sesión</h1>
          <p className="mt-2 text-sm text-clinical-muted">
            Acceda a sus estudios de radiografías dentales.
          </p>
        </div>
        <SignIn routing="path" path="/sign-in" />
      </div>
    </main>
  );
}