'use client';

import { SignIn } from '@clerk/nextjs';

export default function SignInPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-clinical-canvas px-6 py-12">
      <div className="ds-glass w-full max-w-md rounded-2xl p-8 sm:p-10">
        <div className="mb-8">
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
