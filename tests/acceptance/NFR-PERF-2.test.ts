/**
 * NFR-PERF-2: research per company (10 pages at 1 request/second + Claude) takes < 60 seconds typical and must fit one Edge
 * Function run. FR-RES-2 rate limit (T-M3-02) is measured with the same rig. PRD v2.2 §7.4.
 *
 * Offline (always runs): the pipeline library on the 10-page SPRAWL fixture with a simulated clock. The simulated elapsed time
 * is what a real run would spend waiting on the 1 request/second limit; the wall time proves the code itself is fast.
 * Live (credentials and APP_BASE_URL, app with AI_PROVIDER=mock): a run on the readable fixture site ends well inside 60 s,
 * measured from the start request to the terminal status.
 *
 * Test name -> requirement / test ID
 *   "NFR-PERF-2 offline: 10 pages at 1 request/second fit in under 60 simulated seconds"   NFR-PERF-2
 *   "NFR-PERF-2 offline: requests are at least 1 second apart (and 2 s at 0.5 rps)"        FR-RES-2  T-M3-02
 *   "NFR-PERF-2 offline: the library's own processing time is small (wall time < 2 s)"     NFR-PERF-2
 *   "NFR-PERF-2 live: a mock run ends in under 60 seconds"                                 NFR-PERF-2
 *   "NFR-PERF-2 live: the run's own duration (started_at to ended_at) is under 60 seconds" NFR-PERF-2
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMockExtractor } from "../../lib/ai/mock";
import { ResearchJobInput } from "../../lib/contracts/research";
import { SPRAWL } from "../../lib/research/__fixtures__/sites";
import { createFirecrawlFetcher, type PageFetcher } from "../../lib/research/fetch/firecrawl";
import { createMockFirecrawl, createMockRobotsFetch } from "../../lib/research/fetch/mock";
import { runResearchPipeline } from "../../lib/research/pipeline";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import { M3_DOMAINS, addCompanyWithDomain, describeRun, getRun, saveIcp, startAndGetRunId, pollUntilEnded } from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";

const START = Date.UTC(2026, 10, 24, 12);

async function simulate(maxRps: number, maxPages = 10) {
  let t = START;
  const fetchTimes: number[] = [];
  const clock = { now: () => t, sleep: async (ms: number) => { t += ms; } };
  const scrape = createMockFirecrawl([SPRAWL]);
  const real = createFirecrawlFetcher({ apiKey: "k", fetch: scrape.fetch, sleep: async () => {} });
  const fetchPage: PageFetcher = async (url) => {
    fetchTimes.push(t);
    return real(url);
  };
  const job = ResearchJobInput.parse({
    org_id: "org-1",
    run_id: "run-1",
    company: { id: "co-1", name: "Sprawl Ltd", domain: SPRAWL.domain, country: "GB" },
    icp: { version: 1, criteria: ["Regional firm"], freshness_months: 12 },
    limits: { max_pages: maxPages, max_rps: maxRps, allowed_domain: SPRAWL.domain },
  });
  const wallStart = performance.now();
  const { output } = await runResearchPipeline(job, { fetchPage, fetchRobots: createMockRobotsFetch([SPRAWL]), clock, extractor: createMockExtractor({}) });
  return { output, fetchTimes, simulatedMs: t - START, wallMs: performance.now() - wallStart };
}

describe("NFR-PERF-2 offline: pipeline timing on fixtures", () => {
  it("NFR-PERF-2 offline: 10 pages at 1 request/second fit in under 60 simulated seconds", async () => {
    const r = await simulate(1);
    expect(r.output.pages_fetched).toBe(10);
    expect(r.simulatedMs).toBeGreaterThanOrEqual(9_000); // 10 pages cannot be read faster than the rate limit allows
    expect(r.simulatedMs).toBeLessThan(60_000);
  });

  it("NFR-PERF-2 offline: requests are at least 1 second apart (and 2 s at 0.5 rps)", async () => {
    const fast = await simulate(1);
    for (let i = 1; i < fast.fetchTimes.length; i++) expect(fast.fetchTimes[i] - fast.fetchTimes[i - 1]).toBeGreaterThanOrEqual(1000);
    const slow = await simulate(0.5, 4);
    expect(slow.fetchTimes.length).toBeGreaterThan(1);
    for (let i = 1; i < slow.fetchTimes.length; i++) expect(slow.fetchTimes[i] - slow.fetchTimes[i - 1]).toBeGreaterThanOrEqual(2000);
  });

  it("NFR-PERF-2 offline: the library's own processing time is small (wall time < 2 s)", async () => {
    const r = await simulate(1);
    expect(r.wallMs).toBeLessThan(2_000);
  });
});

const skip = skipReason(true);
announceSkip("NFR-PERF-2 live", skip);

describe.skipIf(!!skip)("NFR-PERF-2 live: a mock run is fast", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "perf2");
    await saveIcp(ws.admin);
    companyId = await addCompanyWithDomain(ws.admin, M3_DOMAINS.readable, "Perf Northwind Ltd");
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("NFR-PERF-2 live: a mock run ends in under 60 seconds", async () => {
    const t0 = Date.now();
    const run = await pollUntilEnded(ws.admin, await startAndGetRunId(ws.admin, companyId), { timeoutMs: 60_000, intervalMs: 250 });
    const seconds = (Date.now() - t0) / 1000;
    expect(run.status, describeRun(run)).toBe("RESEARCHED");
    expect(seconds).toBeLessThan(60);
    console.warn(`[NFR-PERF-2] mock run ended after ${seconds.toFixed(1)} s with ${run.pages_fetched} pages`);
  }, 90_000);

  it("NFR-PERF-2 live: the run's own duration (started_at to ended_at) is under 60 seconds", async () => {
    const latest = (await h.readAdmin<{ id: string }>("research_runs", `select=id&org_id=eq.${ws.org.id}&company_id=eq.${companyId}&limit=1`))[0];
    const run = await getRun(ws.admin, latest.id);
    expect(run.started_at).not.toBeNull();
    expect(run.ended_at).not.toBeNull();
    expect(Date.parse(run.ended_at!) - Date.parse(run.started_at!)).toBeLessThan(60_000);
  });
});
