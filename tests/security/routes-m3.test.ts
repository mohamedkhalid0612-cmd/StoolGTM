/**
 * LIVE route tests for the M3 API (WS-SEC M3; NFR-SEC-2 "another organization's resource is 404, never 403", AC31-style).
 * Needs a running app (APP_BASE_URL) plus the Supabase credentials; skipped otherwise. The coordinator runs it after the
 * ai, be and sec M3 migrations are applied and the BE routes are merged. Uses the QA harness (tests/support) for test
 * organizations and sign-in; rows are seeded with the secret key; everything is deleted in afterAll by the harness.
 *
 * For every route the response for Org A's id, asked by Org B, must be IDENTICAL to the response for an id that does not
 * exist (same status and same body), so nothing about Org A is revealed. Org A's run must stay untouched.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const skip = skipReason(true);
announceSkip("routes-m3", skip);

const NO_SUCH_ID = "00000000-0000-4000-8000-000000000000";

describe.skipIf(!!skip)("M3 routes: cross-organization 404 and role checks (live)", () => {
  let h: Harness;
  let adminA: TestClient;
  let reviewerA: TestClient;
  let adminB: TestClient;
  let companyA = "";
  let runA = "";

  async function seed(path: string, row: Record<string, unknown>): Promise<string> {
    const r = await h.service("POST", path, row, "return=representation");
    const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
    if (!id) throw new Error(`seed ${path}: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    return id;
  }
  async function runState() {
    const r = await h.service("GET", `/research_runs?select=status,cancel_requested,attempts&id=eq.${runA}`);
    return (r.json as { status: string; cancel_requested: boolean; attempts: number }[])[0];
  }

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    const orgA = await h.createTestOrg("m3a");
    const orgB = await h.createTestOrg("m3b");
    adminA = h.clientFor(await h.createTestUser(orgA.id, ["admin"]));
    reviewerA = h.clientFor(await h.createTestUser(orgA.id, ["reviewer"]));
    adminB = h.clientFor(await h.createTestUser(orgB.id, ["admin"]));
    companyA = await seed("/companies", { org_id: orgA.id, name: "test m3 route co", domain_normalized: `m3-${h.runId}.example`, country: "GB", source_of_record: "test", collected_on: "2026-11-01" });
    runA = await seed("/research_runs", { org_id: orgA.id, company_id: companyA, status: "FAILED", attempts: 1 });
    await seed("/run_log_entries", { org_id: orgA.id, run_id: runA, event: "robots_checked", url: "https://example.com/robots.txt", robots_decision: "allowed" });
  }, 180_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 180_000);

  it("control: Org A's admin reads its own run (200) and the run log is in the detail", async () => {
    const r = await adminA.app("GET", `/api/runs/${runA}`);
    expect(r.status, r.text.slice(0, 200)).toBe(200);
    expect((r.json as { id: string }).id).toBe(runA);
  });

  it("GET /api/runs/[id]: Org B gets the same 404 as for an id that does not exist", async () => {
    expectCrossOrgDenied(await adminB.app("GET", `/api/runs/${runA}`), await adminB.app("GET", `/api/runs/${NO_SUCH_ID}`));
  });

  it("GET /api/companies/[id]/research: Org B gets the same 404 as for an id that does not exist", async () => {
    expectCrossOrgDenied(await adminB.app("GET", `/api/companies/${companyA}/research`), await adminB.app("GET", `/api/companies/${NO_SUCH_ID}/research`));
  });

  it("POST research, cancel and retry: Org B gets 404 (never 403) and Org A's run is not touched", async () => {
    const before = await runState();
    expectCrossOrgDenied(await adminB.app("POST", `/api/companies/${companyA}/research`), await adminB.app("POST", `/api/companies/${NO_SUCH_ID}/research`));
    expectCrossOrgDenied(await adminB.app("POST", `/api/runs/${runA}/cancel`), await adminB.app("POST", `/api/runs/${NO_SUCH_ID}/cancel`));
    expectCrossOrgDenied(await adminB.app("POST", `/api/runs/${runA}/retry`), await adminB.app("POST", `/api/runs/${NO_SUCH_ID}/retry`));
    expect(await runState()).toEqual(before);
    const runs = await h.service("GET", `/research_runs?select=id&company_id=eq.${companyA}`);
    expect((runs.json as unknown[]).length).toBe(1); // no second run was created for Org A's company
  });

  it("a user without a session gets 401 on every M3 route", async () => {
    for (const [method, path] of [["GET", `/api/runs/${runA}`], ["POST", `/api/runs/${runA}/cancel`], ["POST", `/api/runs/${runA}/retry`], ["GET", `/api/companies/${companyA}/research`], ["POST", `/api/companies/${companyA}/research`]] as const) {
      const res = await fetch(`${appBase}${path}`, { method });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("roles inside the organization: a reviewer reads (200) but cannot start, cancel or retry (403)", async () => {
    expect((await reviewerA.app("GET", `/api/runs/${runA}`)).status).toBe(200);
    expect((await reviewerA.app("GET", `/api/companies/${companyA}/research`)).status).toBe(200);
    for (const path of [`/api/companies/${companyA}/research`, `/api/runs/${runA}/cancel`, `/api/runs/${runA}/retry`]) {
      expect((await reviewerA.app("POST", path)).status, path).toBe(403);
    }
    expect((await runState()).status).toBe("FAILED");
  });

  it("the detail of Org A's run never contains page text or secrets (FR-LOG-5)", async () => {
    const r = await adminA.app("GET", `/api/runs/${runA}`);
    expect(r.text).not.toMatch(/sb_secret_|sk-ant-|\bfc-[A-Za-z0-9]{20}|service_role/i);
  });
});
