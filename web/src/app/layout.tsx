import { ClerkProvider } from '@clerk/nextjs';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import ServiceWorkerRegistrar from '../components/ServiceWorkerRegistrar.tsx';
import { isLocalFixtureMode } from '../lib/ds-viewer/localMode.ts';
import 'tailwindcss/tailwind.css';

export const metadata: Metadata = {
  title: 'DS Viewer',
  description: 'Visor clínico de radiografías dentales',
  icons: {
    icon: [
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    shortcut: '/favicon-32x32.png',
    apple: '/apple-touch-icon.png',
  },
};

// Dark-first tokens; removing the `dark` class on <html> selects the light theme.
const themeStyles = `
:root {
  color-scheme: light;
  --ds-canvas: 241 245 249;
  --ds-surface: 255 255 255;
  --ds-rim: 148 163 184;
  --ds-ink: 15 23 42;
  --ds-muted: 71 85 105;
  --ds-accent: 2 132 199;
}
.dark {
  color-scheme: dark;
  --ds-canvas: 2 6 23;
  --ds-surface: 15 23 42;
  --ds-rim: 71 85 105;
  --ds-ink: 241 245 249;
  --ds-muted: 148 163 184;
  --ds-accent: 56 189 248;
}
body { background-color: rgb(var(--ds-canvas)); color: rgb(var(--ds-ink)); }
.ds-glass {
  background-color: rgb(var(--ds-surface) / 0.72);
  border: 1px solid rgb(var(--ds-rim) / 0.35);
  backdrop-filter: blur(16px) saturate(140%);
  -webkit-backdrop-filter: blur(16px) saturate(140%);
  box-shadow: 0 8px 32px rgb(0 0 0 / 0.18), inset 0 1px 0 rgb(255 255 255 / 0.08);
}
.ds-rim { border: 1px solid rgb(var(--ds-rim) / 0.35); }
.ds-floating-label { color: rgb(var(--ds-muted)); font-size: 0.75rem; letter-spacing: 0.01em; }
.ds-radiograph { background-color: #000; }
`;

export default function RootLayout({ children }: { children: ReactNode }) {
  const shell = (bridge?: ReactNode) => (
    <html lang="es" className="dark">
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#0ea5e9" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="DS Viewer" />
        <style>{themeStyles}</style>
      </head>
      <body className="min-h-screen bg-clinical-canvas text-clinical-ink antialiased">
        {bridge}
        <ServiceWorkerRegistrar />
        {children}
      </body>
    </html>
  );

  if (isLocalFixtureMode()) return shell();

  return (
    <ClerkProvider
      publishableKey={process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY}
      signInUrl="/sign-in"
      signInFallbackRedirectUrl="/"
      afterSignOutUrl="/sign-in"
    >
      {shell()}
    </ClerkProvider>
  );
}
