/**
 * LIVE tests for the M3 tables (WS-SEC M3; NFR-SEC-1/2/3, FR-DUP-5, FR-RES-6, FR-PRV-2, NFR-REL-2, AC31-style isolation).
 *
 * NEEDS COORDINATOR RUN: skipped unless these variables are set (never copy them into the repo):
 *   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY
 * The sec M3 migrations (20261126030000..0200) must be applied first. Reads and write attempts go through the Data
 * API (PostgREST) with test users, so the real policies and grants are exercised; constraint tests insert as the
 * server (service role), so they prove the DATABASE rejects bad data, not only the application.
 * Data: two organizations test_<runid>_A / _B with users; all of it is deleted in afterAll, even on failure.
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
    "[rls-m3.test] SKIPPED: set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY " +
      "to run the live M3 tests (coordinator runs them after the sec M3 migrations are applied).",
  );
}

const runId = randomUUID().replace(/-/g, "").slice(0, 8);
const PASSWORD = `Pw!${randomUUID()}`;
const opts = { auth: { persistSession: false, autoRefreshToken: false } } as const;

type Actor = { id: string; client: SupabaseClient };
const orgs = { A: "", B: "" };
const users = {} as Record<"adminA" | "researcherA" | "reviewerA" | "adminB", Actor>;
const createdUserIds: string[] = [];
const ids = { companyA: "", companyA2: "", companyB: "", runA: "", runB: "", logA: 0, logB: 0, findingA: "", findingB: "" };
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
  users[key] = { id: data.user.id, client };
}

const company = (org: string, domain: string) => ({
  org_id: org, name: `test_${runId} ${domain}`, domain_normalized: domain, country: "GB", source_of_record: "test", collected_on: "2026-11-01",
});
const run = (org: string, companyId: string, extra: Record<string, unknown> = {}) => ({ org_id: org, company_id: companyId, ...extra });
const finding = (org: string, companyId: string, extra: Record<string, unknown> = {}) => ({
  org_id: org, company_id: companyId, claim: `test_${runId} claim`, label: "AI_HYPOTHESIS", ...extra,
});
async function count(table: string, filter: Record<string, string | number>) {
  let q = service.from(table).select("*", { count: "exact", head: true });
  for (const [k, v] of Object.entries(filter)) q = q.eq(k, v);
  return (await q).count ?? 0;
}
async function one(table: string, row: Record<string, unknown>) {
  const r = await service.from(table).insert(row).select("*").single();
  if (r.error) throw new Error(`seed ${table}: ${r.error.message}`);
  return r.data as Record<string, unknown>;
}
const TERMINAL = "RESEARCHED";
const PERIOD = "2026-11-01";

describe.skipIf(!live)("M3 tables: RLS, grants and database rules (live)", () => {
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
    ids.runB = (await one("research_runs", run(orgs.B, ids.companyB))).id as string;
    const log = (org: string, rid: string) => ({ org_id: org, run_id: rid, event: "robots_checked", url: "https://example.com/robots.txt", http_status: 200, robots_decision: "allowed" });
    ids.logA = (await one("run_log_entries", log(orgs.A, ids.runA))).id as number;
    ids.logB = (await one("run_log_entries", log(orgs.B, ids.runB))).id as number;
    ids.findingA = (await one("findings", finding(orgs.A, ids.companyA, { run_id: ids.runA }))).id as string;
    ids.findingB = (await one("findings", finding(orgs.B, ids.companyB, { run_id: ids.runB }))).id as string;
    await one("usage_counters", { org_id: orgs.A, period: PERIOD, metric: "research_runs", used: 1 });
    await one("usage_counters", { org_id: orgs.B, period: PERIOD, metric: "research_runs", used: 1 });
  }, 180_000);

  afterAll(async () => {
    if (!service) return;
    for (const id of [orgs.A, orgs.B].filter(Boolean)) await service.from("organizations").delete().eq("id", id).like("name", `test_${runId}_%`);
    for (const id of createdUserIds) await service.auth.admin.deleteUser(id);
  }, 180_000);

  const M3 = ["research_runs", "run_log_entries", "findings", "usage_counters"] as const;

  // ---------- cross-organization isolation for EVERY M3 table (admin of B against organization A) ----------
  for (const table of M3) {
    it(`${table}: admin of B cannot select organization A rows (sees only B)`, async () => {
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
      const ins = await users.adminB.client.from(table).insert({ org_id: orgs.A } as never);
      expect(ins.error).not.toBeNull();
      expect(await count(table, { org_id: orgs.A })).toBe(before);
      expect(before).toBeGreaterThan(0);
    });
  }

  it("admin of B cannot read organization A's run, log line or finding by id (empty, not an error that leaks)", async () => {
    const b = users.adminB.client;
    expect((await b.from("research_runs").select("id").eq("id", ids.runA)).data).toEqual([]);
    expect((await b.from("run_log_entries").select("id").eq("id", ids.logA)).data).toEqual([]);
    expect((await b.from("findings").select("id").eq("id", ids.findingA)).data).toEqual([]);
    expect((await b.from("run_log_entries").select("id").eq("run_id", ids.runA)).data).toEqual([]);
  });

  // ---------- anon ----------
  it("anon gets nothing from any M3 table and cannot write", async () => {
    for (const t of M3) {
      const r = await anon.from(t).select("*");
      expect(r.data ?? [], t).toEqual([]);
      const w = await anon.from(t).insert({ org_id: orgs.A } as never);
      expect(w.error, `${t} insert`).not.toBeNull();
      await anon.from(t).update({ org_id: orgs.B } as never).eq("org_id", orgs.A);
      await anon.from(t).delete().eq("org_id", orgs.A);
    }
    expect(await count("research_runs", { org_id: orgs.A })).toBe(1);
  });

  // ---------- every role reads, nobody with a session writes ----------
  it("every role reads its own organization's runs, log, findings and usage", async () => {
    for (const u of [users.adminA, users.researcherA, users.reviewerA]) {
      for (const t of M3) expect(((await u.client.from(t).select("org_id")).data ?? []).length, t).toBeGreaterThan(0);
    }
  });

  it("no role with a session can write any M3 table in its OWN organization (the server writes: ERR-CO-025)", async () => {
    for (const [key, u] of Object.entries(users).filter(([k]) => k.endsWith("A"))) {
      const c = u.client;
      const attempts = [
        c.from("research_runs").insert(run(orgs.A, ids.companyA2)),
        c.from("run_log_entries").insert({ org_id: orgs.A, run_id: ids.runA, event: "forged" }),
        c.from("findings").insert(finding(orgs.A, ids.companyA)),
        c.from("usage_counters").insert({ org_id: orgs.A, period: "2026-12-01", metric: "research_runs", used: 0 }),
      ];
      for (const r of await Promise.all(attempts)) expect(r.error, `${key} insert`).not.toBeNull();
      await c.from("research_runs").update({ status: "RESEARCHED", cancel_requested: true, pages_fetched: 5 }).eq("id", ids.runA);
      await c.from("usage_counters").update({ used: 0 }).eq("org_id", orgs.A);
      await c.from("findings").update({ claim: "tampered" }).eq("id", ids.findingA);
      await c.from("run_log_entries").update({ event: "tampered" }).eq("id", ids.logA);
      await c.from("research_runs").delete().eq("id", ids.runA);
      await c.from("run_log_entries").delete().eq("id", ids.logA);
      await c.from("findings").delete().eq("id", ids.findingA);
      await c.from("usage_counters").delete().eq("org_id", orgs.A);
    }
    const r = (await service.from("research_runs").select("status, cancel_requested, pages_fetched").eq("id", ids.runA).single()).data;
    expect(r).toEqual({ status: "QUEUED", cancel_requested: false, pages_fetched: 0 });
    expect((await service.from("run_log_entries").select("event").eq("id", ids.logA).single()).data?.event).toBe("robots_checked");
    expect((await service.from("findings").select("claim").eq("id", ids.findingA).single()).data?.claim).toBe(`test_${runId} claim`);
    expect((await service.from("usage_counters").select("used").eq("org_id", orgs.A).single()).data?.used).toBe(1);
  });

  // ---------- direct database rules (server inserts; the database must reject bad data itself) ----------
  it("FR-DUP-5: one active run per company; a finished run frees the slot; another company or organization is independent", async () => {
    const dup = await service.from("research_runs").insert(run(orgs.A, ids.companyA)); // runA is QUEUED
    expect(dup.error?.code).toBe("23505");
    expect((await service.from("research_runs").update({ status: "RESEARCHING" }).eq("id", ids.runA)).error).toBeNull();
    expect((await service.from("research_runs").insert(run(orgs.A, ids.companyA, { status: "QUEUED" }))).error?.code).toBe("23505");
    expect((await service.from("research_runs").insert(run(orgs.A, ids.companyA, { status: "RESEARCHING" }))).error?.code).toBe("23505");
    // two finished runs of one company are fine (history)
    expect((await service.from("research_runs").insert(run(orgs.A, ids.companyA, { status: "FAILED" }))).error).toBeNull();
    expect((await service.from("research_runs").insert(run(orgs.A, ids.companyA, { status: "CANCELLED" }))).error).toBeNull();
    // finish the active run: a new one may start
    expect((await service.from("research_runs").update({ status: TERMINAL }).eq("id", ids.runA)).error).toBeNull();
    expect((await service.from("research_runs").insert(run(orgs.A, ids.companyA))).error).toBeNull();
    // another company of the same organization has its own slot
    expect((await service.from("research_runs").insert(run(orgs.A, ids.companyA2))).error).toBeNull();
  });

  it("NFR-REL-2: attempts must be 0 to 3", async () => {
    for (const bad of [-1, 4, 99]) expect((await service.from("research_runs").insert(run(orgs.B, ids.companyB, { status: "FAILED", attempts: bad }))).error?.code, `attempts ${bad}`).toBe("23514");
    for (const ok of [0, 3]) expect((await service.from("research_runs").insert(run(orgs.B, ids.companyB, { status: "FAILED", attempts: ok }))).error, `attempts ${ok}`).toBeNull();
    expect((await service.from("research_runs").update({ attempts: 4 }).eq("id", ids.runB)).error?.code).toBe("23514");
  });

  it("FR-RES-1: pages_fetched must be 0 to 10", async () => {
    for (const bad of [-1, 11, 500]) expect((await service.from("research_runs").insert(run(orgs.B, ids.companyB, { status: "FAILED", pages_fetched: bad }))).error?.code, `pages ${bad}`).toBe("23514");
    expect((await service.from("research_runs").insert(run(orgs.B, ids.companyB, { status: "FAILED", pages_fetched: 10 }))).error).toBeNull();
    expect((await service.from("research_runs").update({ pages_fetched: 11 }).eq("id", ids.runB)).error?.code).toBe("23514");
  });

  it("the status must be one of the nine run statuses", async () => {
    expect((await service.from("research_runs").insert(run(orgs.B, ids.companyB, { status: "DONE" }))).error?.code).toBe("23514");
  });

  it("FR-PRV-2: a VERIFIED_SOURCE finding needs source_url, retrieved_at and snippet (each one); an AI hypothesis does not", async () => {
    const full = { label: "VERIFIED_SOURCE", source_url: "https://example.com/about", retrieved_at: new Date().toISOString(), snippet: "We opened a new site." };
    for (const missing of ["source_url", "retrieved_at", "snippet"] as const) {
      const row = { ...full, [missing]: null };
      expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, row))).error?.code, `without ${missing}`).toBe("23514");
    }
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { label: "VERIFIED_SOURCE" }))).error?.code).toBe("23514");
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, full))).error).toBeNull();
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { label: "AI_HYPOTHESIS" }))).error).toBeNull();
    // the constraint also guards an update that would strip the provenance
    const ok = await service.from("findings").insert(finding(orgs.A, ids.companyA, full)).select("id").single();
    expect((await service.from("findings").update({ snippet: null }).eq("id", ok.data!.id)).error?.code).toBe("23514");
  });

  it("FR-RES-6: a snippet is at most 300 characters; the label must be one of the six; the signal type one of five", async () => {
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { snippet: "x".repeat(301) }))).error?.code).toBe("23514");
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { snippet: "x".repeat(300) }))).error).toBeNull();
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { label: "TRUSTED" }))).error?.code).toBe("23514");
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { signal_type: "rumour" }))).error?.code).toBe("23514");
  });

  it("run log: robots_decision is one of three values; usage counters cannot go negative or use an unknown metric", async () => {
    expect((await service.from("run_log_entries").insert({ org_id: orgs.A, run_id: ids.runA, event: "x", robots_decision: "maybe" })).error?.code).toBe("23514");
    expect((await service.from("usage_counters").insert({ org_id: orgs.A, period: "2026-10-01", metric: "research_runs", used: -1 })).error?.code).toBe("23514");
    expect((await service.from("usage_counters").insert({ org_id: orgs.A, period: "2026-10-01", metric: "coffee", used: 1 })).error?.code).toBe("23514");
    expect((await service.from("usage_counters").insert({ org_id: orgs.A, period: PERIOD, metric: "research_runs", used: 1 })).error?.code).toBe("23505");
  });

  // ---------- consistency guard (sec M3 migration 3/3): the server cannot attach rows across organizations ----------
  it("a run cannot be written for another organization's company, and a log line or finding cannot cross either", async () => {
    expect((await service.from("research_runs").insert(run(orgs.A, ids.companyB, { status: "FAILED" }))).error?.code).toBe("23514");
    expect((await service.from("research_runs").update({ org_id: orgs.B }).eq("id", ids.runA)).error?.code).toBe("23514");
    expect((await service.from("run_log_entries").insert({ org_id: orgs.B, run_id: ids.runA, event: "x" })).error?.code).toBe("23514");
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyB))).error?.code).toBe("23514");
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { run_id: ids.runB }))).error?.code).toBe("23514");
    // a run of company A2 cannot carry a finding about company A (same organization, different company)
    const a2 = await service.from("research_runs").select("id").eq("company_id", ids.companyA2).single();
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA, { run_id: a2.data!.id }))).error?.code).toBe("23514");
    expect((await service.from("findings").insert(finding(orgs.A, ids.companyA2, { run_id: a2.data!.id }))).error).toBeNull();
  });

  it("FR-LOG-5 backstop: a run-log line cannot hold a page's worth of text", async () => {
    const big = (details: Record<string, unknown>, extra: Record<string, unknown> = {}) => service.from("run_log_entries").insert({ org_id: orgs.A, run_id: ids.runA, event: "page_read", ...extra, details });
    expect((await big({ pages: 1, host: "example.com" })).error).toBeNull();
    expect((await big({ text: "lorem ipsum ".repeat(500) })).error?.code).toBe("23514");
    expect((await big({}, { event: "e".repeat(101) })).error?.code).toBe("23514");
    expect((await big({}, { url: `https://example.com/${"a".repeat(2001)}` })).error?.code).toBe("23514");
  });
});
