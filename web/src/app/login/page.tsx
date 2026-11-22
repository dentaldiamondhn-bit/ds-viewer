'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { signInWithPassword } from '../../lib/ds-viewer/supabase.ts';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await signInWithPassword(email, password);
      router.push('/');
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to sign in. Please try again.');
      setSubmitting(false);
    }
  }

  const fieldClass =
    'peer ds-rim h-14 w-full rounded-xl bg-clinical-surface/50 px-4 pb-2 pt-6 text-clinical-ink outline-none placeholder:text-transparent focus:border-clinical-accent focus:ring-1 focus:ring-clinical-accent';
  const labelClass =
    'ds-floating-label pointer-events-none absolute left-4 top-1.5 origin-left transition-transform duration-150 peer-placeholder-shown:translate-y-2 peer-placeholder-shown:scale-110 peer-focus:translate-y-0 peer-focus:scale-100';

  return (
    <main className="flex min-h-screen items-center justify-center bg-clinical-canvas px-6 py-12">
      <form onSubmit={handleSubmit} className="ds-glass w-full max-w-md rounded-2xl p-8 sm:p-10">
        <div className="mb-8">
          <p className="ds-floating-label">DS Viewer</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-clinical-ink">Sign in</h1>
          <p className="mt-2 text-sm text-clinical-muted">
            Access your clinic&apos;s radiograph studies.
          </p>
        </div>

        <div className="space-y-5">
          <div className="relative">
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder=" "
              required
              value={email}
              onChange={event => setEmail(event.target.value)}
              className={fieldClass}
            />
            <label htmlFor="email" className={labelClass}>
              Email
            </label>
          </div>

          <div className="relative">
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder=" "
              required
              value={password}
              onChange={event => setPassword(event.target.value)}
              className={fieldClass}
            />
            <label htmlFor="password" className={labelClass}>
              Password
            </label>
          </div>
        </div>

        {error && (
          <p role="alert" className="ds-rim mt-5 rounded-xl bg-clinical-surface/60 p-3 text-sm text-clinical-ink">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="ds-rim mt-8 w-full rounded-xl bg-clinical-accent/10 px-4 py-3 font-medium text-clinical-ink outline-none transition hover:bg-clinical-accent/20 focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:opacity-60"
        >
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}
