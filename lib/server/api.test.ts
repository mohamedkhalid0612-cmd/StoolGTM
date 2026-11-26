import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError as ApiErrorBody, IcpState, IcpVersion, MeResponse, MemberList } from "@/lib/contracts";
import { GET as getIcp, POST as postIcp } from "@/app/api/icp/route";
import { GET as getMe } from "@/app/api/me/route";
import { GET as getMembers } from "@/app/api/members/route";
import { POST as invite } from "@/app/api/members/invite/route";
import { DELETE as delMember, PATCH as patchMember } from "@/app/api/members/[userId]/route";
import { POST as postOrg } from "@/app/api/org/route";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN_A = "11111111-0000-4000-8000-000000000001";
const RES_A = "11111111-0000-4000-8000-000000000002";
const REV_A = "11111111-0000-4000-8000-000000000003";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const NEWBIE = "33333333-0000-4000-8000-000000000001";

const icp = { industries: ["Software"], countries: ["de"], employees_min: 10, employees_max: 200 };

let store: FakeStore;
function as(id: string | null) {
  setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
}
const post = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });
const patch = (body: unknown) => new Request("http://x", { method: "PATCH", body: JSON.stringify(body) });
const del = () => new Request("http://x", { method: "DELETE" });
const ctx = (userId: string) => ({ params: Promise.resolve({ userId }) });

beforeEach(() => {
  store = new FakeStore();
  store.addOrg(ORG_A, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG_A, ADMIN_A, ["admin"]);
  store.addMember(ORG_A, RES_A, ["researcher"]);
  store.addMember(ORG_A, REV_A, ["reviewer"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
});
afterEach(() => setDeps(null));

describe("guard matrix: 401 / 403 / 404", () => {
  it("401 on every route without a session", async () => {
    as(null);
    const calls = [
      () => getMe(),
      () => getMembers(),
      () => invite(post({ email: "a@b.co", roles: ["researcher"] })),
      () => patchMember(patch({ roles: ["reviewer"] }), ctx(RES_A)),
      () => delMember(del(), ctx(RES_A)),
      () => getIcp(),
      () => postIcp(post(icp)),
      () => postOrg(post({ name: "X" })),
    ];
    for (const c of calls) {
      const res = await c();
      expect(res.status).toBe(401);
      expect(ApiErrorBody.parse(await res.json()).error.code).toBe("UNAUTHENTICATED");
    }
  });

  it("403 for a non-admin on admin routes, audited as ROLE_DENIED, state unchanged (AC27 shape)", async () => {
    as(RES_A);
    const calls = [
      () => getMembers(),
      () => invite(post({ email: "a@b.co", roles: ["researcher"] })),
      () => patchMember(patch({ roles: ["admin"] }), ctx(RES_A)),
      () => delMember(del(), ctx(REV_A)),
      () => postIcp(post(icp)),
    ];
    for (const c of calls) expect((await c()).status).toBe(403);
    expect(store.audits.filter((a) => a.action === "ROLE_DENIED")).toHaveLength(5);
    expect(store.audits.every((a) => a.orgId === ORG_A && a.actor === RES_A)).toBe(true);
    expect(store.members.find((m) => m.user_id === RES_A)?.roles).toEqual(["researcher"]);
    expect(store.members.find((m) => m.user_id === REV_A)?.status).toBe("active");
    expect(store.icps).toHaveLength(0);
  });

  it("all roles can read /api/me and /api/icp", async () => {
    for (const u of [ADMIN_A, RES_A, REV_A]) {
      as(u);
      expect((await getMe()).status).toBe(200);
      expect((await getIcp()).status).toBe(200);
    }
  });

  it("404 (never 403) for another organization member, audited CROSS_ORG_ACCESS_DENIED, no data in body", async () => {
    as(ADMIN_A);
    const r1 = await patchMember(patch({ roles: ["reviewer"] }), ctx(ADMIN_B));
    const r2 = await delMember(del(), ctx(ADMIN_B));
    for (const r of [r1, r2]) {
      expect(r.status).toBe(404);
      const b = await r.json();
      expect(ApiErrorBody.parse(b).error.code).toBe("NOT_FOUND");
      expect(JSON.stringify(b)).not.toContain(ADMIN_B);
    }
    expect(store.audits.filter((a) => a.action === "CROSS_ORG_ACCESS_DENIED")).toHaveLength(2);
    expect(store.members.find((m) => m.user_id === ADMIN_B)?.status).toBe("active");
  });

  it("404 for unknown or malformed user ids, without a cross-org audit", async () => {
    as(ADMIN_A);
    expect((await patchMember(patch({ roles: ["reviewer"] }), ctx("not-a-uuid"))).status).toBe(404);
    expect((await delMember(del(), ctx("99999999-0000-4000-8000-000000000009"))).status).toBe(404);
    expect(store.audits).toHaveLength(0);
  });

  it("organization id in a body is ignored: ICP always lands in the session org", async () => {
    as(ADMIN_A);
    const res = await postIcp(post({ ...icp, org_id: ORG_B }));
    expect(res.status).toBe(201);
    expect(store.icps[0].org_id).toBe(ORG_A);
  });

  it("signed in without an organization: 404 ORG_NOT_FOUND", async () => {
    as(NEWBIE);
    const res = await getMe();
    expect(res.status).toBe(404);
    expect(ApiErrorBody.parse(await res.json()).error.code).toBe("ORG_NOT_FOUND");
  });
});

describe("organization creation", () => {
  it("creates the org, makes the caller admin and audits ORG_CREATED", async () => {
    as(NEWBIE);
    const res = await postOrg(post({ name: "  New Org  " }));
    expect(res.status).toBe(201);
    const me = MeResponse.parse(await res.json());
    expect(me.roles).toEqual(["admin"]);
    expect(me.org.name).toBe("New Org");
    expect(store.audits.map((a) => a.action)).toEqual(["ORG_CREATED"]);
    expect((await getMe()).status).toBe(200);
  });
  it("409 when the user already has an organization (one org per user)", async () => {
    as(ADMIN_A);
    const res = await postOrg(post({ name: "Another" }));
    expect(res.status).toBe(409);
    expect(store.orgs.size).toBe(2);
  });
  it("400 with a field message for a blank name", async () => {
    as(NEWBIE);
    const res = await postOrg(post({ name: "   " }));
    expect(res.status).toBe(400);
    const b = ApiErrorBody.parse(await res.json());
    expect(b.error.code).toBe("VALIDATION_FAILED");
    expect(b.error.fields?.name).toBeTruthy();
  });
});

describe("members", () => {
  it("lists active and invited members with emails", async () => {
    as(ADMIN_A);
    const list = MemberList.parse(await (await getMembers()).json());
    expect(list.members).toHaveLength(3);
    expect(list.members.every((m) => m.email.length > 0)).toBe(true);
  });

  it("invites a member (status invited, audited); 409 if they already belong to an organization", async () => {
    as(ADMIN_A);
    const dup = await invite(post({ email: "New@Example.test", roles: ["reviewer", "reviewer"] }));
    expect(dup.status).toBe(400); // duplicate roles rejected by the contract
    const ok = await invite(post({ email: "New@Example.test", roles: ["reviewer", "researcher"] }));
    expect(ok.status).toBe(201);
    expect(await ok.json()).toMatchObject({ email: "new@example.test", roles: ["researcher", "reviewer"], status: "invited" });
    expect(store.audits.at(-1)?.action).toBe("MEMBER_INVITED");
    const taken = await invite(post({ email: `${ADMIN_B}@example.test`, roles: ["researcher"] }));
    expect(taken.status).toBe(409);
  });

  it("an invited user becomes active on first request", async () => {
    store.addMember(ORG_A, NEWBIE, ["researcher"], "invited");
    as(NEWBIE);
    expect((await getMe()).status).toBe(200);
    expect(store.members.find((m) => m.user_id === NEWBIE)?.status).toBe("active");
  });

  it("changes roles and audits ROLES_CHANGED with before and after", async () => {
    as(ADMIN_A);
    const res = await patchMember(patch({ roles: ["reviewer", "researcher"] }), ctx(RES_A));
    expect(res.status).toBe(200);
    expect((await res.json()).roles).toEqual(["researcher", "reviewer"]);
    expect(store.audits.at(-1)).toMatchObject({ action: "ROLES_CHANGED", targetId: RES_A, details: { from: ["researcher"], to: ["researcher", "reviewer"] } });
  });

  it("rejects empty role lists with a field message", async () => {
    as(ADMIN_A);
    const res = await patchMember(patch({ roles: [] }), ctx(RES_A));
    expect(res.status).toBe(400);
    expect(ApiErrorBody.parse(await res.json()).error.fields?.roles).toBeTruthy();
  });

  it("refuses to demote or remove the last admin (409); allows it when another admin exists", async () => {
    as(ADMIN_A);
    expect((await patchMember(patch({ roles: ["researcher"] }), ctx(ADMIN_A))).status).toBe(409);
    expect((await delMember(del(), ctx(ADMIN_A))).status).toBe(409);
    store.addMember(ORG_A, "44444444-0000-4000-8000-000000000001", ["admin"]);
    expect((await patchMember(patch({ roles: ["researcher"] }), ctx(ADMIN_A))).status).toBe(200);
  });

  it("removal is immediate: the removed member loses access and it is audited", async () => {
    as(ADMIN_A);
    expect((await delMember(del(), ctx(RES_A))).status).toBe(204);
    expect(store.audits.at(-1)?.action).toBe("MEMBER_REMOVED");
    as(RES_A);
    const after = await getIcp();
    expect(after.status).toBe(404);
    expect(ApiErrorBody.parse(await after.json()).error.code).toBe("ORG_NOT_FOUND");
    as(ADMIN_A);
    expect(MemberList.parse(await (await getMembers()).json()).members.map((m) => m.user_id)).not.toContain(RES_A);
    expect((await delMember(del(), ctx(RES_A))).status).toBe(404);
  });
});

describe("ICP versions (AC01, AC02 data side)", () => {
  it("empty until the first save (research stays disabled)", async () => {
    as(RES_A);
    expect(IcpState.parse(await (await getIcp()).json())).toEqual({ current: null, draft: null, versions: [] });
  });

  it("every save inserts a new version; old versions are untouched; ICP_SAVED twice", async () => {
    as(ADMIN_A);
    const v1 = IcpVersion.parse(await (await postIcp(post(icp))).json());
    const v2 = IcpVersion.parse(await (await postIcp(post({ ...icp, employees_max: 500, signals: ["hiring"] }))).json());
    expect([v1.version, v2.version]).toEqual([1, 2]);
    expect(v1.criteria.countries).toEqual(["DE"]);
    expect(v1.criteria.freshness_months).toBe(12);
    expect(store.icps).toHaveLength(2);
    expect(store.icps[0].criteria.employees_max).toBe(200); // v1 never edited
    const state = IcpState.parse(await (await getIcp()).json());
    expect(state.current?.version).toBe(2);
    expect(state.versions.map((v) => v.version)).toEqual([2, 1]);
    expect(store.audits.filter((a) => a.action === "ICP_SAVED")).toHaveLength(2);
  });

  it("versions are numbered per organization", async () => {
    as(ADMIN_B);
    expect(IcpVersion.parse(await (await postIcp(post(icp))).json()).version).toBe(1);
    as(ADMIN_A);
    expect(IcpVersion.parse(await (await postIcp(post(icp))).json()).version).toBe(1);
    expect(IcpState.parse(await (await getIcp()).json()).versions).toHaveLength(1);
  });

  it("retries when a concurrent save takes the version number; gives up with 409", async () => {
    as(ADMIN_A);
    store.stealNextVersions = 1;
    expect(IcpVersion.parse(await (await postIcp(post(icp))).json()).version).toBe(2);
    store.stealNextVersions = 10;
    expect((await postIcp(post(icp))).status).toBe(409);
  });

  it("validation errors carry field messages and nothing is saved", async () => {
    as(ADMIN_A);
    const res = await postIcp(post({ industries: [], countries: ["DEU"], employees_min: 500, employees_max: 10 }));
    expect(res.status).toBe(400);
    const b = ApiErrorBody.parse(await res.json());
    expect(b.error.code).toBe("VALIDATION_FAILED");
    expect(Object.keys(b.error.fields ?? {}).sort()).toEqual(["countries.0", "employees_min", "industries"]);
    expect(store.icps).toHaveLength(0);
  });

  it("invalid JSON is a 400", async () => {
    as(ADMIN_A);
    const res = await postIcp(new Request("http://x", { method: "POST", body: "{nope" }));
    expect(res.status).toBe(400);
    expect(ApiErrorBody.parse(await res.json()).error.code).toBe("VALIDATION_FAILED");
  });
});

describe("error safety", () => {
  it("unexpected failures return INTERNAL without details", async () => {
    as(ADMIN_A);
    store.listIcpVersions = async () => {
      throw new Error("secret detail postgres://user:pw@host");
    };
    const res = await getIcp();
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("postgres");
    expect(ApiErrorBody.parse(JSON.parse(text)).error.code).toBe("INTERNAL");
  });
});
