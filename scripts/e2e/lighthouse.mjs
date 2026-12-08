#!/usr/bin/env node
/**
 * Lighthouse scores for the main pages on the mock build (CR-012 AC71, G4-10; owner: coordinator).
 *
 *   npm run lighthouse                 starts the mock build on E2E_LH_PORT (default 3101), scores, stops it
 *   E2E_LH_BASE_URL=http://localhost:3101 npm run lighthouse scores a mock server that is already running (never APP_BASE_URL,
 *                                                             which the acceptance suites set to the real server on 3055)
 *   npm run lighthouse -- --pages=landing,sign-in              only these pages (names below)
 *
 * Pages: Landing, Sign in, Home, Companies, Find companies; each on a phone (Lighthouse's default mobile settings) and on a
 * desktop. Categories: performance, accessibility, best practices, SEO. Any score below MIN_SCORE fails the run (exit 1).
 * Reports go to lighthouse-report/ (git-ignored): one JSON per page and form, plus summary.json.
 * The browser is Chrome started by Playwright (E2E_CHANNEL as in playwright.config.ts) with a debugging port Lighthouse connects to.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import lighthouse, { desktopConfig } from "lighthouse";

const MIN_SCORE = 85;
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"];
/** Signed-in pages load sample data with `mock-seed`, so they are scored with content, not empty. */
const PAGES = [
  { name: "landing", path: "/" },
  { name: "sign-in", path: "/sign-in" },
  { name: "home", path: "/dashboard?mock-seed=m4" },
  { name: "companies", path: "/companies?mock-seed=m4" },
  { name: "find-companies", path: "/discover?mock-seed=m4b-shortlist" },
];
const only = process.argv.find((a) => a.startsWith("--pages="))?.slice("--pages=".length).split(",").filter(Boolean);
if (only) {
  const unknown = only.filter((n) => !PAGES.some((p) => p.name === n));
  if (unknown.length) throw new Error(`Unknown page names: ${unknown.join(", ")}. Use: ${PAGES.map((p) => p.name).join(", ")}`);
}
const SELECTED = only ? PAGES.filter((p) => only.includes(p.name)) : PAGES;
const FORMS = [
  { name: "mobile", config: undefined },
  { name: "desktop", config: desktopConfig },
];

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const outDir = resolve(root, "lighthouse-report");
const debugPort = Number(process.env.E2E_LH_DEBUG_PORT ?? 9333);

/** Stops the server and everything it started (on Windows a plain kill would leave `next start` running). */
function stopTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else process.kill(-child.pid, "SIGTERM");
}

/** True when something already answers on this address (then we would score that server, not our mock build). */
async function answers(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

/** Waits until the server answers; fails at once when the server process exits first (build error, port taken). */
async function waitFor(url, ms, child) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`The mock server stopped before it answered (exit ${child.exitCode ?? child.signalCode})`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${url} did not answer within ${ms / 1000} s`);
}

async function main() {
  let server;
  let base = process.env.E2E_LH_BASE_URL;
  if (base && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(base)) throw new Error("Lighthouse runs only against a server on this computer");
  if (!base) {
    const port = String(Number(process.env.E2E_LH_PORT ?? 3101));
    base = `http://localhost:${port}`;
    if (await answers(base)) throw new Error(`Port ${port} is already in use; stop that server or set E2E_LH_PORT`);
    server = spawn(process.execPath, [resolve(root, "scripts/e2e/mock-build.mjs"), "--serve"], { cwd: root, stdio: "inherit", env: { ...process.env, E2E_PORT: port }, detached: process.platform !== "win32" });
    // Ctrl+C or a CI cancel must not leave the server running (on Linux and macOS it is in its own process group).
    for (const signal of ["SIGINT", "SIGTERM"]) {
      process.once(signal, () => {
        stopTree(server);
        process.exit(130);
      });
    }
    try {
      await waitFor(base, 600_000, server);
    } catch (e) {
      stopTree(server);
      throw e;
    }
  }
  base = base.replace(/\/$/, "");

  const channel = process.env.E2E_CHANNEL ?? (process.env.CI ? "chromium" : "chrome");
  let browser;
  try {
    browser = await chromium.launch({ channel, args: [`--remote-debugging-port=${debugPort}`] });
  } catch (e) {
    stopTree(server);
    throw e;
  }
  mkdirSync(outDir, { recursive: true });
  const rows = [];
  try {
    // Warm-up: load every page once first, so a cold server or a fresh browser profile never counts against a score
    // (a first run once showed a single 10 s task that was not the page's own work).
    const warm = await browser.newPage();
    for (const page of SELECTED) await warm.goto(`${base}${page.path}`, { waitUntil: "load" });
    // Only a mock build installs the sample API; scores of any other server would mean nothing here.
    if (!(await warm.evaluate(() => window.__stoolgtmMockInstalled === true))) throw new Error(`${base} is not a mock build (no sample API in the page)`);
    await warm.close();
    for (const page of SELECTED) {
      for (const form of FORMS) {
        const result = await lighthouse(`${base}${page.path}`, { port: debugPort, output: "json", logLevel: "error", onlyCategories: CATEGORIES }, form.config);
        if (!result) throw new Error(`No Lighthouse result for ${page.name} (${form.name})`);
        writeFileSync(resolve(outDir, `${page.name}-${form.name}.json`), result.report);
        const scores = Object.fromEntries(CATEGORIES.map((c) => [c, Math.round((result.lhr.categories[c]?.score ?? 0) * 100)]));
        const failing = CATEGORIES.filter((c) => scores[c] < MIN_SCORE);
        rows.push({ page: page.name, form: form.name, ...scores, pass: failing.length === 0, failing });
        console.log(`${failing.length ? "FAIL" : "ok  "} ${page.name.padEnd(15)} ${form.name.padEnd(8)} ${CATEGORIES.map((c) => `${c} ${scores[c]}`).join(" · ")}`);
      }
    }
  } finally {
    await browser.close();
    stopTree(server);
  }
  writeFileSync(resolve(outDir, "summary.json"), JSON.stringify({ min_score: MIN_SCORE, base, results: rows }, null, 2));
  const failed = rows.filter((r) => !r.pass);
  console.log(failed.length ? `\n${failed.length} of ${rows.length} page scores are below ${MIN_SCORE}.` : `\nAll ${rows.length} page scores are ${MIN_SCORE} or more.`);
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
