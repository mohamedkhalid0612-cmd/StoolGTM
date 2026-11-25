/**
 * LIVE route tests for the M4 API (WS-SEC M4; NFR-SEC-2 "another organization's resource is 404, never 403", AC31-style).
 * Routes: GET /api/companies/[id]/findings, GET /api/companies/[id]/score, POST /api/companies/[id]/resolution
 * (contract: lib/contracts/evidence.ts). Needs a running app (APP_BASE_URL) plus the Supabase credentials; skipped otherwise.
 * The coordinator runs it after the be and sec M4 migrations are applied and the BE routes are merged. Uses the QA harness
 * (tests/support); rows are seeded with the secret key; the harness deletes everything in afterAll.
 *
 * For every route the response for Org A's company, asked by Org B, must be IDENTICAL to the response for an id that does not
 * exist (same status and body), so nothing about Org A is revealed. Org A's findings and score must stay untouched.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const skip = skipReason(true);
announceSkip("routes-m4", skip);

const NO_SUCH_ID = "00000000-0000-4000-8000-000000000000";

describe.skipIf(!!skip)("M4 routes: cross-organization 404 and role checks (live)", () => {
  let h: Harness;
  let adminA: TestClient;
  let researcherA: TestClient;
  let reviewerA: TestClient;
  let adminB: TestClient;
  let reviewerB: TestClient;
  let companyA = "";
  let conflictA = "";
  let conflictA2 = "";

  async function seed(path: string, row: Record<string, unknown>): Promise<string> {
    const r = await h.service("POST", path, row, "return=representation");
    const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
    if (!id) throw new Error(`seed ${path}: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    return id;
  }
  async function stored() {
    const f = await h.service("GET", `/findings?select=id,label,claim&company_id=eq.${companyA}&order=id`);
    const s = await h.service("GET", `/scores?select=id,summary,criteria&company_id=eq.${companyA}`);
    const c = await h.service("GET", `/companies?select=status&id=eq.${companyA}`);
    return { findings: f.json, scores: s.json, company: c.json };
  }

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    const orgA = await h.createTestOrg("m4a");
    const orgB = await h.createTestOrg("m4b");
    adminA = h.clientFor(await h.createTestUser(orgA.id, ["admin"]));
    researcherA = h.clientFor(await h.createTestUser(orgA.id, ["researcher"]));
    reviewerA = h.clientFor(await h.createTestUser(orgA.id, ["reviewer"]));
    adminB = h.clientFor(await h.createTestUser(orgB.id, ["admin"]));
    reviewerB = h.clientFor(await h.createTestUser(orgB.id, ["reviewer"]));
    companyA = await seed("/companies", { org_id: orgA.id, name: "test m4 route co", domain_normalized: `m4-${h.runId}.example`, country: "GB", source_of_record: "test", collected_on: "2026-11-01", status: "NEEDS_RESOLUTION" });
    const run = await seed("/research_runs", { org_id: orgA.id, company_id: companyA, status: "NEEDS_RESOLUTION", attempts: 1 });
    const base = { org_id: orgA.id, company_id: companyA, run_id: run, label: "CONFLICTING", field: "employee_count", source_url: "https://example.com/about", retrieved_at: new Date().toISOString() };
    conflictA = await seed("/findings", { ...base, claim: "120 employees", snippet: "We are 120 people." });
    conflictA2 = await seed("/findings", { ...base, claim: "300 employees", snippet: "We are 300 people." });
    await seed("/scores", { org_id: orgA.id, company_id: companyA, icp_version: 1, criteria: [], summary: {}, run_id: run, status: "NEEDS_RESOLUTION", reason: "Two facts disagree." });
  }, 180_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 180_000);

  it("control: Org A's admin reads its findings and score (200)", async () => {
    const f = await adminA.app("GET", `/api/companies/${companyA}/findings`);
    expect(f.status, f.text.slice(0, 200)).toBe(200);
    expect(JSON.stringify(f.json)).toContain(conflictA);
    const s = await adminA.app("GET", `/api/companies/${companyA}/score`);
    expect(s.status, s.text.slice(0, 200)).toBe(200);
  });

  it("GET findings and GET score: Org B gets the same 404 as for an id that does not exist", async () => {
    for (const leaf of ["findings", "score"]) {
      expectCrossOrgDenied(await adminB.app("GET", `/api/companies/${companyA}/${leaf}`), await adminB.app("GET", `/api/companies/${NO_SUCH_ID}/${leaf}`));
    }
  });

  it("POST resolution on Org A's company: Org B (admin and reviewer) gets 404, never 403, the same as for an id that does not exist; nothing of Org A changes", async () => {
    const before = await stored();
    for (const b of [adminB, reviewerB]) {
      for (const body of [{ finding_id: conflictA }, { finding_id: NO_SUCH_ID }]) {
        expectCrossOrgDenied(await b.app("POST", `/api/companies/${companyA}/resolution`, body), await b.app("POST", `/api/companies/${NO_SUCH_ID}/resolution`, body));
      }
    }
    expect(await stored()).toEqual(before);
  });

  it("a user without a session gets 401 on the three routes", async () => {
    for (const [method, path] of [["GET", `/api/companies/${companyA}/findings`], ["GET", `/api/companies/${companyA}/score`], ["POST", `/api/companies/${companyA}/resolution`]] as const) {
      const res = await fetch(`${appBase}${path}`, { method });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("roles inside the organization: a researcher reads (200) but cannot resolve (403); nothing changes", async () => {
    const before = await stored();
    expect((await researcherA.app("GET", `/api/companies/${companyA}/findings`)).status).toBe(200);
    expect((await researcherA.app("GET", `/api/companies/${companyA}/score`)).status).toBe(200);
    expect((await researcherA.app("POST", `/api/companies/${companyA}/resolution`, { finding_id: conflictA })).status).toBe(403);
    expect(await stored()).toEqual(before);
  });

  it("a reviewer of Org A cannot choose a finding that is not part of an open conflict (409), and an invalid body is refused (400-class); nothing changes", async () => {
    const before = await stored();
    const wrong = await reviewerA.app("POST", `/api/companies/${companyA}/resolution`, { finding_id: NO_SUCH_ID });
    expect([404, 409], wrong.text.slice(0, 200)).toContain(wrong.status);
    const empty = await reviewerA.app("POST", `/api/companies/${companyA}/resolution`, {});
    expect(empty.status).toBeGreaterThanOrEqual(400);
    expect(empty.status).toBeLessThan(500);
    expect(await stored()).toEqual(before);
  });

  it("the findings and score responses never contain secrets or page text beyond the 300 character snippet", async () => {
    const f = await adminA.app("GET", `/api/companies/${companyA}/findings`);
    expect(f.text).not.toMatch(/sb_secret_|sk-ant-|\bfc-[A-Za-z0-9]{20}|service_role/i);
    for (const row of ((f.json as { findings?: { snippet?: string | null }[] } | null)?.findings ?? [])) expect((row.snippet ?? "").length).toBeLessThanOrEqual(300);
    expect(conflictA2).toBeTruthy();
  });
});
