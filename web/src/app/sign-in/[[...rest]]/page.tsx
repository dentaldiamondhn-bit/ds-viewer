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
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-clinical-ink">Offline mode</h1>
          <p className="mt-2 text-sm text-clinical-muted">
            Local fixture mode is active. Sign-in is not required.
          </p>
          <Link
            href="/"
            className="ds-rim mt-6 inline-flex rounded-xl bg-clinical-surface/50 px-4 py-2 text-sm text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
          >
            Open viewer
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
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-clinical-ink">Sign in</h1>
          <p className="mt-2 text-sm text-clinical-muted">
            Access your dental radiograph studies.
          </p>
        </div>
        <SignIn routing="path" path="/sign-in" />
      </div>
    </main>
  );
}