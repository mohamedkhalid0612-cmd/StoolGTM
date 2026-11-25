/**
 * LIVE tests for the M4 evidence tables (WS-SEC M4; NFR-SEC-1/2/3, FR-PRV-2, FR-RES-6, FR-SCR). Proves, through the Data API,
 * that users READ findings and scores of their own organization only, that NO role can write them (the server does: the
 * resolution route is a server route with the service role), that anon gets nothing, and that the database itself refuses
 * bad data (direct SQL as the server): verified_has_provenance, snippet length, label values, resolution values, score
 * status and size, and a score attached to another organization.
 *
 * NEEDS COORDINATOR RUN: skipped unless NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY
 * are set. Run it after the be and sec M4 migrations are applied. Tests that need the WS-BE columns (resolution, scores.run_id,
 * status, reason, usable_facts) or the sec M4 policy skip cleanly when a probe finds them missing. Data: two organizations
 * test_<runid>_A/B, four users, deleted in afterAll.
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
    "[rls-m4.test] SKIPPED: set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY " +
      "to run the live M4 tests (coordinator runs them after the be and sec M4 migrations are applied).",
  );
}

const runId = randomUUID().replace(/-/g, "").slice(0, 8);
const PASSWORD = `Pw!${randomUUID()}`;
const opts = { auth: { persistSession: false, autoRefreshToken: false } } as const;

type Actor = { id: string; client: SupabaseClient };
const orgs = { A: "", B: "" };
const users = {} as Record<"adminA" | "researcherA" | "reviewerA" | "adminB", Actor>;
const createdUserIds: string[] = [];
const ids = { companyA: "", companyA2: "", companyB: "", runA: "", runA2: "", runB: "", findingA: "", findingB: "", scoreA: "", scoreB: "" };
let service: SupabaseClient;
let anon: SupabaseClient;
let policyApplied = false; // sec M4: scores policy exists (a user reads its own score)
let columnsApplied = false; // be M4: findings.resolution and scores.run_id, status, reason, usable_facts exist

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
  users[key] = { id: data.user.id, client };
}

const company = (org: string, domain: string) => ({
  org_id: org, name: `test_${runId} ${domain}`, domain_normalized: domain, country: "GB", source_of_record: "test", collected_on: "2026-11-01",
});
const run = (org: string, companyId: string, extra: Record<string, unknown> = {}) => ({ org_id: org, company_id: companyId, status: "RESEARCHED", ...extra });
const finding = (org: string, companyId: string, extra: Record<string, unknown> = {}) => ({
  org_id: org, company_id: companyId, claim: `test_${runId} claim`, label: "AI_HYPOTHESIS", ...extra,
});
const score = (org: string, companyId: string, extra: Record<string, unknown> = {}) => ({
  org_id: org, company_id: companyId, icp_version: 1, criteria: [{ id: "C1_industry", result: "MET", fact_ids: [], explanation: "ok" }], summary: { met: 1, not_met: 0, unknown: 0 }, ...extra,
});
async function one(table: string, row: Record<string, unknown>) {
  const r = await service.from(table).insert(row).select("*").single();
  if (r.error) throw new Error(`seed ${table}: ${r.error.message}`);
  return r.data as Record<string, unknown>;
}
async function count(table: string, filter: Record<string, string>): Promise<number> {
  let q = service.from(table).select("*", { count: "exact", head: true });
  for (const [k, v] of Object.entries(filter)) q = q.eq(k, v);
  return (await q).count ?? 0;
}

describe.skipIf(!live)("M4 tables: RLS, grants and database rules (live)", () => {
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
    await makeUser("reviewerA", orgs.A, ["reviewer"]);
    await makeUser("adminB", orgs.B, ["admin"]);

    ids.companyA = (await one("companies", company(orgs.A, `a-${runId}.example`))).id as string;
    ids.companyA2 = (await one("companies", company(orgs.A, `a2-${runId}.example`))).id as string;
    ids.companyB = (await one("companies", company(orgs.B, `b-${runId}.example`))).id as string;
    ids.runA = (await one("research_runs", run(orgs.A, ids.companyA))).id as string;
    ids.runA2 = (await one("research_runs", run(orgs.A, ids.companyA2))).id as string;
    ids.runB = (await one("research_runs", run(orgs.B, ids.companyB))).id as string;
    ids.findingA = (await one("findings", finding(orgs.A, ids.companyA, { run_id: ids.runA, label: "CONFLICTING" }))).id as string;
    ids.findingB = (await one("findings", finding(orgs.B, ids.companyB, { run_id: ids.runB }))).id as string;
    ids.scoreA = (await one("scores", score(orgs.A, ids.companyA))).id as string;
    ids.scoreB = (await one("scores", score(orgs.B, ids.companyB))).id as string;

    policyApplied = ((await users.adminA.client.from("scores").select("id").eq("id", ids.scoreA)).data ?? []).length === 1;
    if (!policyApplied) console.warn("[rls-m4.test] sec M4 policy on scores is not applied yet: policy-dependent tests are skipped.");
    const probe = await service.from("findings").select("resolution").limit(1);
    const probe2 = await service.from("scores").select("run_id, status, reason, usable_facts").limit(1);
    columnsApplied = !probe.error && !probe2.error;
    if (!columnsApplied) console.warn("[rls-m4.test] the be M4 columns are not applied yet: column-dependent tests are skipped.");
  }, 180_000);

  afterAll(async () => {
    if (!service) return;
    for (const id of [orgs.A, orgs.B].filter(Boolean)) await service.from("organizations").delete().eq("id", id).like("name", `test_${runId}_%`);
    for (const id of createdUserIds) await service.auth.admin.deleteUser(id);
  }, 180_000);

  const M4 = ["findings", "scores"] as const;

  // ---------- cross-organization isolation (admin of B against organization A) ----------
  for (const table of M4) {
    it(`${table}: admin of B cannot select organization A rows (sees only B)`, async (ctx) => {
      if (!policyApplied) ctx.skip();
      const r = await users.adminB.client.from(table).select("*").eq("org_id", orgs.A);
      expect(r.error).toBeNull();
      expect(r.data).toEqual([]);
      const all = await users.adminB.client.from(table).select("*");
      expect((all.data ?? []).length).toBeGreaterThan(0);
      expect((all.data ?? []).every((row: Record<string, unknown>) => row.org_id === orgs.B)).toBe(true);
    });
    it(`${table}: admin of B cannot update, delete or insert into organization A`, async () => {
      const before = await count(table, { org_id: orgs.A });
      await users.adminB.client.from(table).update({ org_id: orgs.B } as never).eq("org_id", orgs.A);
      await users.adminB.client.from(table).delete().eq("org_id", orgs.A);
      expect((await users.adminB.client.from(table).insert({ org_id: orgs.A } as never)).error).not.toBeNull();
      expect(await count(table, { org_id: orgs.A })).toBe(before);
      expect(before).toBeGreaterThan(0);
    });
  }

  it("admin of B cannot read organization A's finding or score by id (empty, not an error that leaks)", async () => {
    const b = users.adminB.client;
    expect((await b.from("findings").select("id").eq("id", ids.findingA)).data).toEqual([]);
    expect((await b.from("scores").select("id").eq("id", ids.scoreA)).data).toEqual([]);
    expect((await b.from("scores").select("id").eq("company_id", ids.companyA)).data).toEqual([]);
    expect((await b.from("findings").select("id").eq("company_id", ids.companyA)).data).toEqual([]);
  });

  // ---------- anon ----------
  it("anon gets nothing from findings or scores and cannot write", async () => {
    for (const t of M4) {
      expect((await anon.from(t).select("*")).data ?? [], t).toEqual([]);
      expect((await anon.from(t).insert({ org_id: orgs.A } as never)).error, `${t} insert`).not.toBeNull();
      await anon.from(t).update({ org_id: orgs.B } as never).eq("org_id", orgs.A);
      await anon.from(t).delete().eq("org_id", orgs.A);
    }
    expect(await count("findings", { org_id: orgs.A })).toBe(1);
    expect(await count("scores", { org_id: orgs.A })).toBe(1);
  });

  // ---------- every role reads, nobody with a session writes ----------
  it("every role reads its own organization's findings and scores", async (ctx) => {
    if (!policyApplied) ctx.skip();
    for (const u of [users.adminA, users.researcherA, users.reviewerA]) {
      for (const t of M4) expect(((await u.client.from(t).select("org_id")).data ?? []).length, t).toBeGreaterThan(0);
    }
  });

  it("no role with a session can write findings or scores in its OWN organization, including the reviewer's resolution (the server does it)", async () => {
    for (const [key, u] of Object.entries(users).filter(([k]) => k.endsWith("A"))) {
      const c = u.client;
      for (const r of await Promise.all([c.from("findings").insert(finding(orgs.A, ids.companyA)), c.from("scores").insert(score(orgs.A, ids.companyA2))])) {
        expect(r.error, `${key} insert`).not.toBeNull();
      }
      await c.from("findings").update({ claim: "tampered", label: "VERIFIED_SOURCE" }).eq("id", ids.findingA);
      await c.from("findings").update({ resolution: "CHOSEN" } as never).eq("id", ids.findingA); // what a reviewer's resolution would do, from a session
      await c.from("scores").update({ summary: { met: 9, not_met: 0, unknown: 0 } }).eq("id", ids.scoreA);
      await c.from("findings").delete().eq("id", ids.findingA);
      await c.from("scores").delete().eq("id", ids.scoreA);
    }
    const f = (await service.from("findings").select("*").eq("id", ids.findingA).single()).data as Record<string, unknown>;
    expect(f.claim).toBe(`test_${runId} claim`);
    expect(f.label).toBe("CONFLICTING");
    if (columnsApplied) expect(f.resolution).toBeNull();
    expect((await service.from("scores").select("summary").eq("id", ids.scoreA).single()).data?.summary).toEqual({ met: 1, not_met: 0, unknown: 0 });
  });

  // ---------- direct database rules (server inserts; the database must reject bad data itself) ----------
  it("FR-PRV-2 verified_has_provenance: a VERIFIED_SOURCE finding needs source_url, retrieved_at and snippet (each one); an AI hypothesis does not", async () => {
    const full = { label: "VERIFIED_SOURCE", source_url: "https://example.com/about", retrieved_at: new Date().toISOString(), snippet: "We opened a new site." };
    for (const missing of ["source_url", "retrieved_at", "snippet"] as const) {
      expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { ...full, [missing]: null }))).error?.code, `without ${missing}`).toBe("23514");
    }
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { label: "VERIFIED_SOURCE" }))).error?.code).toBe("23514");
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, full))).error).toBeNull();
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { label: "AI_HYPOTHESIS" }))).error).toBeNull();
    const ok = await service.from("findings").insert(finding(orgs.A, ids.companyA, full)).select("id").single();
    expect((await service.from("findings").update({ snippet: null }).eq("id", ok.data!.id)).error?.code).toBe("23514");
    expect((await service.from("findings").update({ source_url: null }).eq("id", ok.data!.id)).error?.code).toBe("23514");
  });

  it("FR-RES-6 snippet length: 300 characters are accepted, 301 are refused, on insert and on update", async () => {
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { snippet: "x".repeat(300) }))).error).toBeNull();
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { snippet: "x".repeat(301) }))).error?.code).toBe("23514");
    expect((await service.from("findings").update({ snippet: "y".repeat(5000) }).eq("id", ids.findingA)).error?.code).toBe("23514");
  });

  it("label values: exactly the six labels are accepted; anything else (including REJECTED and TRUSTED) is refused; the signal type is one of five", async () => {
    for (const label of ["USER_SUPPLIED", "REGISTRY", "AI_HYPOTHESIS", "CONFLICTING", "STALE"]) {
      expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { label }))).error, label).toBeNull();
    }
    for (const label of ["TRUSTED", "REJECTED", "verified_source", ""]) {
      expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { label }))).error?.code, label).toBe("23514");
    }
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { signal_type: "rumour" }))).error?.code).toBe("23514");
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { signal_type: "hiring" }))).error).toBeNull();
  });

  it("findings.resolution is NULL, CHOSEN or REJECTED and nothing else", async (ctx) => {
    if (!columnsApplied) ctx.skip();
    for (const ok of ["CHOSEN", "REJECTED", null]) expect((await service.from("findings").update({ resolution: ok }).eq("id", ids.findingA)).error, String(ok)).toBeNull();
    for (const bad of ["chosen", "ACCEPTED", "", "VERIFIED_SOURCE"]) expect((await service.from("findings").update({ resolution: bad }).eq("id", ids.findingA)).error?.code, bad).toBe("23514");
  });

  it("scores: status is one of three, reason at most 300 characters, usable_facts not negative, one current score per company", async (ctx) => {
    if (!columnsApplied) ctx.skip();
    const s = (extra: Record<string, unknown>) => service.from("scores").insert(score(orgs.A, ids.companyA2, extra));
    expect((await s({ status: "NOPE" })).error?.code).toBe("23514");
    expect((await s({ reason: "r".repeat(301) })).error?.code).toBe("23514");
    expect((await s({ usable_facts: -1 })).error?.code).toBe("23514");
    expect((await s({ status: "NO_EVIDENCE", reason: "r".repeat(300), usable_facts: 0 })).error).toBeNull();
    expect((await s({ status: "SCORED" })).error?.code).toBe("23505"); // second score for the same company
  });

  // ---------- consistency guard (sec M4 migration 3/3) ----------
  it("a score cannot be written for another organization's company, nor with a run of another company or organization", async (ctx) => {
    if (!policyApplied) ctx.skip();
    expect((await service.from("scores").insert(score(orgs.A, ids.companyB))).error?.code).toBe("23514");
    expect((await service.from("scores").update({ org_id: orgs.B }).eq("id", ids.scoreA)).error?.code).toBe("23514");
    if (columnsApplied) {
      expect((await service.from("scores").update({ run_id: ids.runB }).eq("id", ids.scoreA)).error?.code).toBe("23514");
      expect((await service.from("scores").update({ run_id: ids.runA2 }).eq("id", ids.scoreA)).error?.code).toBe("23514"); // same organization, other company
      expect((await service.from("scores").update({ run_id: ids.runA }).eq("id", ids.scoreA)).error).toBeNull();
    }
  });

  it("a score holds structured results, not page text: criteria over 20000 characters are refused", async (ctx) => {
    if (!policyApplied) ctx.skip();
    const huge = [{ id: "C1_industry", result: "MET", fact_ids: [], explanation: "lorem ipsum ".repeat(2500) }];
    expect((await service.from("scores").update({ criteria: huge }).eq("id", ids.scoreA)).error?.code).toBe("23514");
  });

  it("a finding cannot be written for another organization's company or run (sec M3 trigger still applies to M4 writes)", async () => {
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyB))).error?.code).toBe("23514");
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { run_id: ids.runB }))).error?.code).toBe("23514");
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { run_id: ids.runA2 }))).error?.code).toBe("23514");
  });

  it("the server-only functions are closed to anon and authenticated (they exist only after the be M4 migration)", async (ctx) => {
    if (!columnsApplied) ctx.skip();
    const args = { p_org_id: orgs.A, p_company_id: ids.companyA, p_chosen: randomUUID(), p_rejected: [] };
    for (const c of [anon, users.adminA.client, users.reviewerA.client]) {
      const r = await c.rpc("apply_conflict_resolution", args);
      expect(r.error, "must be refused").not.toBeNull();
    }
    const r = await users.adminA.client.rpc("replace_company_findings", { p_org_id: orgs.A, p_company_id: ids.companyA, p_run_id: ids.runA, p_findings: [], p_injection: false });
    expect(r.error).not.toBeNull();
    expect(await count("findings", { company_id: ids.companyA })).toBeGreaterThan(0); // nothing was deleted
  });
});
