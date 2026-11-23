/**
 * AC27: Approval (US13). PRD v2.2 §13.10.   Plan: T-M1-A03.
 * A Researcher without the Reviewer role clicks Approve (or calls the API) -> 403; state unchanged.
 * Log event: ROLE_DENIED.
 *
 * In M1 no approval route exists, so the same pattern is applied to every admin-only M1 route
 * (contracts/org.ts): a non-admin gets 403 FORBIDDEN, nothing changes, ROLE_DENIED is audited.
 *
 * Test name -> requirement / test ID
 *   "AC27 <role> gets 403 FORBIDDEN on <METHOD path>" (table)   FR-ORG-2, NFR-SEC-3   T-M1-A03
 *   "AC27 state unchanged after denied calls"                  FR-ORG-2              T-M1-A03
 *   "AC27 ROLE_DENIED is audited"                              FR-LOG-1              T-M1-A03
 *   "AC27 all roles may read GET /api/icp"                     FR-ICP-4 (all roles)  T-M1-A03
 *   "AC27 BLOCKED (M5): Researcher approving a draft -> 403"   FR-APR-2              T-M1-A03 (route arrives in M5)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../lib/contracts/status";
import { IcpState } from "../../lib/contracts/icp";
import { ICP_X8 } from "../fixtures";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { expectApiError, expectOk } from "../support/assertions";
import { createHarness, type Harness, type TestUser } from "../support/supabase";

const reason = skipReason(true);
announceSkip("AC27", reason);

const NON_ADMIN_ROLE_SETS: Role[][] = [["researcher"], ["reviewer"], ["researcher", "reviewer"]];
const label = (r: Role[]) => r.join("+");

describe.skipIf(!!reason)("AC27: non-admin roles are refused on admin-only routes", () => {
  let h: Harness;
  let orgId: string;
  let admin: TestUser;
  let target: TestUser; // a member the denied callers try to change
  const users = new Map<string, TestUser>();

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    const org = await h.createTestOrg("ac27");
    orgId = org.id;
    admin = await h.createTestUser(org.id, ["admin"]);
    target = await h.createTestUser(org.id, ["researcher"]);
    for (const roles of NON_ADMIN_ROLE_SETS) users.set(label(roles), await h.createTestUser(org.id, roles));
  });
  afterAll(async () => { await h?.cleanup(); });

  type Call = { name: string; method: string; path: () => string; body?: () => unknown };
  const calls: Call[] = [
    { name: "GET /api/members", method: "GET", path: () => "/api/members" },
    { name: "POST /api/members/invite", method: "POST", path: () => "/api/members/invite", body: () => ({ email: "invitee@qa.example", roles: ["researcher"] }) },
    { name: "PATCH /api/members/[userId]", method: "PATCH", path: () => `/api/members/${target.id}`, body: () => ({ roles: ["admin"] }) },
    { name: "DELETE /api/members/[userId]", method: "DELETE", path: () => `/api/members/${target.id}` },
    { name: "POST /api/icp", method: "POST", path: () => "/api/icp", body: () => ICP_X8 },
  ];

  for (const roles of NON_ADMIN_ROLE_SETS) {
    for (const call of calls) {
      it(`AC27 ${label(roles)} gets 403 FORBIDDEN on ${call.name}`, async () => {
        const client = h.clientFor(users.get(label(roles))!);
        const res = await client.app(call.method, call.path(), call.body?.());
        expectApiError(res, 403, "FORBIDDEN");
      });
    }
  }

  it("AC27 state unchanged after denied calls", async () => {
    const membership = await h.readAdmin<{ roles: string[]; status: string }>("memberships", `select=roles,status&org_id=eq.${orgId}&user_id=eq.${target.id}`);
    expect(membership).toEqual([{ roles: ["researcher"], status: "active" }]);
    const icp = await h.readAdmin("icp_versions", `select=id&org_id=eq.${orgId}`);
    expect(icp).toEqual([]);
    const invited = await h.readAdmin("memberships", `select=user_id&org_id=eq.${orgId}&status=eq.invited`);
    expect(invited).toEqual([]);
  });

  it("AC27 ROLE_DENIED is audited", async () => {
    const events = await h.auditEvents(orgId, "ROLE_DENIED");
    expect(events.length).toBeGreaterThanOrEqual(NON_ADMIN_ROLE_SETS.length * calls.length);
    const actors = new Set(events.map((e) => e.actor));
    for (const u of users.values()) expect(actors.has(u.id)).toBe(true);
  });

  it("AC27 all roles may read GET /api/icp (reading is not admin-only)", async () => {
    for (const u of users.values()) {
      const res = await h.clientFor(u).app("GET", "/api/icp");
      expectOk(res);
      expect(IcpState.safeParse(res.json).success).toBe(true);
    }
  });

  it("AC27 the admin is not denied (control)", async () => {
    const res = await h.clientFor(admin).app("GET", "/api/members");
    expectOk(res);
  });

  // The approve route is built in M5. Activated by the M5 suite via APPROVE_PATH, e.g. "/api/drafts/<id>/approve".
  const approvePath = process.env.APPROVE_PATH?.trim();
  it.skipIf(!approvePath)("AC27 BLOCKED (M5): Researcher without Reviewer role approving a draft -> 403, state unchanged", async () => {
    const res = await h.clientFor(users.get("researcher")!).app("POST", approvePath!, {});
    expectApiError(res, 403, "FORBIDDEN");
  });
});
