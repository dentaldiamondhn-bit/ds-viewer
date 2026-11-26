/**
 * Local fixture mode is a development convenience only. It must never be
 * selected in a production build, even if a stale client flag is present.
 */
export function isLocalFixtureMode(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production') return false;
  return (
    env.NEXT_PUBLIC_LOCAL_FIXTURES === '1' ||
    !env.NEXT_PUBLIC_SUPABASE_URL ||
    env.NEXT_PUBLIC_SUPABASE_URL.trim() === ''
  );
}
