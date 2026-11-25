/**
 * M4 real-site check (opt-in, interactive): a research run on a REAL public website through the real Firecrawl wrapper, with the AI
 * extraction step done by Claude Code through the development queue (CR-004, no paid API). While this test waits, a person asks
 * Claude Code to "process the pending AI tasks"; the app then verifies every quote in code, scores the company, and this test checks it.
 *
 * Start the app as a live-test server with the queue provider and the real page reader:
 *   STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=claude-code RUN_DISPATCHER=inprocess node node_modules/next/dist/bin/next start -p 3055
 * Run: M4_REAL_SITE=firecrawl.dev APP_BASE_URL=http://localhost:3055 node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/M4-real-queue.test.ts
 * Skipped when M4_REAL_SITE is not set. Reads at most 10 pages at 1 request per second. Test data is deleted afterwards.
 */
import { appendFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FindingList, ScoreResult } from "../../lib/contracts/evidence";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { expectOk } from "../support/assertions";
import { makeWorkspace, type Workspace } from "../support/m2";
import { addCompanyWithDomain, pageTextInLog, pollUntilEnded, startAndGetRunId } from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";

const site = process.env.M4_REAL_SITE;
const skip = skipReason(true) ?? (site ? null : "M4_REAL_SITE is not set");
announceSkip("M4 real queue", skip);

describe.skipIf(!!skip)("M4 real: website -> Firecrawl -> Claude Code (queue) -> verified findings -> score", { timeout: 25 * 60_000 }, () => {
  let h: Harness;
  let ws: Workspace;
  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "m4real");
    const icp = { industries: ["Developer tools", "AI"], countries: ["US"], employees_min: 10, employees_max: 5000, signals: ["expansion", "hiring"], exclusions: [], freshness_months: 24 };
    expectOk(await ws.admin.app("POST", "/api/icp", icp));
  }, 120_000);
  afterAll(async () => {
    await h?.cleanup();
  }, 120_000);

  it("extracts verified findings from the real pages and scores the company", async () => {
    const id = await addCompanyWithDomain(ws.admin, site!, "Real Site Co", "US");
    const runId = await startAndGetRunId(ws.admin, id);
    const run = await pollUntilEnded(ws.admin, runId, { timeoutMs: 20 * 60_000, intervalMs: 3000 });
    const findings = FindingList.parse((await ws.admin.app("GET", `/api/companies/${id}/findings`)).json);
    const score = ScoreResult.parse((await ws.admin.app("GET", `/api/companies/${id}/score`)).json);
    appendFileSync("m4-real-result.txt", JSON.stringify({ site, run: { status: run.status, pages: run.pages_fetched, message: run.message, log: run.log.map((e) => ({ ev: e.event, st: e.http_status, d: e.details })) }, findings: findings.findings, score }, null, 2));
    expect(["RESEARCHED", "NO_EVIDENCE"], `${run.status}: ${run.message}`).toContain(run.status);
    expect(run.pages_fetched).toBeGreaterThan(0);
    expect(run.log.some((e) => e.event === "awaiting_ai"), "the run waited for the AI step").toBe(true);
    expect(pageTextInLog(run.log)).toEqual([]);
    for (const f of findings.findings) {
      expect(f.snippet?.length ?? 0).toBeLessThanOrEqual(300);
      if (f.label === "VERIFIED_SOURCE") expect(f.source_url && f.retrieved_at && f.snippet, "verified facts carry provenance").toBeTruthy();
    }
    console.warn(`M4 real run on ${site}: status ${run.status}, ${findings.findings.length} findings (${findings.findings.filter((f) => f.label === "VERIFIED_SOURCE").length} verified), score ${score.status}`);
  });
});
