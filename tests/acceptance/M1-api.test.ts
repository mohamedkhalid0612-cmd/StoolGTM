/**
 * M1 API-level extra tests (milestone-01 test.md). Route-level, live: needs credentials AND APP_BASE_URL.
 * (T-M1-03 cross-org 404 on every route lives in AC30.test.ts; T-M1-06/07/08 are browser tests, see tests/e2e/README.md.)
 *
 * Test name -> requirement / test ID
 *   "T-M1-01 sign-up creates org, caller is Admin, audit ORG_CREATED"    FR-ORG-1    T-M1-01
 *   "T-M1-02 role change is audited"                                      FR-ORG-2    T-M1-02
 *   "T-M1-02 removed member loses access immediately; MEMBER_REMOVED"    FR-ORG-2    T-M1-02
 *   "T-M1-04 invalid or missing session -> 401, nothing saved"            NFR-SEC-6   T-M1-04
 *   "T-M1-05 missing ICP fields -> field-level messages, nothing saved"   FR-ICP-1    T-M1-05
 *   "T-M1-05 contract: ... " (offline, always runs)                       FR-ICP-1    T-M1-05
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IcpInput } from "../../lib/contracts/icp";
import { ApiError, MeResponse, Member } from "../../lib/contracts/org";
import { ICP_X8 } from "../fixtures";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { expectApiError, expectOk } from "../support/assertions";
import { createHarness, type Harness } from "../support/supabase";

const reason = skipReason(true);
announceSkip("M1-api", reason);

describe("T-M1-05 contract (offline): ICP validation gives field-level messages", () => {
  it("T-M1-05 contract: empty form -> messages for industries and countries", () => {
    const r = IcpInput.safeParse({ industries: [], countries: [], employees_min: 1, employees_max: 10 });
    expect(r.success).toBe(false);
    const paths = r.success ? [] : r.error.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["industries", "countries"]));
  });
  it("T-M1-05 contract: min greater than max -> message on employees_min", () => {
    const r = IcpInput.safeParse({ ...ICP_X8, employees_min: 600 });
    expect(r.success).toBe(false);
    expect(r.success ? [] : r.error.issues.map((i) => i.path.join("."))).toContain("employees_min");
  });
});

describe.skipIf(!!reason)("M1 API (live)", () => {
  let h: Harness;
  beforeAll(() => { h = createHarness(live!, { appBase }); });
  afterAll(async () => { await h?.cleanup(); });

  it("T-M1-01 sign-up creates org, caller is Admin, audit ORG_CREATED", async () => {
    const user = await h.createTestUser(null, []); // signed up, no organization yet
    const api = h.clientFor(user);
    expectApiError(await api.app("GET", "/api/me"), 404, "ORG_NOT_FOUND");
    const name = `test_${h.runId}_signup`;
    const res = await api.app("POST", "/api/org", { name });
    expectOk(res);
    const me = MeResponse.parse(res.json);
    expect(me.org.name).toBe(name);
    expect(me.roles).toEqual(["admin"]);
    expect(me.user.id).toBe(user.id);
    await h.adoptOrg(me.org.id); // the app created it: track it for cleanup (refuses non-test names)
    expect((await h.auditEvents(me.org.id, "ORG_CREATED")).length).toBe(1);
    expect(MeResponse.parse((await api.app("GET", "/api/me")).json).org.id).toBe(me.org.id);
  });

  it("T-M1-02 role change is audited", async () => {
    const org = await h.createTestOrg("t_m1_02a");
    const admin = h.clientFor(await h.createTestUser(org.id, ["admin"]));
    const member = await h.createTestUser(org.id, ["researcher"]);
    const res = await admin.app("PATCH", `/api/members/${member.id}`, { roles: ["researcher", "reviewer"] });
    expectOk(res);
    expect(Member.parse(res.json).roles.sort()).toEqual(["researcher", "reviewer"]);
    const events = await h.auditEvents(org.id, "ROLES_CHANGED");
    expect(events).toHaveLength(1);
    expect(events[0].actor).toBe(admin.user.id);
  });

  it("T-M1-02 removed member loses access immediately; MEMBER_REMOVED audited", async () => {
    const org = await h.createTestOrg("t_m1_02b");
    const admin = h.clientFor(await h.createTestUser(org.id, ["admin"]));
    const member = h.clientFor(await h.createTestUser(org.id, ["researcher"]));
    expectOk(await member.app("GET", "/api/me")); // before removal
    const del = await admin.app("DELETE", `/api/members/${member.user.id}`);
    expect(del.status).toBe(204);
    // The removed member still holds a valid token; the app must stop honouring it at once.
    const after = await member.app("GET", "/api/me");
    expect([401, 404]).toContain(after.status);
    expect(await h.auditEvents(org.id, "MEMBER_REMOVED")).toHaveLength(1);
  });

  it("T-M1-04 invalid or missing session -> 401, nothing saved", async () => {
    const org = await h.createTestOrg("t_m1_04");
    const user = await h.createTestUser(org.id, ["admin"]);
    const garbage = h.clientFor(user, { accessToken: "expired.invalid.token" });
    const none = h.clientFor(user, { accessToken: null });
    for (const client of [garbage, none]) {
      const res = await client.app("POST", "/api/icp", ICP_X8);
      expect(res.status).toBe(401); // the browser UI redirects to login on 401
      const parsed = ApiError.safeParse(res.json);
      if (parsed.success) expect(parsed.data.error.code).toBe("UNAUTHENTICATED");
    }
    expect(await h.readAdmin("icp_versions", `select=id&org_id=eq.${org.id}`)).toEqual([]);
  });

  it("T-M1-05 missing ICP fields -> field-level messages, nothing saved", async () => {
    const org = await h.createTestOrg("t_m1_05");
    const admin = h.clientFor(await h.createTestUser(org.id, ["admin"]));
    const res = await admin.app("POST", "/api/icp", { employees_min: 5 });
    expectApiError(res, 400, "VALIDATION_FAILED");
    const fields = ApiError.parse(res.json).error.fields ?? {};
    expect(Object.keys(fields)).toEqual(expect.arrayContaining(["industries", "countries"]));
    expect(await h.readAdmin("icp_versions", `select=id&org_id=eq.${org.id}`)).toEqual([]);
  });
});
