import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Owner: coordinator. Edge Functions (supabase/functions) run on Deno and are tested separately.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["**/*.test.ts", "**/*.test.tsx"],
    exclude: ["node_modules/**", ".next/**", ".claude/**", "supabase/functions/**"],
    environment: "node",
  },
});
