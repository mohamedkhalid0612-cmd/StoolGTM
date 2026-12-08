import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Owner: coordinator. Edge Functions (supabase/functions) run on Deno and are tested separately.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["**/*.test.ts", "**/*.test.tsx"],
    exclude: ["node_modules/**", ".next/**", ".next-e2e/**", "tests/e2e/**", ".claude/**", "supabase/functions/**"],
    environment: "node",
    // Live suites make several network calls to Supabase (about 1 s each on a slow day); 5 s is too tight (ERR-CO-022).
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
