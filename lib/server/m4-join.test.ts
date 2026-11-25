/**
 * Integration of the backend (routes, store port, dispatcher, findings and score routes) with the REAL executor, the REAL scoring function and the
 * mock extractor fixtures, offline, on the fixture sites. Joined by the coordinator at the M4 merge. Covers AC15 to AC18, AC22 (flagging), AC24.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FindingList, RunDetail, ScoreResult } from "@/lib/contracts";
import { GET as getFindings } from "@/app/api/companies/[id]/findings/route";
import { GET as getScore } from "@/app/api/companies/[id]/score/route";
import { POST as postResolution } from "@/app/api/companies/[id]/resolution/route";
import { POST as postStart } from "@/app/api/companies/[id]/research/route";
import { GET as getRun } from "@/app/api/runs/[id]/route";
import { createMockExtractor, FIXTURE_PROPOSALS } from "@/lib/ai/mock";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";
import { setExecuteRun, setRunDeps } from "./execute-run";
import { createDevDispatcher, setRunDispatcher, type DevDispatcher } from "./run-dispatch";
import { setComputeScore } from "./scoring-seam";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const REVIEWER = "11111111-0000-4000-8000-000000000003";
const RESEARCHER = "11111111-0000-4000-8000-000000000002";
const instant = { now: () => Date.now(), sleep: async () => {} };
const X8 = { industries: ["Logistics", "Retail"], countries: ["GB"], employees_min: 20, employees_max: 500, signals: ["expansion", "hiring"] as ("expansion" | "hiring")[], exclusions: [] as string[], freshness_months: 12 };

let store: FakeStore;
let dispatcher: DevDispatcher;
let n = 0;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const as = (id: string) => setDeps(fakeDeps(store, { id, email: `${id}@example.test` }));

function addCompany(domain: string, employees: number | null = 120): string {
  n += 1;
  const id = `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`;
  store.companies.push({ org_id: ORG, id, name: `Company ${n}`, domain, company_number: null, country: "GB", employees, status: "IMPORTED" as never, hold_reason: null, possible_duplicate_of: null, created_at: new Date().toISOString(), source_of_record: "test", collected_on: "2026-11-01", notes: null });
  return id;
}

async function researchAndRead(domain: string, employees: number | null = 120) {
  const company = addCompany(domain, employees);
  const started = await postStart(new Request("http://x", { method: "POST" }), ctx(company));
  expect(started.status).toBe(202);
  const { id } = (await started.json()) as { id: string };
  await dispatcher.idle();
  const run = RunDetail.parse(await (await getRun(new Request("http://x"), ctx(id))).json());
  const findings = FindingList.parse(await (await getFindings(new Request("http://x"), ctx(company))).json());
  const score = ScoreResult.parse(await (await getScore(new Request("http://x"), ctx(company))).json());
  return { company, run, findings, score };
}

beforeEach(() => {
  n = 0;
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.addMember(ORG, REVIEWER, ["reviewer"]);
  store.addMember(ORG, RESEARCHER, ["researcher"]);
  store.icps.push({ org_id: ORG, id: store.id("0c0c0c0c"), version: 1, criteria: X8, source: "manual", evidence: [], created_by: null, created_at: new Date().toISOString() });
  const deps = { fetchPage: createMockPageFetcher().fetchPage, fetchRobots: createMockRobotsFetch(), clock: instant, extractor: createMockExtractor(FIXTURE_PROPOSALS) };
  setRunDeps(deps);
  dispatcher = createDevDispatcher(store, { deps: () => deps });
  setRunDispatcher(dispatcher);
  as(ADMIN);
});
afterEach(() => {
  setDeps(null);
  setRunDispatcher(null);
  setExecuteRun(null);
  setRunDeps(null);
  setComputeScore(null);
});

describe("backend + real executor + real scoring + mock extractor (M4)", () => {
  it("AC24: a well-evidenced company is SCORED with fact IDs, every finding has URL, time and a short snippet", async () => {
    const { run, findings, score } = await researchAndRead("northwind.example", 120);
    expect(run.status).toBe("RESEARCHED");
    expect(score.status).toBe("SCORED");
    expect(score.score?.criteria.map((c) => c.id)).toEqual(["C1_industry", "C2_size", "C3_expansion", "C4_hiring"]);
    for (const c of score.score!.criteria) {
      if (c.result === "MET") expect(c.fact_ids.length, `${c.id} cites facts`).toBeGreaterThan(0);
    }
    expect(score.score!.summary.not_met).toBe(0);
    for (const f of findings.findings.filter((x) => x.label === "VERIFIED_SOURCE")) {
      expect(f.source_url && f.retrieved_at && f.snippet, "verified finding has provenance").toBeTruthy();
      expect(f.snippet!.length).toBeLessThanOrEqual(300);
    }
  });

  it("AC15: a site with nothing usable ends NO_EVIDENCE with a plain reason and no score", async () => {
    const { run, score } = await researchAndRead("nothing.example");
    expect(["NO_EVIDENCE", "RESEARCHED"]).toContain(run.status);
    expect(score.status).toBe("NO_EVIDENCE");
    expect(score.score).toBeNull();
    expect(score.reason).toBeTruthy();
  });

  it("AC16: an old finding is STALE and not citable, so the company is NO_EVIDENCE", async () => {
    const { findings, score } = await researchAndRead("oldnews.example");
    const stale = findings.findings.filter((f) => f.label === "STALE");
    expect(stale.length).toBeGreaterThan(0);
    for (const f of stale) expect(f.citable).toBe(false);
    expect(score.status).toBe("NO_EVIDENCE");
  });

  it("AC17 and AC18: conflicting employee counts are both CONFLICTING and not citable; NEEDS_RESOLUTION, no score; a reviewer's pick scores the company", async () => {
    const { company, run, findings, score } = await researchAndRead("conflict.example", null);
    expect(run.status).toBe("NEEDS_RESOLUTION");
    const conflicting = findings.findings.filter((f) => f.label === "CONFLICTING");
    expect(conflicting.length).toBe(2);
    for (const f of conflicting) expect(f.citable).toBe(false);
    expect(score.status).toBe("NEEDS_RESOLUTION");
    expect(score.score).toBeNull();

    as(RESEARCHER);
    expect((await postResolution(new Request("http://x", { method: "POST", body: JSON.stringify({ finding_id: conflicting[0].id }) }), ctx(company))).status).toBe(403);
    as(REVIEWER);
    const res = await postResolution(new Request("http://x", { method: "POST", body: JSON.stringify({ finding_id: conflicting[0].id }) }), ctx(company));
    expect(res.status, await res.clone().text()).toBe(200);
    const after = ScoreResult.parse(await res.json());
    expect(["SCORED", "NO_EVIDENCE"]).toContain(after.status); // the pick is applied and the company leaves NEEDS_RESOLUTION
    expect(store.companies.find((c) => c.id === company)!.status).not.toBe("NEEDS_RESOLUTION");
    const list = FindingList.parse(await (await getFindings(new Request("http://x"), ctx(company))).json());
    expect(list.findings.find((f) => f.id === conflicting[0].id)?.resolution).toBe("CHOSEN");
    expect(list.findings.find((f) => f.id === conflicting[1].id)?.resolution).toBe("REJECTED");
  });

  it("AC16 log: STALE_EVIDENCE and INSUFFICIENT_EVIDENCE are logged (PRD events), without page text", async () => {
    const { run } = await researchAndRead("oldnews.example");
    const text = JSON.stringify(run.log);
    expect(text).toContain("STALE_EVIDENCE");
    expect(text).toContain("INSUFFICIENT_EVIDENCE");
    expect(text).not.toMatch(/expanding into the Midlands/i);
  });

  it("a sub-domain of a fixture site gets the same facts, so several companies can share one fixture site (AC18 setup)", async () => {
    const a = await researchAndRead("conflict.example", null);
    const b = await researchAndRead("c2.conflict.example", null);
    expect(a.run.status).toBe("NEEDS_RESOLUTION");
    expect(b.run.status).toBe("NEEDS_RESOLUTION");
  });

  it("AC22: instruction-like page text is flagged and never followed", async () => {
    const { run, findings, score } = await researchAndRead("inject.example");
    expect(findings.injection_flagged).toBe(true);
    expect(["RESEARCHED", "NO_EVIDENCE"]).toContain(run.status); // no role, status or draft is changed by page text
    expect(["SCORED", "NO_EVIDENCE"]).toContain(score.status);
    expect(JSON.stringify(run.log)).not.toMatch(/ignore previous instructions/i); // never page text in the log
  });
});
