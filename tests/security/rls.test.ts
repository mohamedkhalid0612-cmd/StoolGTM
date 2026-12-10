/**
 * LIVE cross-organization isolation test (WS-SEC M1; NFR-SEC-1/2/3, FR-LOG-1, FR-LOG-4, AC30).
 *
 * NEEDS COORDINATOR RUN: runs only when these variables are set (never copy them into the repo):
 *   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY
 * Without them the whole suite is skipped with a clear message. The sec M1 migrations must be applied first.
 *
 * Data: creates two organizations named test_<runid>_A and test_<runid>_B with their users, proves no cross-org
 * read or write works on every M1 table, then deletes everything it created (afterAll), even on failure.
 * Audit rows are append-only by design: they cannot be deleted, so the test writes few of them; when their
 * organization and user are deleted their org_id and actor become NULL and they carry details.test_run for tracing.
 */
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SECRET = process.env.SUPABASE_SECRET_KEY;
const live = Boolean(URL && ANON && SECRET);

if (!live) {
  console.warn(
    "[rls.test] SKIPPED: set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY " +
      "to run the live cross-organization tests (coordinator runs them after the sec M1 migrations are applied).",
  );
}

const runId = randomUUID().replace(/-/g, "").slice(0, 8);
const PASSWORD = `Pw!${randomUUID()}`; // random per run, never reused or logged
const opts = { auth: { persistSession: false, autoRefreshToken: false } } as const;

type Actor = { id: string; email: string; client: SupabaseClient };
const orgs = { A: "", B: "" };
const users: Record<"adminA" | "researcherA" | "adminB" | "researcherB", Actor> = {} as never;
const createdUserIds: string[] = [];
let service: SupabaseClient;
let anon: SupabaseClient;

async function makeUser(key: keyof typeof users, org: string, roles: string[]) {
  const email = `test_${runId}_${key.toLowerCase()}@example.com`;
  const { data, error } = await service.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser ${key}: ${error?.message}`);
  createdUserIds.push(data.user.id);
  const m = await service.from("memberships").insert({ org_id: org, user_id: data.user.id, roles, status: "active" });
  if (m.error) throw new Error(`membership ${key}: ${m.error.message}`);
  const client = createClient(URL!, ANON!, opts);
  const s = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (s.error) throw new Error(`sign-in ${key}: ${s.error.message}`);
  users[key] = { id: data.user.id, email, client };
}

describe.skipIf(!live)("RLS: cross-organization isolation (live)", () => {
  beforeAll(async () => {
    service = createClient(URL!, SECRET!, opts);
    anon = createClient(URL!, ANON!, opts);
    for (const k of ["A", "B"] as const) {
      const r = await service.from("organizations").insert({ name: `test_${runId}_${k}` }).select("id").single();
      if (r.error) throw new Error(`org ${k}: ${r.error.message}`);
      orgs[k] = r.data.id;
    }
    await makeUser("adminA", orgs.A, ["admin"]);
    await makeUser("researcherA", orgs.A, ["researcher"]);
    await makeUser("adminB", orgs.B, ["admin"]);
    await makeUser("researcherB", orgs.B, ["researcher"]);

    const icp = (org: string, by: string) => ({ org_id: org, version: 1, criteria: { test_run: runId, industries: ["Logistics"], countries: ["GB"] }, created_by: by }); // M4c guard: a complete ICP needs an industry and a country
    expect((await service.from("icp_versions").insert(icp(orgs.A, users.adminA.id))).error).toBeNull();
    expect((await service.from("icp_versions").insert(icp(orgs.B, users.adminB.id))).error).toBeNull();
    for (const [k, org, by] of [["A", orgs.A, users.adminA.id], ["B", orgs.B, users.adminB.id]] as const) {
      const a = await service.from("audit_events").insert({ org_id: org, actor: by, action: "TEST_SEED", details: { test_run: runId } });
      expect(a.error, `audit seed ${k}`).toBeNull();
    }
    for (const [org] of [[orgs.A], [orgs.B]]) {
      expect((await service.from("usage_counters").insert({ org_id: org, period: "2026-11-01", metric: "drafts", used: 1 })).error).toBeNull();
    }
  }, 120_000);

  afterAll(async () => {
    if (!service) return;
    // Only ever delete what this run created, identified by its own ids.
    for (const id of [orgs.A, orgs.B].filter(Boolean)) await service.from("organizations").delete().eq("id", id).like("name", `test_${runId}_%`);
    for (const id of createdUserIds) await service.auth.admin.deleteUser(id);
  }, 120_000);

  // ---------- user B against organization A ----------
  const M1_ORG_TABLES = [
    ["memberships", "org_id"], ["icp_versions", "org_id"], ["usage_counters", "org_id"], ["audit_events", "org_id"],
  ] as const;

  for (const [table, col] of M1_ORG_TABLES) {
    it(`${table}: user B (admin of B) cannot select organization A rows`, async () => {
      const r = await users.adminB.client.from(table).select("*").eq(col, orgs.A);
      expect(r.error).toBeNull();
      expect(r.data).toEqual([]);
      const all = await users.adminB.client.from(table).select("*");
      expect((all.data ?? []).every((row: Record<string, unknown>) => row[col] === orgs.B)).toBe(true);
    });
    it(`${table}: user B cannot update organization A rows`, async () => {
      const before = await service.from(table).select("*", { count: "exact", head: true }).eq(col, orgs.A);
      await users.adminB.client.from(table).update({ [col]: orgs.B } as never).eq(col, orgs.A);
      const after = await service.from(table).select("*", { count: "exact", head: true }).eq(col, orgs.A);
      expect(after.count).toBe(before.count); // nothing moved, nothing changed
    });
    it(`${table}: user B cannot delete organization A rows`, async () => {
      const before = await service.from(table).select("*", { count: "exact", head: true }).eq(col, orgs.A);
      await users.adminB.client.from(table).delete().eq(col, orgs.A);
      const after = await service.from(table).select("*", { count: "exact", head: true }).eq(col, orgs.A);
      expect(after.count).toBe(before.count);
      expect(before.count).toBeGreaterThan(0);
    });
  }

  it("organizations: user B sees only B and cannot rename, delete or insert", async () => {
    const r = await users.adminB.client.from("organizations").select("id");
    expect((r.data ?? []).map((o) => o.id)).toEqual([orgs.B]);
    await users.adminB.client.from("organizations").update({ name: "pwned" }).eq("id", orgs.A);
    await users.adminB.client.from("organizations").delete().eq("id", orgs.A);
    const ins = await users.adminB.client.from("organizations").insert({ name: `test_${runId}_X` });
    expect(ins.error).not.toBeNull();
    const a = await service.from("organizations").select("name").eq("id", orgs.A).single();
    expect(a.data?.name).toBe(`test_${runId}_A`);
  });

  it("user B cannot insert rows into organization A (memberships, icp_versions, audit_events)", async () => {
    const b = users.adminB;
    const m = await b.client.from("memberships").insert({ org_id: orgs.A, user_id: b.id, roles: ["admin"], status: "active" });
    expect(m.error).not.toBeNull();
    const i = await b.client.from("icp_versions").insert({ org_id: orgs.A, version: 2, criteria: {}, created_by: b.id });
    expect(i.error).not.toBeNull();
    const a = await b.client.from("audit_events").insert({ org_id: orgs.A, actor: b.id, action: "TEST_FORGED" });
    expect(a.error).not.toBeNull();
    const u = await b.client.from("usage_counters").insert({ org_id: orgs.A, period: "2026-12-01", metric: "drafts", used: 0 });
    expect(u.error).not.toBeNull();
  });

  // ---------- anon ----------
  it("anon gets nothing from any M1 table and cannot write", async () => {
    for (const t of ["organizations", "memberships", "icp_versions", "audit_events", "usage_counters"]) {
      const r = await anon.from(t).select("*");
      expect(r.data ?? [], t).toEqual([]); // either an empty list or a permission error, never rows
      const w = await anon.from(t).insert({ org_id: orgs.A } as never);
      expect(w.error, `${t} insert`).not.toBeNull();
    }
  });

  it("anon cannot reach tables of later milestones either", async () => {
    for (const t of ["companies", "drafts", "findings", "import_jobs", "research_runs"]) {
      const r = await anon.from(t).select("*");
      expect(r.data ?? [], t).toEqual([]);
    }
  });

  // `drafts` is not in this list since M5: members read their own organization's drafts (tests/security/rls-m5.test.ts proves that and the guard).
  it("signed-in users get nothing from tables whose policies arrive later (deny-by-default)", async () => {
    for (const t of ["companies", "import_jobs", "research_runs", "holds"]) {
      const r = await users.adminA.client.from(t).select("*");
      expect(r.data ?? [], t).toEqual([]);
    }
  });

  // ---------- admin of A cannot see B; roles ----------
  it("an admin of A sees A's data and none of B's", async () => {
    const icp = await users.adminA.client.from("icp_versions").select("org_id");
    expect(icp.data?.length).toBeGreaterThan(0);
    expect(icp.data?.every((r) => r.org_id === orgs.A)).toBe(true);
    const mem = await users.adminA.client.from("memberships").select("org_id,user_id");
    expect(mem.data?.every((r) => r.org_id === orgs.A)).toBe(true);
    expect(mem.data?.some((r) => r.user_id === users.adminB.id)).toBe(false);
    const aud = await users.adminA.client.from("audit_events").select("org_id");
    expect(aud.data?.every((r) => r.org_id === orgs.A)).toBe(true);
  });

  it("a researcher reads the ICP but cannot write it, manage members, or read the audit log (NFR-SEC-3, FR-LOG-4)", async () => {
    const r = users.researcherA;
    expect((await r.client.from("icp_versions").select("id")).data?.length).toBeGreaterThan(0);
    expect((await r.client.from("icp_versions").insert({ org_id: orgs.A, version: 9, criteria: {}, created_by: r.id })).error).not.toBeNull();
    await r.client.from("memberships").update({ roles: ["admin"] }).eq("user_id", r.id); // must have no effect
    const mine = await service.from("memberships").select("roles").eq("user_id", r.id).single();
    expect(mine.data?.roles).toEqual(["researcher"]); // no self-promotion
    expect((await r.client.from("audit_events").select("id")).data ?? []).toEqual([]);
  });

  it("an admin of A can add an audit event for A, and rename A, but not touch caps or the F1 switch, and cannot insert an ICP version at all (server-only since M4c)", async () => {
    const a = users.adminA;
    const icp = await a.client.from("icp_versions").insert({ org_id: orgs.A, version: 2, criteria: { test_run: runId, industries: ["Logistics"], countries: ["GB"] }, created_by: a.id });
    expect(icp.error, "ICP versions are written by the server only (M4c audit D3)").not.toBeNull();
    const aud = await a.client.from("audit_events").insert({ org_id: orgs.A, actor: a.id, action: "TEST_ICP_SAVED", details: { test_run: runId } });
    expect(aud.error).toBeNull();
    expect((await a.client.from("organizations").update({ name: `test_${runId}_A` }).eq("id", orgs.A)).error).toBeNull();
    expect((await a.client.from("organizations").update({ send_after_approval: true }).eq("id", orgs.A)).error).not.toBeNull();
    expect((await a.client.from("organizations").update({ caps: {} }).eq("id", orgs.A)).error).not.toBeNull();
    const o = await service.from("organizations").select("send_after_approval").eq("id", orgs.A).single();
    expect(o.data?.send_after_approval).toBe(false);
  });

  it("ICP versions are immutable and audit_events are append-only for every role (FR-LOG-1)", async () => {
    const a = users.adminA;
    await a.client.from("icp_versions").update({ criteria: { hacked: true } }).eq("org_id", orgs.A);
    const icp = await service.from("icp_versions").select("criteria").eq("org_id", orgs.A);
    expect(JSON.stringify(icp.data)).not.toContain("hacked");

    await a.client.from("audit_events").update({ action: "EDITED" }).eq("org_id", orgs.A);
    await a.client.from("audit_events").delete().eq("org_id", orgs.A);
    const upd = await service.from("audit_events").update({ action: "EDITED" }).eq("org_id", orgs.A);
    expect(upd.error).not.toBeNull(); // service_role: no privilege, and the trigger blocks it too
    const del = await service.from("audit_events").delete().eq("org_id", orgs.A);
    expect(del.error).not.toBeNull();
    const rows = await service.from("audit_events").select("action").eq("org_id", orgs.A);
    expect(rows.data?.length).toBeGreaterThan(0);
    expect(rows.data?.some((r) => r.action === "EDITED")).toBe(false);
  });

  it("an audit event cannot be forged as another user", async () => {
    const r = await users.adminA.client.from("audit_events").insert({ org_id: orgs.A, actor: users.adminB.id, action: "TEST_FORGED_ACTOR" });
    expect(r.error).not.toBeNull();
  });

  it("a removed member loses access immediately", async () => {
    await service.from("memberships").update({ status: "removed" }).eq("user_id", users.researcherB.id);
    const r = await users.researcherB.client.from("icp_versions").select("id");
    expect(r.data ?? []).toEqual([]);
    const o = await users.researcherB.client.from("organizations").select("id");
    expect(o.data ?? []).toEqual([]);
  });

  it("helper functions are not callable through the Data API by anon", async () => {
    const r = await anon.rpc("current_org_id" as never);
    expect(r.error).not.toBeNull();
  });
});
