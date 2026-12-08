#!/usr/bin/env node
/**
 * Mock build for the end-to-end tests (CR-012, owner: coordinator).
 *
 *   node scripts/e2e/mock-build.mjs          build the sample-data app into .next-e2e
 *   node scripts/e2e/mock-build.mjs --serve  start it (builds first when no mock build exists); port from E2E_PORT, default 3100
 *
 * The build uses NEXT_PUBLIC_UI_MOCK=1, so the app's /api calls are answered in the browser by the sample-data handlers. A call
 * with no sample handler still reaches the build's own route, which reads this checkout's `.env` (none in CI); the e2e suites
 * treat such a call as a failure. It goes into its own folder (NEXT_DIST_DIR=.next-e2e, G4-5), so it never
 * overwrites the `.next` build of a server that is running (ERR-CO-020). A marker file records that the folder holds a mock
 * build; `--serve` refuses a folder without it, so the tests can never run against a build that talks to real services.
 * Tools are started through node because the repository path contains "&" (ERR-CO-006).
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const DIST = ".next-e2e";
const MARKER = resolve(root, DIST, "stoolgtm-e2e-mock.json");
const next = resolve(root, "node_modules/next/dist/bin/next");

const mockEnv = {
  NEXT_DIST_DIR: DIST,
  NEXT_PUBLIC_UI_MOCK: "1",
  // The sample user starts signed in; a test signs out or changes roles through the sample session (sessionStorage).
  NEXT_PUBLIC_UI_MOCK_SIGNED_IN: "1",
  NEXT_TELEMETRY_DISABLED: "1",
};

function run(args, extraEnv) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [next, ...args], { cwd: root, stdio: "inherit", env: { ...process.env, ...extraEnv } });
    child.on("error", fail);
    child.on("exit", (code, signal) => (code === 0 ? done() : fail(new Error(`next ${args[0]} stopped (${signal ?? `exit ${code}`})`))));
    for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
  });
}

async function build() {
  await run(["build"], mockEnv);
  writeFileSync(MARKER, JSON.stringify({ mock: true, built_at: new Date().toISOString() }, null, 2));
  console.log(`Mock build ready in ${DIST}.`);
}

function isMockBuild() {
  try {
    return JSON.parse(readFileSync(MARKER, "utf8")).mock === true && existsSync(resolve(root, DIST, "BUILD_ID"));
  } catch {
    return false;
  }
}

const serve = process.argv.includes("--serve");
try {
  if (!serve) await build();
  else {
    if (!isMockBuild()) {
      console.log(`No mock build in ${DIST}: building it first.`);
      await build();
    }
    const port = String(Number(process.env.E2E_PORT ?? 3100));
    await run(["start", "-p", port], { NEXT_DIST_DIR: DIST, NEXT_TELEMETRY_DISABLED: "1" });
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
