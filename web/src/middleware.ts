// Next.js discovers middleware under src/ when the app lives in src/app.
// The handler lives at the project root as specified by the rollout brief;
// the config is repeated literally here so Next.js can statically read it.
import './clerk-env.ts';
import rootMiddleware from '../middleware.ts';

export default rootMiddleware;

export const config = {
  matcher: [
    // Skip Next.js internals and all static files, unless found in search params
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    // Always run for API routes
    '/(api|trpc)(.*)',
  ],
};
