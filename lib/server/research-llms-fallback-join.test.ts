/**
 * CR-013 end to end, offline: routes -> store -> dev dispatcher -> the REAL executor -> the REAL pipeline and scoring, on generic `.example` sites.
 * Every website, robots.txt, llms file and Firecrawl answer is a mock; the extractor answers from fixtures. No real company, no network.
 * Shows what the fallback changes for the rest of the product: the stored findings, the score, the run and company status, "Research again".
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FindingList, RunDetail, ScoreResult } from "@/lib/contracts";
import { GET as getFindings } from "@/app/api/companies/[id]/findings/route";
import { GET as getScore } from "@/app/api/companies/[id]/score/route";
import { POST as postStart } from "@/app/api/companies/[id]/research/route";
import { GET as getRun } from "@/app/api/runs/[id]/route";
import { createMockExtractor, type MockFixture } from "@/lib/ai/mock";
import type { FixtureSite } from "@/lib/research/__fixtures__/sites";
import { ResearchFetchError } from "@/lib/research/fetch/firecrawl";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import type { FetchLike } from "@/lib/research/robots";
import { setDeps } from "./deps";
import { setExecuteRun, setRunDeps, type ExecuteRunDeps } from "./execute-run";
import { fakeDeps, FakeStore } from "./fake-store";
import { createDevDispatcher, setRunDispatcher, type DevDispatcher } from "./run-dispatch";
import { setComputeScore } from "./scoring-seam";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const instant = { now: () => Date.now(), sleep: async () => {} };
const X8 = { industries: ["Logistics", "Retail"], countries: ["GB"], employees_min: 20, employees_max: 500, signals: ["expansion", "hiring"] as ("expansion" | "hiring")[], exclusions: [] as string[], freshness_months: 12 };

const LLMS_TXT = ["# Acme Freight", "> Acme Freight is a regional logistics company with 120 employees."].join("\n");
const proposal = (...findings: { claim: string; field: string; snippet: string }[]) => ({ findings, hypotheses: [], injection_suspected: false });
const INDUSTRY = { claim: "Regional logistics company", field: "industry", snippet: "regional logistics company" };
const STAFF = { claim: "120 employees", field: "employee_count", snippet: "120 employees" };

let store: FakeStore;
let dispatcher: DevDispatcher;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** The mock robots fetch, plus an /llms.txt answer (404 for every other llms address). */
function robotsWithLlms(sites: FixtureSite[], llmsTxt: string | null): FetchLike {
  const inner = createMockRobotsFetch(sites);
  return (async (url: string, init?: never) => {
    const path = new URL(url).pathname;
    if (path === "/llms.txt" && llmsTxt !== null) return new Response(llmsTxt, { status: 200, headers: { "content-type": "text/plain" } });
    if (path === "/llms.txt" || path === "/llms-full.txt") return new Response("Not found", { status: 404 });
    return inner(url, init);
  }) as FetchLike;
}

function useWeb(deps: Pick<ExecuteRunDeps, "fetchPage" | "fetchRobots"> & { fixtures: Record<string, MockFixture> }): void {
  const run: ExecuteRunDeps = { fetchPage: deps.fetchPage, fetchRobots: deps.fetchRobots, clock: instant, extractor: createMockExtractor(deps.fixtures) };
  setRunDeps(run);
  dispatcher = createDevDispatcher(store, { deps: () => run });
  setRunDispatcher(dispatcher);
}

function addCompany(domain: string): string {
  const id = `cccccccc-0000-4000-8000-${String(store.companies.length + 1).padStart(12, "0")}`;
  store.companies.push({ org_id: ORG, id, name: "Acme Freight", domain, company_number: null, country: "GB", employees: 120, status: "IMPORTED" as never, hold_reason: null, possible_duplicate_of: null, created_at: new Date().toISOString(), source_of_record: "test", collected_on: "2026-11-01", notes: null });
  return id;
}

async function research(company: string) {
  const started = await postStart(new Request("http://x", { method: "POST" }), ctx(company));
  expect(started.status).toBe(202);
  const { id } = (await started.json()) as { id: string };
  await dispatcher.idle();
  const run = RunDetail.parse(await (await getRun(new Request("http://x"), ctx(id))).json());
  const findings = FindingList.parse(await (await getFindings(new Request("http://x"), ctx(company))).json());
  const score = ScoreResult.parse(await (await getScore(new Request("http://x"), ctx(company))).json());
  return { run, findings, score, companyStatus: store.companies.find((c) => c.id === company)!.status };
}

beforeEach(() => {
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.icps.push({ org_id: ORG, id: store.id("0c0c0c0c"), version: 1, criteria: X8, source: "manual", evidence: [], created_by: null, created_at: new Date().toISOString() });
  setDeps(fakeDeps(store, { id: ADMIN, email: "admin@example.test" }));
});
afterEach(() => {
  setDeps(null);
  setRunDispatcher(null);
  setExecuteRun(null);
  setRunDeps(null);
  setComputeScore(null);
});

describe("CR-013 llms fallback through the whole product (offline)", () => {
  it("a site that blocks automated reading is researched from its llms.txt: sourced findings, a score, status RESEARCHED", async () => {
    const site: FixtureSite = { domain: "acme.example", pages: { "/": { markdown: "Forbidden", status: 403 } } };
    useWeb({ fetchPage: createMockPageFetcher([site]).fetchPage, fetchRobots: robotsWithLlms([site], LLMS_TXT), fixtures: { "https://acme.example/llms.txt": proposal(INDUSTRY, STAFF) } });
    const { run, findings, score, companyStatus } = await research(addCompany("acme.example"));
    expect(run.status).toBe("RESEARCHED");
    expect(companyStatus).toBe("RESEARCHED");
    const verified = findings.findings.filter((f) => f.label === "VERIFIED_SOURCE");
    expect(verified.map((f) => f.field).sort()).toEqual(["employee_count", "industry"]);
    for (const f of verified) {
      expect(f.source_url).toBe("https://acme.example/llms.txt"); // the source of every fact is the file it came from
      expect(f.retrieved_at && f.snippet).toBeTruthy();
    }
    expect(score.status).toBe("SCORED");
  });

  it("'Research again' replaces the findings: no duplicates, still one company, a second run on the same company", async () => {
    const site: FixtureSite = { domain: "acme.example", pages: { "/": { markdown: "Forbidden", status: 403 } } };
    useWeb({ fetchPage: createMockPageFetcher([site]).fetchPage, fetchRobots: robotsWithLlms([site], LLMS_TXT), fixtures: { "https://acme.example/llms.txt": proposal(INDUSTRY, STAFF) } });
    const company = addCompany("acme.example");
    const first = await research(company);
    const second = await research(company);
    expect(second.run.id).not.toBe(first.run.id);
    expect(second.findings.findings).toHaveLength(first.findings.findings.length); // replaced, not added to
    expect(store.findings.filter((f) => f.company_id === company).every((f) => f.run_id === second.run.id)).toBe(true);
    expect(store.companies).toHaveLength(1);
    expect(store.runs.filter((r) => r.company_id === company)).toHaveLength(2);
    expect(second.companyStatus).toBe("RESEARCHED");
  });

  it("pages that gave one fact and an llms.txt with another: the company is scored, where one fact alone would have been No evidence (T4)", async () => {
    const site: FixtureSite = { domain: "acme.example", pages: { "/": { markdown: "# Acme Freight\nAcme Freight is a regional logistics company." } } };
    useWeb({
      fetchPage: createMockPageFetcher([site]).fetchPage,
      fetchRobots: robotsWithLlms([site], LLMS_TXT),
      fixtures: { "https://acme.example/": proposal(INDUSTRY), "https://acme.example/llms.txt": proposal(STAFF) },
    });
    const { run, score } = await research(addCompany("acme.example"));
    expect(run.status).toBe("RESEARCHED");
    expect(score.status).toBe("SCORED");
  });

  it("no llms file and our Firecrawl account refusing: the original result stays, Unreachable, and nothing is saved or scored", async () => {
    const site: FixtureSite = { domain: "acme.example", pages: {} };
    useWeb({
      fetchPage: async (url) => {
        throw new ResearchFetchError("FETCH_FAILED", "Firecrawl API returned 429", { url, status: 429 });
      },
      fetchRobots: robotsWithLlms([site], null),
      fixtures: {},
    });
    const company = addCompany("acme.example");
    const { run, score, companyStatus } = await research(company);
    expect(run.status).toBe("UNREACHABLE");
    expect(companyStatus).toBe("UNREACHABLE");
    expect(store.findings.filter((f) => f.company_id === company)).toHaveLength(0);
    expect(score.score).toBeNull();
  });

  it("an llms file with no usable fact does not turn a blocked company into a researched one: it stays RESTRICTED, nothing saved", async () => {
    const site: FixtureSite = { domain: "acme.example", pages: { "/": { markdown: "Forbidden", status: 403 } } };
    useWeb({ fetchPage: createMockPageFetcher([site]).fetchPage, fetchRobots: robotsWithLlms([site], LLMS_TXT), fixtures: {} }); // the extractor finds nothing in the file
    const company = addCompany("acme.example");
    const { run, companyStatus } = await research(company);
    expect(run.status).toBe("RESTRICTED");
    expect(companyStatus).toBe("RESTRICTED");
    expect(store.findings.filter((f) => f.company_id === company)).toHaveLength(0);
  });
});
