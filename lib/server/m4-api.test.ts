import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError as ApiErrorBody, FindingList, ScoreResult, type Finding, type ScoringInput, type ScoringOutcome } from "@/lib/contracts";
import { GET as getFindingsRoute } from "@/app/api/companies/[id]/findings/route";
import { GET as getScoreRoute } from "@/app/api/companies/[id]/score/route";
import { POST as postResolution } from "@/app/api/companies/[id]/resolution/route";
import { setDeps } from "./deps";
import { setEvidenceClock } from "./evidence-service";
import { fakeDeps, FakeStore } from "./fake-store";
import { registerExtractorFactory, resolveExtractor } from "./execute-run";
import { createRunStorePort, RunNotFoundError } from "./run-store";
import { setComputeScore } from "./scoring-seam";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN_A = "11111111-0000-4000-8000-000000000001";
const RES_A = "11111111-0000-4000-8000-000000000002";
const REV_A = "11111111-0000-4000-8000-000000000003";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const icp = { industries: ["Software"], countries: ["GB"], employees_min: 10, employees_max: 200, signals: ["hiring" as const], exclusions: [], freshness_months: 12 };
const TODAY = new Date("2026-11-25T12:00:00Z");
const f = (n: number) => `f0f0f0f0-0000-4000-8000-${String(n).padStart(12, "0")}`;

let store: FakeStore;
let companyId: string;
let runId: string;
let seen: ScoringInput[];

const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
const get = () => new Request("http://x");
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
const postJson = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });
const actions = (a: string) => store.audits.filter((x) => x.action === a);

function addCompany(orgId: string, employees: number | null = 120) {
  const id = store.id("cccccccc");
  store.companies.push({ org_id: orgId, id, name: "Northwind", domain: "northwind.example", company_number: null, country: "GB", employees, status: "RESEARCHED", hold_reason: null, possible_duplicate_of: null, created_at: new Date().toISOString(), source_of_record: "test", collected_on: "2026-11-01", notes: null });
  return id;
}
function addRun(orgId: string, company: string, status: "RESEARCHING" | "NEEDS_RESOLUTION" | "QUEUED" = "NEEDS_RESOLUTION") {
  const id = store.id("0b1b1b1b");
  store.runs.push({ org_id: orgId, id, company_id: company, status, message: "", pages_fetched: 2, attempts: 1, cancel_requested: false, partial: false, started_at: null, ended_at: null, created_at: new Date().toISOString() });
  return id;
}
const verified = (n: number, over: Partial<Finding> = {}): Finding => ({ id: f(n), claim: `Fact ${n}`, label: "VERIFIED_SOURCE", source_url: "https://northwind.example/about", retrieved_at: "2026-11-25T10:00:00.000Z", snippet: `Fact ${n} snippet`, ...over });

async function seedFindings(findings: Finding[], injection = false) {
  await store.replaceFindings(ORG_A, companyId, runId, findings, injection);
}

const conflictPair = (): Finding[] => [
  verified(1, { claim: "About 120 employees", field: "employee_count", label: "CONFLICTING" }),
  verified(2, { claim: "About 300 employees", field: "employee_count", label: "CONFLICTING" }),
  verified(3, { claim: "Sells software", field: "industry" }),
];

beforeEach(() => {
  store = new FakeStore();
  seen = [];
  store.addOrg(ORG_A, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG_A, ADMIN_A, ["admin"]);
  store.addMember(ORG_A, RES_A, ["researcher"]);
  store.addMember(ORG_A, REV_A, ["reviewer"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  store.icps.push({ org_id: ORG_A, id: store.id("0c0c0c0c"), version: 3, criteria: icp, source: "manual", evidence: [], created_by: null, created_at: new Date().toISOString() });
  companyId = addCompany(ORG_A);
  runId = addRun(ORG_A, companyId);
  setEvidenceClock(() => TODAY);
  // A scoring function of the test: counts what it was given and answers by the facts left.
  setComputeScore((input): ScoringOutcome => {
    seen.push(input);
    const usable = input.findings.filter((x) => x.label === "VERIFIED_SOURCE");
    if (input.findings.some((x) => x.label === "CONFLICTING")) return { status: "NEEDS_RESOLUTION", score: null, reason: "Two facts disagree.", usable_facts: usable.length, findings: input.findings };
    if (usable.length < 2) return { status: "NO_EVIDENCE", score: null, reason: "Fewer than 2 verified facts were found, so there is nothing to score.", usable_facts: usable.length, findings: input.findings };
    return {
      status: "SCORED",
      score: { company_id: input.company_id, icp_version: input.icp_version, criteria: [{ id: "C2_size", result: "MET", fact_ids: usable.map((x) => x.id), explanation: "Employee count is inside the range.", basis: "VERIFIED_SOURCE" }], summary: { met: 1, not_met: 0, unknown: 0 } },
      reason: null,
      usable_facts: usable.length,
      findings: input.findings,
    };
  });
  as(ADMIN_A);
});
afterEach(() => {
  setDeps(null);
  setComputeScore(null);
  setEvidenceClock(null);
  registerExtractorFactory("claude-code", null);
});

describe("GET /api/companies/[id]/findings", () => {
  it("401 without a session; 404 for another organization's company (audited) and for a bad id", async () => {
    as(null);
    expect((await getFindingsRoute(get(), idCtx(companyId))).status).toBe(401);
    as(ADMIN_B);
    const res = await getFindingsRoute(get(), idCtx(companyId));
    expect(res.status).toBe(404);
    expect(ApiErrorBody.parse(await res.json()).error.code).toBe("NOT_FOUND");
    expect(actions("CROSS_ORG_ACCESS_DENIED")).toHaveLength(1);
    expect((await getFindingsRoute(get(), idCtx("nope"))).status).toBe(404);
  });

  it("an empty list before any research; every role may read", async () => {
    for (const u of [ADMIN_A, RES_A, REV_A]) {
      as(u);
      const res = await getFindingsRoute(get(), idCtx(companyId));
      expect(res.status).toBe(200);
      expect(FindingList.parse(await res.json())).toEqual({ run_id: null, findings: [], injection_flagged: false });
    }
  });

  it("citable only for usable facts; every other fact has a plain note; the injection flag is shown", async () => {
    await seedFindings(
      [
        verified(1, { claim: "Sells software", field: "industry" }),
        { id: f(2), claim: "Probably growing fast", label: "AI_HYPOTHESIS" },
        verified(3, { claim: "Opened an office", label: "STALE", published_on: "2024-01-01" }),
        verified(4, { claim: "About 120 employees", field: "employee_count", label: "CONFLICTING" }),
        verified(5, { claim: "About 300 employees", field: "employee_count", label: "CONFLICTING" }),
        verified(6, { claim: "Hired a lot", signal_type: "hiring", published_on: "2025-01-01" }), // stored fresh, but older than 12 months today
        { id: f(7), claim: "Registered in England", label: "REGISTRY" },
        { id: f(8), claim: "Has 90 employees (from your file)", label: "USER_SUPPLIED" },
      ],
      true,
    );
    const body = FindingList.parse(await (await getFindingsRoute(get(), idCtx(companyId))).json());
    const by = Object.fromEntries(body.findings.map((x) => [x.id, x]));
    expect(body.run_id).toBe(runId);
    expect(body.injection_flagged).toBe(true);
    expect(by[f(1)]).toMatchObject({ citable: true, note: null, resolution: null });
    expect(by[f(7)]?.citable).toBe(true);
    expect(by[f(8)]?.citable).toBe(true);
    expect(by[f(2)]).toMatchObject({ citable: false, note: "AI guess, not verified. It cannot be used in a message." });
    expect(by[f(3)]).toMatchObject({ citable: false, note: "Older than your 12-month limit." });
    expect(by[f(4)]).toMatchObject({ citable: false, label: "CONFLICTING" });
    expect(by[f(4)]?.note).toMatch(/disagrees/);
    expect(by[f(6)]).toMatchObject({ citable: false, label: "STALE", note: "Older than your 12-month limit." });
    for (const x of body.findings) if (!x.citable) expect((x.note ?? "").length).toBeGreaterThan(0);
  });

  it("never shows another organization's findings", async () => {
    await seedFindings([verified(1)]);
    const other = addCompany(ORG_B);
    as(ADMIN_B);
    const body = FindingList.parse(await (await getFindingsRoute(get(), idCtx(other))).json());
    expect(body.findings).toEqual([]);
  });
});

describe("GET /api/companies/[id]/score", () => {
  it("NOT_RESEARCHED before any score; 404 for another organization", async () => {
    const body = ScoreResult.parse(await (await getScoreRoute(get(), idCtx(companyId))).json());
    expect(body).toMatchObject({ status: "NOT_RESEARCHED", score: null, usable_facts: 0, created_at: null });
    as(ADMIN_B);
    expect((await getScoreRoute(get(), idCtx(companyId))).status).toBe(404);
    as(null);
    expect((await getScoreRoute(get(), idCtx(companyId))).status).toBe(401);
  });

  it("maps SCORED, NO_EVIDENCE and NEEDS_RESOLUTION", async () => {
    const scored: ScoringOutcome = {
      status: "SCORED",
      score: { company_id: companyId, icp_version: 3, criteria: [{ id: "C1_industry", result: "MET", fact_ids: [f(1)], explanation: "Sells software.", basis: "VERIFIED_SOURCE" }, { id: "C2_size", result: "UNKNOWN", fact_ids: [], explanation: "No size found.", basis: "NONE" }], summary: { met: 1, not_met: 0, unknown: 1 } },
      reason: null,
      usable_facts: 3,
      findings: [],
    };
    await store.saveScore(ORG_A, companyId, runId, scored, 3);
    let body = ScoreResult.parse(await (await getScoreRoute(get(), idCtx(companyId))).json());
    expect(body.status).toBe("SCORED");
    expect(body.score?.summary).toEqual({ met: 1, not_met: 0, unknown: 1 });
    expect(body.usable_facts).toBe(3);
    expect(body.reason).toBeNull();

    await store.saveScore(ORG_A, companyId, runId, { status: "NO_EVIDENCE", score: null, reason: "Fewer than 2 verified facts were found, so there is nothing to score.", usable_facts: 1, findings: [] }, 3);
    body = ScoreResult.parse(await (await getScoreRoute(get(), idCtx(companyId))).json());
    expect(body).toMatchObject({ status: "NO_EVIDENCE", score: null, usable_facts: 1 });
    expect(body.reason).toMatch(/Fewer than 2/);

    await store.saveScore(ORG_A, companyId, runId, { status: "NEEDS_RESOLUTION", score: null, reason: null, usable_facts: 2, findings: [] }, 3);
    body = ScoreResult.parse(await (await getScoreRoute(get(), idCtx(companyId))).json());
    expect(body.status).toBe("NEEDS_RESOLUTION");
    expect(body.reason).toMatch(/reviewer must pick/);
    expect(store.scores).toHaveLength(1); // one current score per company
  });
});

describe("POST /api/companies/[id]/resolution", () => {
  beforeEach(async () => {
    await seedFindings(conflictPair());
    await store.saveScore(ORG_A, companyId, runId, { status: "NEEDS_RESOLUTION", score: null, reason: "Two facts disagree.", usable_facts: 1, findings: [] }, 3);
    store.companies.find((c) => c.id === companyId)!.status = "NEEDS_RESOLUTION";
  });

  it("401, 403 for a researcher, 400 for a missing finding id", async () => {
    as(null);
    expect((await postResolution(postJson({ finding_id: f(1) }), idCtx(companyId))).status).toBe(401);
    as(RES_A);
    expect((await postResolution(postJson({ finding_id: f(1) }), idCtx(companyId))).status).toBe(403);
    as(REV_A);
    expect((await postResolution(postJson({}), idCtx(companyId))).status).toBe(400);
    expect(store.findings.every((x) => x.resolution === null)).toBe(true);
  });

  it("404 for another organization's company; nothing changes", async () => {
    as(ADMIN_B);
    expect((await postResolution(postJson({ finding_id: f(1) }), idCtx(companyId))).status).toBe(404);
    expect(store.findings.every((x) => x.resolution === null)).toBe(true);
  });

  it("a reviewer picks the right fact: CHOSEN and REJECTED, scored again, company leaves NEEDS_RESOLUTION, audited", async () => {
    // A second verified fact makes 2 usable facts once the conflict is gone.
    await seedFindings([...conflictPair(), verified(4, { claim: "Uses TypeScript", field: "tech" })]);
    as(REV_A);
    const res = await postResolution(postJson({ finding_id: f(1), note: "The about page is newer" }), idCtx(companyId));
    expect(res.status).toBe(200);
    const body = ScoreResult.parse(await res.json());
    expect(body.status).toBe("SCORED");
    expect(body.usable_facts).toBe(3);

    const rows = store.findings;
    expect(rows.find((x) => x.id === f(1))?.resolution).toBe("CHOSEN");
    expect(rows.find((x) => x.id === f(2))?.resolution).toBe("REJECTED");
    expect(rows.find((x) => x.id === f(3))?.resolution).toBeNull();

    // computeScore saw the chosen fact as verified and never saw the rejected one.
    const input = seen[seen.length - 1]!;
    expect(input.findings.map((x) => [x.id, x.label])).toEqual([[f(1), "VERIFIED_SOURCE"], [f(3), "VERIFIED_SOURCE"], [f(4), "VERIFIED_SOURCE"]]);
    expect(input.icp_version).toBe(3);
    expect(input.company).toEqual({ country: "GB", employees: 120 });
    expect(input.today).toBe("2026-11-25");
    expect(input.icp.signals).toEqual(["hiring"]);

    expect(store.companies.find((c) => c.id === companyId)?.status).toBe("RESEARCHED");
    expect(store.runs.find((r) => r.id === runId)?.status).toBe("RESEARCHED");
    expect(actions("CONFLICT_RESOLVED")).toHaveLength(1);
    expect(actions("CONFLICT_RESOLVED")[0]).toMatchObject({ actor: REV_A, orgId: ORG_A, details: { chosen_finding_id: f(1), rejected_finding_ids: [f(2)], field: "employee_count" } });
    expect(actions("SCORE_SAVED").length).toBeGreaterThan(0);

    // The findings route now shows the decision: chosen is citable, rejected is not.
    const list = FindingList.parse(await (await getFindingsRoute(get(), idCtx(companyId))).json());
    expect(list.findings.find((x) => x.id === f(1))).toMatchObject({ citable: true, resolution: "CHOSEN", label: "VERIFIED_SOURCE" });
    expect(list.findings.find((x) => x.id === f(2))).toMatchObject({ citable: false, resolution: "REJECTED" });
    expect(ScoreResult.parse(await (await getScoreRoute(get(), idCtx(companyId))).json()).status).toBe("SCORED");
  });

  it("an admin may resolve too; fewer than 2 verified facts after resolving ends NO_EVIDENCE", async () => {
    as(ADMIN_A);
    const res = await postResolution(postJson({ finding_id: f(2) }), idCtx(companyId));
    expect(res.status).toBe(200);
    expect(ScoreResult.parse(await res.json()).status).toBe("SCORED"); // chosen fact + the industry fact = 2 usable facts

    await seedFindings(conflictPair().slice(0, 2)); // only the two disagreeing facts: one is left after resolving
    store.companies.find((c) => c.id === companyId)!.status = "NEEDS_RESOLUTION";
    const none = await postResolution(postJson({ finding_id: f(1) }), idCtx(companyId));
    expect(ScoreResult.parse(await none.json())).toMatchObject({ status: "NO_EVIDENCE", usable_facts: 1 });
    expect(store.companies.find((c) => c.id === companyId)?.status).toBe("NO_EVIDENCE");
  });

  it("409 when the fact is not part of an open conflict, and 409 when nothing is left to resolve", async () => {
    as(REV_A);
    expect((await postResolution(postJson({ finding_id: f(3) }), idCtx(companyId))).status).toBe(409); // verified, not in conflict
    expect((await postResolution(postJson({ finding_id: f(99) }), idCtx(companyId))).status).toBe(409); // unknown fact
    expect(store.findings.every((x) => x.resolution === null)).toBe(true);
    expect((await postResolution(postJson({ finding_id: f(1) }), idCtx(companyId))).status).toBe(200);
    const again = await postResolution(postJson({ finding_id: f(2) }), idCtx(companyId));
    expect(again.status).toBe(409);
    expect(ApiErrorBody.parse(await again.json()).error.message).toMatch(/nothing to resolve/);
  });

  it("409 for a company without any findings", async () => {
    const other = addCompany(ORG_A);
    as(REV_A);
    expect((await postResolution(postJson({ finding_id: f(1) }), idCtx(other))).status).toBe(409);
  });

  it("two conflicts on different fields: resolving one keeps the company in NEEDS_RESOLUTION", async () => {
    await seedFindings([
      ...conflictPair(),
      verified(4, { claim: "Based in Leeds", field: "location", label: "CONFLICTING" }),
      verified(5, { claim: "Based in York", field: "location", label: "CONFLICTING" }),
    ]);
    as(REV_A);
    const body = ScoreResult.parse(await (await postResolution(postJson({ finding_id: f(1) }), idCtx(companyId))).json());
    expect(body.status).toBe("NEEDS_RESOLUTION");
    expect(store.companies.find((c) => c.id === companyId)?.status).toBe("NEEDS_RESOLUTION");
    expect(store.findings.find((x) => x.id === f(4))?.resolution).toBeNull();
  });

  it("three-way conflict: the others on the same field are all rejected", async () => {
    await seedFindings([
      verified(1, { field: "employee_count", label: "CONFLICTING", claim: "120" }),
      verified(2, { field: "employee_count", label: "CONFLICTING", claim: "300" }),
      verified(3, { field: "employee_count", label: "CONFLICTING", claim: "500" }),
    ]);
    as(REV_A);
    expect((await postResolution(postJson({ finding_id: f(2) }), idCtx(companyId))).status).toBe(200);
    expect(store.findings.map((x) => x.resolution)).toEqual(["REJECTED", "CHOSEN", "REJECTED"]);
  });
});

describe("RunStorePort M4: claimRun, saveFindings, saveScore", () => {
  it("claimRun fills icp.input and company.employees", async () => {
    const queued = addRun(ORG_A, companyId, "QUEUED");
    const claimed = await createRunStorePort(store, ORG_A).claimRun(queued);
    expect(claimed?.company.employees).toBe(120);
    expect(claimed?.icp.input).toEqual({ ...icp });
    expect(claimed?.icp.version).toBe(3);
    const noFile = addCompany(ORG_A, null);
    const q2 = addRun(ORG_A, noFile, "QUEUED");
    expect((await createRunStorePort(store, ORG_A).claimRun(q2))?.company.employees).toBeNull();
  });

  it("saveFindings replaces the company's findings and audits counts only; saveScore keeps one current score", async () => {
    const working = addRun(ORG_A, companyId, "RESEARCHING");
    const port = createRunStorePort(store, ORG_A);
    await port.saveFindings!(working, [verified(1), { id: f(2), claim: "A guess", label: "AI_HYPOTHESIS" }], true);
    expect(store.findings.map((x) => x.id)).toEqual([f(1), f(2)]);
    await port.saveFindings!(working, [verified(3)], false); // a new run replaces
    expect(store.findings.map((x) => x.id)).toEqual([f(3)]);
    expect((await store.loadEvidence(ORG_A, companyId)).injectionFlagged).toBe(false);
    await port.saveFindings!(working, [verified(3)], true);
    expect((await store.loadEvidence(ORG_A, companyId)).injectionFlagged).toBe(true);
    expect(actions("FINDINGS_SAVED")[0]?.details).toEqual({ company_id: companyId, count: 2, labels: { VERIFIED_SOURCE: 1, AI_HYPOTHESIS: 1 } });
    expect(actions("INJECTION_FLAGGED")).toHaveLength(2);

    await port.saveScore!(working, { status: "NO_EVIDENCE", score: null, reason: "Fewer than 2 verified facts were found, so there is nothing to score.", usable_facts: 1, findings: [] });
    await port.saveScore!(working, { status: "NEEDS_RESOLUTION", score: null, reason: null, usable_facts: 0, findings: [] });
    expect(store.scores).toHaveLength(1);
    expect(store.scores[0]).toMatchObject({ status: "NEEDS_RESOLUTION", icp_version: 3, criteria: [], summary: {} });
    expect(actions("NO_EVIDENCE_RECORDED")).toHaveLength(1);
    expect(actions("SCORE_SAVED")).toHaveLength(2);
    // Audit details never hold claims, snippets or page text.
    expect(JSON.stringify(store.audits)).not.toMatch(/snippet|A guess/);
  });

  it("another organization's run id is never touched; a run that is not working writes nothing", async () => {
    const foreign = addCompany(ORG_B);
    const foreignRun = addRun(ORG_B, foreign, "RESEARCHING");
    const port = createRunStorePort(store, ORG_A);
    await expect(port.saveFindings!(foreignRun, [verified(1)], false)).rejects.toBeInstanceOf(RunNotFoundError);
    await expect(port.saveScore!(foreignRun, { status: "NO_EVIDENCE", score: null, reason: null, usable_facts: 0, findings: [] })).rejects.toBeInstanceOf(RunNotFoundError);
    expect(store.findings).toHaveLength(0);
    expect(store.scores).toHaveLength(0);
    await port.saveFindings!(runId, [verified(1)], false); // runId is NEEDS_RESOLUTION: finished
    expect(store.findings).toHaveLength(0);
  });
});

describe("extractor resolver (AI_PROVIDER)", () => {
  it("default: no extraction", () => {
    expect(resolveExtractor({})).toBeNull();
    expect(resolveExtractor({ AI_PROVIDER: "something-else" })).toBeNull();
  });
  it("mock: the fixture extractor, but never in a plain production build", async () => {
    const ex = resolveExtractor({ AI_PROVIDER: "mock" });
    expect(typeof ex?.extract).toBe("function");
    expect(resolveExtractor({ AI_PROVIDER: "mock", NODE_ENV: "production" })).toBeNull();
    expect(resolveExtractor({ AI_PROVIDER: "mock", NODE_ENV: "production", STOOL_ALLOW_DEV_PROVIDERS: "1" })).not.toBeNull();
  });
  it("anthropic: needs a key (no paid call is made here); claude-code: none until its factory is registered", () => {
    expect(resolveExtractor({ AI_PROVIDER: "anthropic" })).toBeNull();
    expect(typeof resolveExtractor({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "test-not-a-key" })?.extract).toBe("function");
    expect(resolveExtractor({ AI_PROVIDER: "claude-code" })).toBeNull();
    const fake = { extract: async () => ({}) };
    registerExtractorFactory("claude-code", () => fake);
    expect(resolveExtractor({ AI_PROVIDER: "claude-code" })).toBe(fake);
  });
});

describe("SQL signatures (ERR-CO-028): the store calls match the migration", () => {
  const sql = readFileSync("supabase/migrations/20261127010000_be_m4_evidence_support.sql", "utf8");
  const ts = readFileSync("lib/server/supabase-store.ts", "utf8");
  it("replace_company_findings(p_org_id, p_company_id, p_run_id, p_findings, p_injection)", () => {
    expect(sql).toMatch(/function public\.replace_company_findings\(p_org_id uuid, p_company_id uuid, p_run_id uuid, p_findings jsonb, p_injection boolean\)/);
    expect(ts).toMatch(/rpc\("replace_company_findings", \{ p_org_id: orgId, p_company_id: companyId, p_run_id: runId, p_findings: findings, p_injection: injectionFlagged \}\)/);
  });
  it("apply_conflict_resolution(p_org_id, p_company_id, p_chosen, p_rejected)", () => {
    expect(sql).toMatch(/function public\.apply_conflict_resolution\(p_org_id uuid, p_company_id uuid, p_chosen uuid, p_rejected uuid\[\]\)/);
    expect(ts).toMatch(/rpc\("apply_conflict_resolution", \{ p_org_id: orgId, p_company_id: companyId, p_chosen: chosenId, p_rejected: rejectedIds \}\)/);
  });
  it("both functions are service-role only, and the columns used exist in the migration or the M0 schema", () => {
    expect(sql).toMatch(/revoke all on function public\.replace_company_findings\(uuid, uuid, uuid, jsonb, boolean\) from public, anon, authenticated/);
    expect(sql).toMatch(/grant execute on function public\.apply_conflict_resolution\(uuid, uuid, uuid, uuid\[\]\) to service_role/);
    const m0 = readFileSync("supabase/migrations/20261123000100_be_m0_schema_draft.sql", "utf8");
    for (const col of ["claim", "field", "label", "source_url", "retrieved_at", "published_on", "snippet", "signal_type"]) expect(m0).toContain(col);
    for (const col of ["resolution", "injection_flagged", "run_id", "usable_facts", "reason"]) expect(sql).toContain(col);
  });
});
