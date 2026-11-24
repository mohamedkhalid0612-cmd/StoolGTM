/**
 * M3 real-service check (opt-in): one research run on a REAL public website through the real Firecrawl wrapper (basic proxy).
 * Needs FIRECRAWL_API_KEY in the app, and the app started as a live-test server WITHOUT the mock provider:
 *   STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=claude-code RUN_DISPATCHER=inprocess node node_modules/next/dist/bin/next start -p 3055
 * Run: M3_REAL_SITE=firecrawl.dev APP_BASE_URL=http://localhost:3055 node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/M3-real-firecrawl.test.ts
 * Skipped when M3_REAL_SITE is not set. Reads at most 10 pages at 1 request per second. Test data is deleted afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import { addCompanyWithDomain, pageTextInLog, researchToEnd, saveIcp } from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";

const site = process.env.M3_REAL_SITE;
const skip = skipReason(true) ?? (site ? null : "M3_REAL_SITE is not set");
announceSkip("M3 real Firecrawl", skip);

describe.skipIf(!!skip)("M3 real: research run on a real public site", { timeout: 4 * 60_000 }, () => {
  let h: Harness;
  let ws: Workspace;
  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "m3real");
    await saveIcp(ws.admin);
  }, 120_000);
  afterAll(async () => {
    await h?.cleanup();
  }, 120_000);

  it("reads the site politely and ends RESEARCHED with a clean run log", async () => {
    const id = await addCompanyWithDomain(ws.admin, site!);
    const run = await researchToEnd(ws.admin, id);
    expect(run.status, `${run.status}: ${run.message}`).toBe("RESEARCHED");
    expect(run.pages_fetched).toBeGreaterThan(0);
    expect(run.pages_fetched).toBeLessThanOrEqual(10);
    expect(run.log.some((e) => e.robots_decision !== null), "robots.txt decision logged first").toBe(true);
    const fetches = run.log.filter((e) => e.event === "fetch" && e.http_status !== null);
    expect(fetches.length).toBeGreaterThan(0);
    for (const e of fetches) expect(new URL(e.url!).hostname.endsWith(site!), "own domain only").toBe(true);
    expect(pageTextInLog(run.log)).toEqual([]);
    // Timing between page requests: never faster than about 1 per second.
    const times = fetches.map((e) => new Date(e.at).getTime()).sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1], "at most 1 request per second").toBeGreaterThanOrEqual(900);
    console.warn(`M3 real run on ${site}: ${run.pages_fetched} pages, ${run.log.length} log lines, status ${run.status}`);
  });
});
