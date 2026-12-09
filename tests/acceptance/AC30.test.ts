/**
 * AC30: Unauthorized organization access (US14). PRD v2.2 §13.10 fixture X6.   Plans: T-M1-A04, T-M1-03.
 * X6: two organizations; user U_B belongs to Org B and requests Org A's resources
 * -> 404 on every request, generic NOT_FOUND with no data (identical to a non-existent id); CROSS_ORG_ACCESS_DENIED logged.
 *
 * Test name -> requirement / test ID
 *   "AC30 route: U_B <METHOD path> on Org A id -> 404, generic NOT_FOUND"      NFR-SEC-2        T-M1-A04, T-M1-03
 *   "AC30 route: org override attempts never reach Org A"              NFR-SEC-2        T-M1-03
 *   "AC30 route: session-scoped routes return only Org B data"         NFR-SEC-2        T-M1-03
 *   "AC30 route: Org A state unchanged; CROSS_ORG_ACCESS_DENIED audited" NFR-SEC-2, FR-LOG-1  T-M1-A04, T-M1-03
 *   "AC30 data: U_B token cannot read <table> rows of Org A"            NFR-SEC-1        T-M1-A04
 *   "AC30 data: U_B token cannot insert/update/delete Org A rows"       NFR-SEC-1        T-M1-A04
 *   "AC30 BLOCKED (M2/M5): c_101 view / export / approve"               US14             T-M1-A04 (routes arrive later)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ICP_X8 } from "../fixtures";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { bodyLeaks, expectCrossOrgDenied } from "../support/assertions";
import { createHarness, type Harness, type TestClient, type TestUser } from "../support/supabase";

const dbSkip = skipReason(false);
const appSkip = skipReason(true);
announceSkip("AC30 data", dbSkip);
announceSkip("AC30 route", appSkip);

/** Every table with an org_id column (M0 schema). */
const ORG_TABLES = [
  "memberships", "icp_versions", "import_jobs", "companies", "import_rows", "contacts",
  "suppression_entries", "client_entries", "holds", "research_runs", "run_log_entries",
  "findings", "scores", "drafts", "audit_events", "usage_counters",
  "notification_cursors", "notification_reads", // CR-012: no user privilege at all (expect 401/403 or empty)
];

interface World {
  h: Harness;
  orgA: { id: string; name: string };
  orgB: { id: string; name: string };
  adminA: TestUser;
  userB: TestUser; // U_B: admin of Org B (strongest role, so a denial is about the organization, not the role)
  bClient: TestClient;
  companyA: string; // c_101
}

async function buildWorld(withApp: boolean): Promise<World> {
  const h = createHarness(live!, { appBase: withApp ? appBase : null });
  const orgA = await h.createTestOrg("ac30_a");
  const orgB = await h.createTestOrg("ac30_b");
  const adminA = await h.createTestUser(orgA.id, ["admin"]);
  const userB = await h.createTestUser(orgB.id, ["admin"]);
  const company = await h.seed<{ id: string }>("companies", {
    org_id: orgA.id, name: "Northwind Logistics Ltd", domain_normalized: "northwind.example", country: "GB",
    source_of_record: "Own CRM export", collected_on: "2026-10-01", status: "RESEARCHED", icp_version: 1,
  });
  await h.seed("icp_versions", { org_id: orgA.id, version: 1, criteria: ICP_X8, freshness_months: 12 });
  await h.seed("suppression_entries", { org_id: orgA.id, type: "domain", value: "marigold.example", reason: "opted out 2026-09-01" });
  return { h, orgA, orgB, adminA, userB, bClient: h.clientFor(userB), companyA: company.id };
}

describe.skipIf(!!appSkip)("AC30 route: cross-organization access through the API", () => {
  let w: World;
  beforeAll(async () => { w = await buildWorld(true); });
  afterAll(async () => { await w?.h.cleanup(); });

  // Routes that name another organization's resource by ID. U_B uses Org A's user id (a resource of Org A).
  const idRoutes = [
    { name: "PATCH /api/members/[userId]", method: "PATCH", path: (a: World) => `/api/members/${a.adminA.id}`, body: { roles: ["researcher"] } },
    { name: "DELETE /api/members/[userId]", method: "DELETE", path: (a: World) => `/api/members/${a.adminA.id}` },
  ];
  for (const r of idRoutes) {
    it(`AC30 route: U_B ${r.name} on Org A id -> 404, generic NOT_FOUND identical to a non-existent id`, async () => {
      const res = await w.bClient.app(r.method, r.path(w), r.body);
      // Baseline: the same request for a user id that exists nowhere. Org A's id must look exactly the same.
      const nonexistent = r.path(w).replace(w.adminA.id, crypto.randomUUID());
      const baseline = await w.bClient.app(r.method, nonexistent, r.body);
      expectCrossOrgDenied(res, baseline);
    });
  }

  it("AC30 route: org override attempts never reach Org A (query, header, body)", async () => {
    const attempts = [
      await w.bClient.app("POST", `/api/icp?org_id=${w.orgA.id}`, ICP_X8),
      await w.bClient.app("POST", "/api/icp", { ...ICP_X8, org_id: w.orgA.id }, { "x-org-id": w.orgA.id }),
      await w.bClient.app("GET", `/api/icp?org_id=${w.orgA.id}`, undefined, { "x-org-id": w.orgA.id }),
    ];
    for (const res of attempts) {
      // Either ignored (Org B's own data, never Org A's) or rejected; never Org A's content.
      expect(bodyLeaks(res, [w.orgA.id, w.orgA.name, w.adminA.email, w.adminA.id])).toEqual([]);
    }
    const aVersions = await w.h.readAdmin<{ version: number }>("icp_versions", `select=version&org_id=eq.${w.orgA.id}`);
    expect(aVersions.map((v) => v.version)).toEqual([1]); // only the seeded v1: nothing was written into Org A
  });

  it("AC30 route: session-scoped routes return only Org B data", async () => {
    const leaks = [w.orgA.id, w.orgA.name, w.adminA.email, w.adminA.id];
    for (const path of ["/api/me", "/api/members", "/api/icp"]) {
      const res = await w.bClient.app("GET", path);
      expect(res.status, path).toBe(200);
      expect(bodyLeaks(res, leaks), `${path} leaked Org A data`).toEqual([]);
    }
  });

  it("AC30 route: Org A state unchanged; CROSS_ORG_ACCESS_DENIED audited", async () => {
    const a = await w.h.readAdmin<{ roles: string[]; status: string }>("memberships", `select=roles,status&org_id=eq.${w.orgA.id}&user_id=eq.${w.adminA.id}`);
    expect(a).toEqual([{ roles: ["admin"], status: "active" }]);
    const events = await w.h.auditEvents(w.orgB.id, "CROSS_ORG_ACCESS_DENIED");
    const forA = await w.h.auditEvents(w.orgA.id, "CROSS_ORG_ACCESS_DENIED");
    // Logged against the caller's organization (B) or the targeted one (A): at least one per denied route.
    expect(events.length + forA.length).toBeGreaterThanOrEqual(idRoutes.length);
    const actors = new Set([...events, ...forA].map((e) => e.actor));
    expect(actors.has(w.userB.id)).toBe(true);
  });

  // The c_101 view/export/approve routes arrive with M2 (company view) and M5 (export, approve). Activate with env:
  //   CROSS_ORG_ROUTES="GET /api/companies/{c101};POST /api/exports/{c101};POST /api/drafts/{c101}/approve"
  const extra = (process.env.CROSS_ORG_ROUTES ?? "").split(";").map((s) => s.trim()).filter(Boolean);
  it.skipIf(extra.length === 0)("AC30 BLOCKED (M2/M5): U_B on c_101 view / export / approve -> 404, generic NOT_FOUND", async () => {
    for (const spec of extra) {
      const [method, path] = spec.split(" ");
      const res = await w.bClient.app(method, path.replace("{c101}", w.companyA), method === "GET" ? undefined : {});
      expectCrossOrgDenied(res);
    }
  });
});

describe.skipIf(!!dbSkip)("AC30 data: cross-organization access through the Data API with U_B's token", () => {
  let w: World;
  beforeAll(async () => { w = await buildWorld(false); });
  afterAll(async () => { await w?.h.cleanup(); });

  for (const table of ["organizations", ...ORG_TABLES]) {
    it(`AC30 data: U_B token cannot read ${table} rows of Org A`, async () => {
      const col = table === "organizations" ? "id" : "org_id";
      const res = await w.bClient.rest("GET", `/${table}?select=*&${col}=eq.${w.orgA.id}`);
      // Privilege errors (401/403/42501) and RLS-filtered empty results both mean no data leaks.
      if (res.status === 200) expect(res.json).toEqual([]);
      else expect([401, 403]).toContain(res.status);
      expect(bodyLeaks(res, [w.orgA.id, w.orgA.name, w.adminA.email])).toEqual([]);
    });
  }

  it("AC30 data: U_B token cannot insert/update/delete Org A rows", async () => {
    const ins = await w.bClient.rest("POST", "/icp_versions", { org_id: w.orgA.id, version: 2, criteria: ICP_X8, freshness_months: 12 }, "return=representation");
    expect(ins.status).toBeGreaterThanOrEqual(400);
    const upd = await w.bClient.rest("PATCH", `/organizations?id=eq.${w.orgA.id}`, { name: "hijacked" }, "return=representation");
    if (upd.status === 200) expect(upd.json).toEqual([]);
    else expect(upd.status).toBeGreaterThanOrEqual(400);
    const roleEsc = await w.bClient.rest("PATCH", `/memberships?org_id=eq.${w.orgA.id}&user_id=eq.${w.adminA.id}`, { roles: ["reviewer"] }, "return=representation");
    if (roleEsc.status === 200) expect(roleEsc.json).toEqual([]);
    else expect(roleEsc.status).toBeGreaterThanOrEqual(400);
    const del = await w.bClient.rest("DELETE", `/companies?id=eq.${w.companyA}`, undefined, "return=representation");
    if (del.status === 200) expect(del.json).toEqual([]);
    else expect(del.status).toBeGreaterThanOrEqual(400);
    // Org A is exactly as seeded.
    const org = await w.h.readAdmin<{ name: string }>("organizations", `select=name&id=eq.${w.orgA.id}`);
    expect(org[0].name).toBe(w.orgA.name);
    const m = await w.h.readAdmin<{ roles: string[] }>("memberships", `select=roles&org_id=eq.${w.orgA.id}&user_id=eq.${w.adminA.id}`);
    expect(m[0].roles).toEqual(["admin"]);
    expect(await w.h.readAdmin("companies", `select=id&id=eq.${w.companyA}`)).toHaveLength(1);
    expect(await w.h.readAdmin("icp_versions", `select=version&org_id=eq.${w.orgA.id}`)).toHaveLength(1);
  });

  it("AC30 data: U_B token cannot forge audit events for Org A, and cannot update or delete any", async () => {
    const forge = await w.bClient.rest("POST", "/audit_events", { org_id: w.orgA.id, action: "ROLE_DENIED" }, "return=minimal");
    // Inserting is allowed by the M0 grants; RLS must reject an org_id that is not the caller's. WS-SEC owns the policy.
    expect(forge.status, "inserting an audit event for another organization must be rejected").toBeGreaterThanOrEqual(400);
    const del = await w.bClient.rest("DELETE", "/audit_events?id=gt.0", undefined, "return=minimal");
    expect(del.status).toBeGreaterThanOrEqual(400);
  });
});
