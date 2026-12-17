/**
 * M3 guard rails (WS-QA): FR-RES-3 (basic proxy only), FR-CAP (monthly research cap), role rules of the research routes.
 * Plan: T-M3-03, plus the cap case of PRD FR-CAP-1.
 *
 * Offline (always runs, part of npm run check): the mock call record of every fixture site proves 0 non-basic proxy calls
 * and 0 calls to /crawl, /map or /search. The mock record is the pipeline library's own (lib/research/fetch/mock.ts), so this
 * proves the library, not the deployed executor; the safety scan (WS-SEC) covers the executor source.
 * Live (needs credentials and APP_BASE_URL): cap reached and role rules.
 *
 * Test name -> requirement / test ID
 *   "M3 proxy: every Firecrawl call of every fixture site uses the basic proxy"        FR-RES-3  T-M3-03
 *   "M3 proxy: only /scrape is ever called (no /crawl, /map, /search)"                  FR-RES-3
 *   "M3 proxy: the wrapper refuses a request with another proxy value"                  FR-RES-3
 *   "M3 proxy: the call record sees a non-basic call (the check can fail)"              FR-RES-3
 *   "M3 cap: with the monthly cap reached, a start is 409 and the company is CAP_REACHED"   FR-CAP-1
 *   "M3 cap: CAP_REACHED is audited and no extra run exists"                            FR-CAP-1  FR-LOG-1
 *   "M3 cap: raising the cap lets the same company be researched"                       FR-CAP-1
 *   "M3 roles: a reviewer cannot start research (403)"                                  FR-ORG-2
 *   "M3 roles: a researcher can start research"                                         FR-ORG-2
 *   "M3 roles: every role can read the latest run; an unknown company is 404"           FR-ORG-2  NFR-SEC-2
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ResearchJobInput } from "../../lib/contracts/research";
import { createMockExtractor } from "../../lib/ai/mock";
import { ALL_SITES, DOWN, FLAKY, HALF_BLOCKED, NOTHING_USEFUL, SPRAWL, type FixtureSite } from "../../lib/research/__fixtures__/sites";
import { createFirecrawlFetcher, assertBasicProxy, FIRECRAWL_SCRAPE_URL, type PageFetcher } from "../../lib/research/fetch/firecrawl";
import { createMockFirecrawl, createMockRobotsFetch, type MockCall } from "../../lib/research/fetch/mock";
import { runResearchPipeline } from "../../lib/research/pipeline";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { addUser, makeWorkspace, NO_SUCH_ID, type Workspace } from "../support/m2";
import { M3_DOMAINS, addCompanyWithDomain, dbCompanyStatus, dbRuns, latestRun, pollUntilEnded, saveIcp, startAndGetRunId, startResearch } from "../support/m3";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const SITES: FixtureSite[] = [...ALL_SITES, SPRAWL, DOWN, HALF_BLOCKED, NOTHING_USEFUL, FLAKY];

async function runAll(): Promise<MockCall[]> {
  const calls: MockCall[] = [];
  for (const site of SITES) {
    let t = Date.UTC(2026, 10, 24, 12);
    const clock = { now: () => t, sleep: async (ms: number) => { t += ms; } };
    const scrape = createMockFirecrawl(SITES);
    const fetchPage: PageFetcher = createFirecrawlFetcher({ apiKey: "k", fetch: scrape.fetch, sleep: async () => {} });
    const job = ResearchJobInput.parse({
      org_id: "org-1",
      run_id: "run-1",
      company: { id: "co-1", name: "Test Co", domain: site.domain, country: "GB" },
      icp: { version: 1, criteria: ["Regional logistics firm"], freshness_months: 12 },
      limits: { max_pages: 10, max_rps: 1, allowed_domain: site.domain },
    });
    await runResearchPipeline(job, { fetchPage, fetchRobots: createMockRobotsFetch(SITES), clock, extractor: createMockExtractor({}) });
    calls.push(...scrape.calls);
  }
  return calls;
}

describe("M3 proxy: Firecrawl calls (offline, mock call record)", () => {
  it("M3 proxy: every Firecrawl call of every fixture site uses the basic proxy", async () => {
    const calls = await runAll();
    expect(calls.length, "the sweep really made calls").toBeGreaterThan(20);
    const nonBasic = calls.filter((c) => c.proxy !== "basic");
    expect(nonBasic, "0 non-basic (stealth, enhanced, auto or missing) proxy calls").toEqual([]);
  });

  it("M3 proxy: only /scrape is ever called (no /crawl, /map, /search)", async () => {
    const calls = await runAll();
    expect(calls.filter((c) => c.endpoint !== FIRECRAWL_SCRAPE_URL)).toEqual([]);
    expect(calls.some((c) => /\/(crawl|map|search)\b/.test(c.endpoint))).toBe(false);
  });

  it("M3 proxy: the wrapper refuses a request with another proxy value", () => {
    for (const proxy of ["stealth", "enhanced", "auto", undefined]) expect(() => assertBasicProxy(FIRECRAWL_SCRAPE_URL, { proxy })).toThrow(/basic proxy/);
    expect(() => assertBasicProxy(FIRECRAWL_SCRAPE_URL, { proxy: "basic" })).not.toThrow();
  });

  it("M3 proxy: the call record sees a non-basic call (the check can fail)", async () => {
    const scrape = createMockFirecrawl([SPRAWL]);
    await scrape.fetch(FIRECRAWL_SCRAPE_URL, { method: "POST", body: JSON.stringify({ url: "https://sprawl.example/", proxy: "stealth" }) } as never);
    expect(scrape.calls.filter((c) => c.proxy !== "basic")).toHaveLength(1);
  });
});

const skip = skipReason(true);
announceSkip("M3 guards", skip);

describe.skipIf(!!skip)("M3 cap and roles (live)", () => {
  let h: Harness;
  let ws: Workspace;
  let reviewer: TestClient;
  let researcher: TestClient;
  let firstId: string;
  let capped: string;

  const setCap = async (n: number) => {
    const r = await h.service("PATCH", `/organizations?id=eq.${ws.org.id}`, {
      caps: { rows_per_import: 1000, active_companies: 5000, research_runs_per_month: n, pages_per_company: 10, drafts_per_month: 200 },
    });
    if (r.status >= 300) throw new Error(`could not set the cap: HTTP ${r.status} ${r.text.slice(0, 160)}`);
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "m3cap");
    reviewer = await addUser(h, ws.org, ["reviewer"]);
    researcher = await addUser(h, ws.org, ["researcher"]);
    await saveIcp(ws.admin);
    await setCap(1);
    firstId = await addCompanyWithDomain(ws.admin, M3_DOMAINS.robotsDisallow, "Cap First Ltd");
    capped = await addCompanyWithDomain(ws.admin, M3_DOMAINS.forbidden, "Cap Second Ltd");
    await pollUntilEnded(ws.admin, await startAndGetRunId(ws.admin, firstId)); // uses the 1 run of the month
  }, 240_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M3 cap: with the monthly cap reached, a start is 409 and the company is CAP_REACHED", async () => {
    expectApiError(await startResearch(ws.admin, capped), 409, "CAP_REACHED");
    expect(await dbCompanyStatus(h, ws.org.id, capped)).toBe("CAP_REACHED");
  });

  it("M3 cap: CAP_REACHED is audited and no extra run exists", async () => {
    expect((await h.auditEvents(ws.org.id, "CAP_REACHED")).length).toBeGreaterThanOrEqual(1);
    expect(await dbRuns(h, ws.org.id, capped)).toEqual([]);
  });

  it("M3 cap: raising the cap lets the same company be researched", async () => {
    await setCap(500);
    const run = await pollUntilEnded(ws.admin, await startAndGetRunId(ws.admin, capped));
    expect(run.status).toBe("RESTRICTED");
  }, 120_000);

  it("M3 roles: a reviewer cannot start research (403)", async () => {
    const id = await addCompanyWithDomain(ws.admin, M3_DOMAINS.captcha, "Role Start Ltd");
    expectApiError(await startResearch(reviewer, id), 403, "FORBIDDEN");
    expect(await dbRuns(h, ws.org.id, id)).toEqual([]);
  });

  it("M3 roles: a researcher can start research", async () => {
    const id = await addCompanyWithDomain(ws.admin, M3_DOMAINS.loginWall, "Researcher Start Ltd");
    const run = await pollUntilEnded(researcher, await startAndGetRunId(researcher, id));
    expect(run.status).toBe("RESTRICTED");
  }, 120_000);

  it("M3 roles: every role can read the latest run; an unknown company is 404", async () => {
    for (const c of [reviewer, researcher, ws.admin]) expect((await latestRun(c, firstId)).run?.id).toBeTruthy();
    const unknown = await ws.admin.app("GET", `/api/companies/${NO_SUCH_ID}/research`);
    expectCrossOrgDenied(unknown);
    expectCrossOrgDenied(await ws.admin.app("GET", `/api/runs/${NO_SUCH_ID}`));
  });
});
