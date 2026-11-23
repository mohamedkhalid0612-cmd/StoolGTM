/**
 * AC01: ICP (US01). PRD v2.2 §13.10.   Plan: T-M1-A01 (milestone-01 test.md).
 * Given no ICP: save X8 -> ICP v1, research enabled. Editing -> v2; old scores keep `icp_version: 1`.
 * Log events: ICP_SAVED x2.
 *
 * Test name -> requirement / test ID
 *   "AC01 route: saving X8 creates v1 and enables research"      FR-ICP-1, FR-ICP-4      T-M1-A01
 *   "AC01 route: editing creates v2 and keeps v1 unchanged"      FR-ICP-3               T-M1-A01
 *   "AC01 route: old scores keep icp_version 1"                  FR-ICP-3               T-M1-A01
 *   "AC01 route: ICP_SAVED audit events x2"                      FR-LOG-1               T-M1-A01
 *   "AC01 data: versions are append-only per organization"       FR-ICP-3 (DB unique)    T-M1-A01
 *
 * Live suite. Skips without SUPABASE credentials (DB tests) and without APP_BASE_URL (route tests).
 * See tests/acceptance/README.md for the exact command.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IcpInput, IcpState, IcpVersion } from "../../lib/contracts/icp";
import { ICP_X8, ICP_X8_EDITED } from "../fixtures";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { expectOk } from "../support/assertions";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const dbSkip = skipReason(false);
const appSkip = skipReason(true);
announceSkip("AC01 data", dbSkip);
announceSkip("AC01 route", appSkip);

describe.skipIf(!!appSkip)("AC01 route: ICP versioning through the API", () => {
  let h: Harness;
  let admin: TestClient;
  let orgId: string;
  let seededCompanyId: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    const org = await h.createTestOrg("ac01");
    orgId = org.id;
    admin = h.clientFor(await h.createTestUser(org.id, ["admin"]));
    // X8 pre-state: a researched company scored against ICP v1 (seeded; research itself is M3).
    const company = await h.seed<{ id: string }>("companies", {
      org_id: orgId, name: "Northwind Logistics Ltd", domain_normalized: "northwind.example", country: "GB",
      source_of_record: "Own CRM export", collected_on: "2026-10-01", status: "RESEARCHED", icp_version: 1,
    });
    seededCompanyId = company.id;
  });
  afterAll(async () => { await h?.cleanup(); });

  it("AC01 route: no ICP yet -> research disabled (current is null)", async () => {
    const res = await admin.app("GET", "/api/icp");
    expectOk(res);
    const state = IcpState.parse(res.json);
    expect(state.current).toBeNull();
    expect(state.versions).toEqual([]);
  });

  it("AC01 route: saving X8 creates v1 and enables research", async () => {
    const res = await admin.app("POST", "/api/icp", ICP_X8);
    expectOk(res);
    const v1 = IcpVersion.parse(res.json);
    expect(v1.version).toBe(1);
    expect(v1.criteria).toEqual(IcpInput.parse(ICP_X8));
    const state = IcpState.parse((await admin.app("GET", "/api/icp")).json);
    expect(state.current?.version).toBe(1); // current !== null means research is enabled (FR-ICP-4)
  });

  it("AC01 route: old scores keep icp_version 1 when v2 is saved", async () => {
    await h.seed("scores", {
      org_id: orgId, company_id: seededCompanyId, icp_version: 1,
      criteria: { C1_industry: "MET", C2_size: "MET", C3_expansion: "MET", C4_hiring: "MET" },
      summary: { met: 4, not_met: 0, unknown: 0 },
    });
    const res = await admin.app("POST", "/api/icp", ICP_X8_EDITED);
    expectOk(res);
    expect(IcpVersion.parse(res.json).version).toBe(2);
    const scores = await h.readAdmin<{ icp_version: number }>("scores", `select=icp_version&org_id=eq.${orgId}`);
    expect(scores.map((s) => s.icp_version)).toEqual([1]);
  });

  it("AC01 route: editing creates v2 and keeps v1 unchanged", async () => {
    const state = IcpState.parse((await admin.app("GET", "/api/icp")).json);
    expect(state.current?.version).toBe(2);
    expect(state.current?.criteria).toEqual(IcpInput.parse(ICP_X8_EDITED));
    const v1 = state.versions.find((v) => v.version === 1);
    expect(v1?.criteria).toEqual(IcpInput.parse(ICP_X8));
    expect(state.versions.map((v) => v.version).sort()).toEqual([1, 2]);
  });

  it("AC01 route: ICP_SAVED audit events x2", async () => {
    const events = await h.auditEvents(orgId, "ICP_SAVED");
    expect(events).toHaveLength(2);
  });
});

describe.skipIf(!!dbSkip)("AC01 data: ICP versions at the database level", () => {
  let h: Harness;
  beforeAll(() => { h = createHarness(live!); });
  afterAll(async () => { await h?.cleanup(); });

  it("AC01 data: versions are append-only per organization (unique org_id+version)", async () => {
    const org = await h.createTestOrg("ac01db");
    const row = (version: number) => ({ org_id: org.id, version, criteria: IcpInput.parse(ICP_X8), freshness_months: 12 });
    const v1 = await h.service("POST", "/icp_versions", row(1));
    const v2 = await h.service("POST", "/icp_versions", row(2));
    const dupe = await h.service("POST", "/icp_versions", row(2));
    expect([v1.status, v2.status]).toEqual([201, 201]);
    expect(dupe.status).toBe(409); // 23505 unique violation: version numbers are never reused
    const rows = await h.readAdmin<{ version: number }>("icp_versions", `select=version&org_id=eq.${org.id}&order=version.asc`);
    expect(rows.map((r) => r.version)).toEqual([1, 2]);
  });
});
