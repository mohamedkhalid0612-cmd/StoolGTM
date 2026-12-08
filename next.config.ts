import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // CR-012 G4-5: a separate build folder for the mock e2e build (NEXT_DIST_DIR=.next-e2e), so it never overwrites the build of
  // a server that is running from `.next` (ERR-CO-020). Unset everywhere else, so every normal build still uses `.next`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
