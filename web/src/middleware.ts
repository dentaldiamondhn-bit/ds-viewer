import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { isLocalFixtureMode } from './lib/ds-viewer/localMode.ts';

const isPublicRoute = createRouteMatcher([
  '/sign-in(.*)',
  '/manifest.json',
  '/icon.svg',
  '/sw.js',
  '/calibration(.*)',
  '/api/health(.*)',
  '/api/local-fixtures(.*)',
]);

export default clerkMiddleware(async (auth, request) => {
  if (isLocalFixtureMode()) {
    if (request.nextUrl.pathname.startsWith('/sign-in')) {
      return NextResponse.redirect(new URL('/', request.url));
    }
    return NextResponse.next();
  }

  if (isPublicRoute(request)) return;

  const { userId } = await auth();
  if (userId) return;

  const signInUrl = new URL('/sign-in', request.url);
  signInUrl.searchParams.set(
    'redirect_url',
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );
  return NextResponse.redirect(signInUrl);
});

export const config = {
  matcher: [
    // Skip Next.js internals and all static files, unless found in search params
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    // Always run for API routes
    '/(api|trpc)(.*)',
  ],
};
