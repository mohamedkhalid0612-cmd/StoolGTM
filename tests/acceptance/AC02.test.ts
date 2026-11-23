/**
 * AC02: ICP (US01). PRD v2.2 §13.10.   Plan: T-M1-A02.
 * Given no ICP: start research -> refused "Set up an ICP first". Log event: RESEARCH_REFUSED_NO_ICP.
 *
 * Test name -> requirement / test ID
 *   "AC02 data: a new organization has no ICP version"             FR-ICP-4   T-M1-A02
 *   "AC02 route: GET /api/icp reports current=null (research off)" FR-ICP-4   T-M1-A02
 *   "AC02 route: an organization without ICP stays without ICP after a failed save"  FR-ICP-1/4  T-M1-A02
 *   "AC02 BLOCKED (M3): starting research is refused ..."           FR-ICP-4   T-M1-A02  (route does not exist in M1)
 *
 * The research-start route is an M3 deliverable. The ICP-absent check that exists in M1 is exercised at the
 * data/API level; the full refusal case is written as a skipped test the M3 suite activates by setting
 * RESEARCH_START_PATH (e.g. "/api/research/runs") and removing the `.skip` marker via that env var.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IcpState } from "../../lib/contracts/icp";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { expectApiError, expectOk } from "../support/assertions";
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

  const startPath = process.env.RESEARCH_START_PATH?.trim();
  // BLOCKED until M3 creates the research-start route. Set RESEARCH_START_PATH to activate.
  it.skipIf(!startPath)("AC02 BLOCKED (M3): starting research is refused 'Set up an ICP first' and RESEARCH_REFUSED_NO_ICP is logged", async () => {
    const res = await admin.app("POST", startPath!, { company_ids: [] });
    expect([400, 409, 422]).toContain(res.status);
    expect(res.text).toContain("Set up an ICP first");
    const events = await h.auditEvents(orgId, "RESEARCH_REFUSED_NO_ICP");
    expect(events.length).toBeGreaterThanOrEqual(1);
  });
});
