// Clerk's server SDK reads CLERK_SECRET_KEY when it is imported. The rollout
// brief supplies that value as NEXT_PUBLIC_CLERK_SECRET_KEY, so alias the name
// before @clerk/nextjs/server is loaded. Server/edge only.
process.env.CLERK_SECRET_KEY ??= process.env.NEXT_PUBLIC_CLERK_SECRET_KEY;
