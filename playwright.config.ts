import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests (CR-012; owner: coordinator, specs owned by WS-QA). Specs are `tests/e2e/specs/**\/*.spec.ts`, so Vitest
 * (which runs only `*.test.ts(x)`) never picks them up.
 *
 * Mock mode (default): Playwright starts the sample-data build on E2E_PORT (default 3100) from `.next-e2e`
 * (`scripts/e2e/mock-build.mjs --serve`, which builds it first when missing). Rebuild after changing app code: `npm run e2e:build`.
 * Real mode: E2E_MODE=real with APP_BASE_URL set to a local server (for example http://localhost:3055); one worker, because the
 * tests share one test organisation. Never a remote address.
 *
 * Browser: E2E_CHANNEL=chrome uses the installed Google Chrome (the local default, no download); E2E_CHANNEL=chromium uses
 * Playwright's own Chromium (the CI default, installed with `npm run e2e:install`).
 */
const real = process.env.E2E_MODE === "real";
const port = Number(process.env.E2E_PORT ?? 3100);
const baseURL = real ? process.env.APP_BASE_URL : `http://localhost:${port}`;
if (real && !baseURL) throw new Error("E2E_MODE=real needs APP_BASE_URL, for example http://localhost:3055");
if (real && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(baseURL ?? "")) throw new Error("Real-mode end-to-end tests run only against a server on this computer (http://localhost:<port>)");

const channel = process.env.E2E_CHANNEL ?? (process.env.CI ? "chromium" : "chrome");

/** The five widths every page is checked at (AC70): phone, tablet, small laptop, laptop, desktop. */
const E2E_WIDTHS = [375, 768, 1024, 1280, 1440] as const;

export default defineConfig({
  testDir: "tests/e2e/specs",
  testMatch: "**/*.spec.ts",
  outputDir: "test-results/e2e",
  fullyParallel: !real,
  workers: real ? 1 : undefined,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL,
    channel,
    locale: "en-GB",
    timezoneId: "Europe/London",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: E2E_WIDTHS.map((width) => ({
    name: `w${width}`,
    use: { viewport: { width, height: width < 768 ? 812 : 900 }, isMobile: width < 768, hasTouch: width < 768 },
  })),
  webServer: real
    ? undefined
    : {
        command: "node scripts/e2e/mock-build.mjs --serve",
        url: `http://localhost:${port}`,
        env: { E2E_PORT: String(port) },
        // Never reuse whatever already listens on the port: it could be a server that talks to real services.
        reuseExistingServer: false,
        // Includes a first build when no mock build exists yet.
        timeout: 600_000,
        stdout: "ignore",
        stderr: "pipe",
      },
});
