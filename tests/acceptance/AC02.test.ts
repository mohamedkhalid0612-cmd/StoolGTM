/**
 * AC02: ICP (US01). PRD v2.2 §13.10.   Plan: T-M1-A02.
 * Given no ICP: start research -> refused "Set up an ICP first". Log event: RESEARCH_REFUSED_NO_ICP.
 *
 * Test name -> requirement / test ID
 *   "AC02 data: a new organization has no ICP version"             FR-ICP-4   T-M1-A02
 *   "AC02 route: GET /api/icp reports current=null (research off)" FR-ICP-4   T-M1-A02
 *   "AC02 route: an organization without ICP stays without ICP after a failed save"  FR-ICP-1/4  T-M1-A02
 *   "AC02 research (M3): starting research is refused 'Set up an ICP first' with 409 and RESEARCH_REFUSED_NO_ICP is audited"   FR-ICP-4  T-M1-A02
 *   "AC02 research (M3): no run was created and the company is unchanged"                                                       FR-ICP-4
 *   "AC02 research (M3): after an ICP is saved the same company can be researched"                                              FR-ICP-4
 *
 * Since M3 the research-start route exists (POST /api/companies/[id]/research); RESEARCH_START_PATH is no longer used.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IcpState } from "../../lib/contracts/icp";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { expectApiError, expectOk } from "../support/assertions";
import { addCompanyWithDomain, dbCompanyStatus, dbRuns, pollUntilEnded, saveIcp, startAndGetRunId, startResearch } from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";

const dbSkip = skipReason(false);
const appSkip = skipReason(true);
announceSkip("AC02 data", dbSkip);
announceSkip("AC02 route", appSkip);

describe.skipIf(!!dbSkip)("AC02 data: no ICP", () => {
  let h: Harness;
  beforeAll(() => { h = createHarness(live!); });
  afterAll(async () => { await h?.cleanup(); });

  it("AC02 data: a new organization has no ICP version", async () => {
    const org = await h.createTestOrg("ac02db");
    const rows = await h.readAdmin("icp_versions", `select=id&org_id=eq.${org.id}`);
    expect(rows).toEqual([]);
  });
});

describe.skipIf(!!appSkip)("AC02 route: no ICP -> research stays off", () => {
  let h: Harness;
  let orgId: string;
  let admin: ReturnType<Harness["clientFor"]>;
  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    const org = await h.createTestOrg("ac02");
    orgId = org.id;
    admin = h.clientFor(await h.createTestUser(org.id, ["admin"]));
  });
  afterAll(async () => { await h?.cleanup(); });

  it("AC02 route: GET /api/icp reports current=null (research off)", async () => {
    const res = await admin.app("GET", "/api/icp");
    expectOk(res);
    expect(IcpState.parse(res.json).current).toBeNull();
  });

  it("AC02 route: an organization without ICP stays without ICP after a failed save", async () => {
    const res = await admin.app("POST", "/api/icp", { industries: [], countries: [] });
    expectApiError(res, 400, "VALIDATION_FAILED");
    const rows = await h.readAdmin("icp_versions", `select=id&org_id=eq.${orgId}`);
    expect(rows).toEqual([]);
  });

  let companyId: string;

  it("AC02 research (M3): starting research is refused 'Set up an ICP first' with 409 and RESEARCH_REFUSED_NO_ICP is audited", async () => {
    companyId = await addCompanyWithDomain(admin, "northwind.example", "Northwind Logistics Ltd");
    const res = await startResearch(admin, companyId);
    expectApiError(res, 409, "CONFLICT");
    expect(res.text).toContain("Set up an ICP first");
    expect((await h.auditEvents(orgId, "RESEARCH_REFUSED_NO_ICP")).length).toBeGreaterThanOrEqual(1);
  });

  it("AC02 research (M3): no run was created and the company is unchanged", async () => {
    expect(await dbRuns(h, orgId, companyId)).toEqual([]);
    expect(await dbCompanyStatus(h, orgId, companyId)).toBe("IMPORTED");
  });

  it("AC02 research (M3): after an ICP is saved the same company can be researched", async () => {
    await saveIcp(admin);
    const run = await pollUntilEnded(admin, await startAndGetRunId(admin, companyId));
    expect(run.status).toBe("RESEARCHED");
  }, 120_000);
});
