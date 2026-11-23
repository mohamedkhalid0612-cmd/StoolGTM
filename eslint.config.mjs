import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Deno code (Edge Functions and Edge spikes) is checked by Deno, not by the Node/Next.js toolchain
    ".claude/**", // agent worktrees and local settings (each session checks its own checkout)
    "supabase/functions/**",
    "scripts/spikes/edge/**",
  ]),
]);

export default eslintConfig;
