import type { NextConfig } from 'next';

// `next dev` and `next build` must not share an output directory: a build
// overwrites the dev server's webpack module registry and causes
// "__webpack_modules__[moduleId].call is not a function" runtime failures.
const nextConfig: NextConfig = {
  distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next',
};

export default nextConfig;
