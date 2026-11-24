/**
 * LIVE tests for the M2 tables (WS-SEC M2; NFR-SEC-1/2/3, FR-DUP-1..3, FR-IMP-4, AC31).
 *
 * NEEDS COORDINATOR RUN: skipped unless these variables are set (never copy them into the repo):
 *   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY
 * The sec M2 migrations (20261125030000..0200) must be applied first. Everything goes through the Data API
 * (PostgREST) with test users, so the real policies and grants are exercised; constraint tests insert as the
 * server (service role) so they prove the database itself rejects bad data, not only the app.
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
    "[rls-m2.test] SKIPPED: set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY " +
      "to run the live M2 tests (coordinator runs them after the sec M2 migrations are applied).",
  );
}

const runId = randomUUID().replace(/-/g, "").slice(0, 8);
const PASSWORD = `Pw!${randomUUID()}`;
const opts = { auth: { persistSession: false, autoRefreshToken: false } } as const;

type Actor = { id: string; client: SupabaseClient };
const orgs = { A: "", B: "" };
const users = {} as Record<"adminA" | "researcherA" | "reviewerA" | "adminB" | "researcherB", Actor>;
const createdUserIds: string[] = [];
const ids = { companyA: "", companyB: "", jobA: "", jobB: "", holdA: "", suppA: "", suppB: "", clientA: "", clientB: "", contactA: "" };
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

const company = (org: string, domain: string, extra: Record<string, unknown> = {}) => ({
  org_id: org, name: `test_${runId} ${domain}`, domain_normalized: domain, country: "GB",
  source_of_record: "test", collected_on: "2026-11-01", ...extra,
});
async function count(table: string, filter: Record<string, string>) {
  let q = service.from(table).select("*", { count: "exact", head: true });
  for (const [k, v] of Object.entries(filter)) q = q.eq(k, v);
  return (await q).count ?? 0;
}

describe.skipIf(!live)("M2 tables: RLS, grants and database rules (live)", () => {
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
    await makeUser("researcherB", orgs.B, ["researcher"]);

    const one = async (table: string, row: Record<string, unknown>) => {
      const r = await service.from(table).insert(row).select("*").single();
      if (r.error) throw new Error(`seed ${table}: ${r.error.message}`);
      return r.data as Record<string, unknown>;
    };
    ids.companyA = (await one("companies", company(orgs.A, `a-${runId}.example`))).id as string;
    ids.companyB = (await one("companies", company(orgs.B, `b-${runId}.example`))).id as string;
    const job = (org: string, by: string) => ({ org_id: org, file_name: `test_${runId}.csv`, attested_by: by, attested_at: new Date().toISOString() });
    ids.jobA = (await one("import_jobs", job(orgs.A, users.adminA.id))).id as string;
    ids.jobB = (await one("import_jobs", job(orgs.B, users.adminB.id))).id as string;
    await one("import_rows", { import_id: ids.jobA, org_id: orgs.A, row_number: 1, result: "ACCEPTED", company_id: ids.companyA });
    await one("import_rows", { import_id: ids.jobB, org_id: orgs.B, row_number: 1, result: "ACCEPTED", company_id: ids.companyB });
    ids.contactA = (await one("contacts", { org_id: orgs.A, company_id: ids.companyA, email: "owner@a-example.com" })).id as string;
    await one("contacts", { org_id: orgs.B, company_id: ids.companyB, email: "owner@b-example.com" });
    ids.suppA = (await one("suppression_entries", { org_id: orgs.A, type: "domain", value: `supp-a-${runId}.example`, added_by: users.adminA.id })).id as string;
    ids.suppB = (await one("suppression_entries", { org_id: orgs.B, type: "domain", value: `supp-b-${runId}.example`, added_by: users.adminB.id })).id as string;
    ids.clientA = (await one("client_entries", { org_id: orgs.A, domain: `client-a-${runId}.example` })).id as string;
    ids.clientB = (await one("client_entries", { org_id: orgs.B, domain: `client-b-${runId}.example` })).id as string;
    ids.holdA = (await one("holds", { org_id: orgs.A, company_id: ids.companyA, reason: "MANUAL", placed_by: users.adminA.id })).id as string;
    await one("holds", { org_id: orgs.B, company_id: ids.companyB, reason: "MANUAL", placed_by: users.adminB.id });
    // freemail_domains is a shared reference list: the seed (BE migration) may already hold rows; add one of ours.
    await service.from("freemail_domains").upsert({ domain: `test-${runId}-mail.example` });
  }, 180_000);

  afterAll(async () => {
    if (!service) return;
    await service.from("freemail_domains").delete().eq("domain", `test-${runId}-mail.example`);
    for (const id of [orgs.A, orgs.B].filter(Boolean)) await service.from("organizations").delete().eq("id", id).like("name", `test_${runId}_%`);
    for (const id of createdUserIds) await service.auth.admin.deleteUser(id);
  }, 180_000);

  // ---------- cross-organization isolation for EVERY M2 table (user B = admin of B against organization A) ----------
  const ORG_TABLES = ["import_jobs", "import_rows", "companies", "contacts", "suppression_entries", "client_entries", "holds"] as const;
  for (const table of ORG_TABLES) {
    it(`${table}: admin of B cannot select organization A rows (sees only B)`, async () => {
      const r = await users.adminB.client.from(table).select("*").eq("org_id", orgs.A);
      expect(r.error).toBeNull();
      expect(r.data).toEqual([]);
      const all = await users.adminB.client.from(table).select("*");
      expect((all.data ?? []).length).toBeGreaterThan(0);
      expect((all.data ?? []).every((row: Record<string, unknown>) => row.org_id === orgs.B)).toBe(true);
    });
    it(`${table}: admin of B cannot update or delete organization A rows`, async () => {
      const before = await count(table, { org_id: orgs.A });
      await users.adminB.client.from(table).update({ org_id: orgs.B } as never).eq("org_id", orgs.A);
      await users.adminB.client.from(table).delete().eq("org_id", orgs.A);
      expect(await count(table, { org_id: orgs.A })).toBe(before);
      expect(before).toBeGreaterThan(0);
    });
  }

  it("admin of B cannot insert rows into organization A (every writable table)", async () => {
    const b = users.adminB;
    const attempts = [
      b.client.from("companies").insert(company(orgs.A, `forged-${runId}.example`)),
      b.client.from("contacts").insert({ org_id: orgs.A, company_id: ids.companyA, email: "x@example.com" }),
      b.client.from("suppression_entries").insert({ org_id: orgs.A, type: "domain", value: `forged-${runId}.example`, added_by: b.id }),
      b.client.from("client_entries").insert({ org_id: orgs.A, domain: `forged-${runId}.example` }),
      b.client.from("holds").insert({ org_id: orgs.A, company_id: ids.companyA, reason: "MANUAL", placed_by: b.id }),
      b.client.from("import_jobs").insert({ org_id: orgs.A, attested_by: b.id, attested_at: new Date().toISOString() }),
      b.client.from("import_rows").insert({ import_id: ids.jobA, org_id: orgs.A, row_number: 99, result: "ACCEPTED" }),
    ];
    for (const r of await Promise.all(attempts)) expect(r.error).not.toBeNull();
  });

  it("a foreign key cannot point into another organization (contact or hold on B's company, written as org A)", async () => {
    const c = await users.adminA.client.from("contacts").insert({ org_id: orgs.A, company_id: ids.companyB, email: "x@example.com" });
    expect(c.error).not.toBeNull();
    const h = await users.adminA.client.from("holds").insert({ org_id: orgs.A, company_id: ids.companyB, reason: "MANUAL", placed_by: users.adminA.id });
    expect(h.error).not.toBeNull();
  });

  // ---------- anon ----------
  it("anon gets nothing from any M2 table and cannot write", async () => {
    for (const t of [...ORG_TABLES, "freemail_domains"]) {
      const r = await anon.from(t).select("*");
      expect(r.data ?? [], t).toEqual([]);
      const w = await anon.from(t).insert({ org_id: orgs.A } as never);
      expect(w.error, `${t} insert`).not.toBeNull();
    }
  });

  // ---------- roles ----------
  it("every role reads its own organization's M2 data", async () => {
    for (const u of [users.adminA, users.researcherA, users.reviewerA]) {
      for (const t of ORG_TABLES) expect(((await u.client.from(t).select("org_id")).data ?? []).length, t).toBeGreaterThan(0);
    }
  });

  it("researcher: can import (insert company and contact) but cannot manage lists or holds", async () => {
    const r = users.researcherA.client;
    const co = await r.from("companies").insert(company(orgs.A, `r-${runId}.example`)).select("id").single();
    expect(co.error).toBeNull();
    expect((await r.from("contacts").insert({ org_id: orgs.A, company_id: co.data!.id, email: "r@example.com" })).error).toBeNull();
    expect((await r.from("suppression_entries").insert({ org_id: orgs.A, type: "domain", value: `r-${runId}.example`, added_by: users.researcherA.id })).error).not.toBeNull();
    expect((await r.from("client_entries").insert({ org_id: orgs.A, domain: `r-${runId}.example` })).error).not.toBeNull();
    expect((await r.from("holds").insert({ org_id: orgs.A, company_id: ids.companyA, reason: "MANUAL", placed_by: users.researcherA.id })).error).not.toBeNull();
    await r.from("suppression_entries").delete().eq("id", ids.suppA);
    await r.from("client_entries").delete().eq("id", ids.clientA);
    expect(await count("suppression_entries", { id: ids.suppA })).toBe(1);
    expect(await count("client_entries", { id: ids.clientA })).toBe(1);
  });

  it("reviewer: cannot import or manage lists; can place and release a MANUAL hold", async () => {
    const v = users.reviewerA;
    expect((await v.client.from("companies").insert(company(orgs.A, `v-${runId}.example`))).error).not.toBeNull();
    expect((await v.client.from("suppression_entries").insert({ org_id: orgs.A, type: "domain", value: `v-${runId}.example`, added_by: v.id })).error).not.toBeNull();
    // The seeded hold on companyA is still open and the database allows one open hold per company (holds_one_open_per_company): release it first.
    await service.from("holds").update({ released_by: users.adminA.id, released_at: new Date().toISOString() }).eq("id", ids.holdA).is("released_at", null);
    const h = await v.client.from("holds").insert({ org_id: orgs.A, company_id: ids.companyA, reason: "MANUAL", placed_by: v.id }).select("id").single();
    expect(h.error).toBeNull();
    const rel = await v.client.from("holds").update({ released_by: v.id, released_at: new Date().toISOString() }).eq("id", h.data!.id).select("id");
    expect(rel.error).toBeNull();
    expect(rel.data?.length).toBe(1);
    // an automatic hold reason, or a forged placer, is refused
    expect((await v.client.from("holds").insert({ org_id: orgs.A, company_id: ids.companyA, reason: "PERSONAL_DATA_RISK", placed_by: v.id })).error).not.toBeNull();
    expect((await v.client.from("holds").insert({ org_id: orgs.A, company_id: ids.companyA, reason: "MANUAL", placed_by: users.adminA.id })).error).not.toBeNull();
    // the company moves to ON_HOLD through the hold columns, never anything else
    expect((await v.client.from("companies").update({ status: "ON_HOLD", hold_reason: "MANUAL" }).eq("id", ids.companyA)).error).toBeNull();
    expect((await v.client.from("companies").update({ domain_normalized: "moved.example" }).eq("id", ids.companyA)).error).not.toBeNull();
    expect((await v.client.from("companies").update({ org_id: orgs.B }).eq("id", ids.companyA)).error).not.toBeNull();
  });

  it("a released hold cannot be changed again, and holds can never be deleted by users", async () => {
    const a = users.adminA.client;
    const h = await a.from("holds").insert({ org_id: orgs.A, company_id: ids.companyA, reason: "MANUAL", placed_by: users.adminA.id }).select("id").single();
    expect(h.error).toBeNull();
    await a.from("holds").update({ released_by: users.adminA.id, released_at: new Date().toISOString() }).eq("id", h.data!.id);
    const again = await a.from("holds").update({ released_by: users.adminA.id, released_at: "2000-01-01T00:00:00Z" }).eq("id", h.data!.id).select("id");
    expect(again.data ?? []).toEqual([]);
    await a.from("holds").delete().eq("id", h.data!.id);
    expect(await count("holds", { id: h.data!.id })).toBe(1);
  });

  it("admin: manages both lists, as themselves; users never delete companies; researcher states cannot be forged", async () => {
    const a = users.adminA.client;
    const s = await a.from("suppression_entries").insert({ org_id: orgs.A, type: "email", value: `x-${runId}@example.com`, added_by: users.adminA.id }).select("id").single();
    expect(s.error).toBeNull();
    expect((await a.from("suppression_entries").insert({ org_id: orgs.A, type: "domain", value: `forge-${runId}.example`, added_by: users.researcherA.id })).error).not.toBeNull();
    expect((await a.from("suppression_entries").delete().eq("id", s.data!.id)).error).toBeNull();
    expect(await count("suppression_entries", { id: s.data!.id })).toBe(0);
    const c = await a.from("client_entries").insert({ org_id: orgs.A, domain: `c-${runId}.example` }).select("id").single();
    expect(c.error).toBeNull();
    expect((await a.from("client_entries").delete().eq("id", c.data!.id)).error).toBeNull();
    // companies: no delete for anyone with a session; a run state cannot be set at insert
    await a.from("companies").delete().eq("id", ids.companyA);
    expect(await count("companies", { id: ids.companyA })).toBe(1);
    expect((await a.from("companies").insert(company(orgs.A, `forged-state-${runId}.example`, { status: "RESEARCHED" }))).error).not.toBeNull();
    // contacts and import tables are not editable by users
    await a.from("contacts").update({ email: "changed@example.com" }).eq("id", ids.contactA);
    expect((await service.from("contacts").select("email").eq("id", ids.contactA).single()).data?.email).toBe("owner@a-example.com");
    await a.from("import_jobs").update({ status: "failed" }).eq("id", ids.jobA);
    expect((await service.from("import_jobs").select("status").eq("id", ids.jobA).single()).data?.status).toBe("processing");
    await a.from("import_rows").delete().eq("import_id", ids.jobA);
    expect(await count("import_rows", { import_id: ids.jobA })).toBe(1);
  });

  it("freemail_domains: signed-in users read, nobody with a session writes, anon sees nothing", async () => {
    const r = await users.researcherA.client.from("freemail_domains").select("domain").eq("domain", `test-${runId}-mail.example`);
    expect(r.error).toBeNull();
    expect(r.data?.length).toBe(1);
    expect((await users.adminA.client.from("freemail_domains").insert({ domain: `forged-${runId}.example` })).error).not.toBeNull();
    await users.adminA.client.from("freemail_domains").delete().eq("domain", `test-${runId}-mail.example`);
    expect(await count("freemail_domains", { domain: `test-${runId}-mail.example` })).toBe(1);
    expect((await anon.from("freemail_domains").select("domain")).data ?? []).toEqual([]);
  });

  // ---------- direct database rules (server inserts; the database must reject bad data itself) ----------
  it("FR-DUP-1: unique (org_id, domain_normalized): a second row with the same domain is rejected, another organization may reuse it", async () => {
    const dup = await service.from("companies").insert(company(orgs.A, `a-${runId}.example`));
    expect(dup.error?.code).toBe("23505");
    const other = await service.from("companies").insert(company(orgs.B, `a-${runId}.example`));
    expect(other.error).toBeNull();
  });

  it("FR-DUP-3: companies_org_company_number is unique per organization, null numbers are many, other organizations may reuse a number", async () => {
    const n = `T${runId}`;
    expect((await service.from("companies").insert(company(orgs.A, `n1-${runId}.example`, { company_number: n }))).error).toBeNull();
    const dup = await service.from("companies").insert(company(orgs.A, `n2-${runId}.example`, { company_number: n }));
    expect(dup.error?.code).toBe("23505");
    expect((await service.from("companies").insert(company(orgs.B, `n3-${runId}.example`, { company_number: n }))).error).toBeNull();
    expect((await service.from("companies").insert(company(orgs.A, `n4-${runId}.example`))).error).toBeNull(); // no number
    expect((await service.from("companies").insert(company(orgs.A, `n5-${runId}.example`))).error).toBeNull(); // no number
  });

  it("email rule: the contacts CHECK rejects a malformed address even for the server, and accepts a valid one", async () => {
    for (const bad of ["not-an-email", "a@b", "a b@c.com", "@c.com", "a@@c.com"]) {
      const r = await service.from("contacts").insert({ org_id: orgs.A, company_id: ids.companyA, email: bad });
      expect(r.error?.code, bad).toBe("23514");
    }
    expect((await service.from("contacts").insert({ org_id: orgs.A, company_id: ids.companyA, email: "ok.person@example.com" })).error).toBeNull();
    expect((await service.from("contacts").insert({ org_id: orgs.A, company_id: ids.companyA, email: null })).error).toBeNull();
  });

  it("lists store lower-case values only (CHECK), and an entry is unique per organization", async () => {
    expect((await service.from("suppression_entries").insert({ org_id: orgs.A, type: "domain", value: "UPPER.example" })).error?.code).toBe("23514");
    expect((await service.from("client_entries").insert({ org_id: orgs.A, domain: "UPPER.example" })).error?.code).toBe("23514");
    expect((await service.from("suppression_entries").insert({ org_id: orgs.A, type: "domain", value: `supp-a-${runId}.example` })).error?.code).toBe("23505");
  });

  it("FR-IMP-4: the attestation of an import job cannot be rewritten or the job deleted, even by the server", async () => {
    const job = await service.from("import_jobs").select("attested_at").eq("id", ids.jobA).single();
    const u = await service.from("import_jobs").update({ attested_at: "2000-01-01T00:00:00Z" }).eq("id", ids.jobA);
    expect(u.error).not.toBeNull();
    expect((await service.from("import_jobs").update({ attested_by: users.adminB.id }).eq("id", ids.jobA)).error).not.toBeNull();
    expect((await service.from("import_jobs").update({ org_id: orgs.B }).eq("id", ids.jobA)).error).not.toBeNull();
    expect((await service.from("import_jobs").delete().eq("id", ids.jobA)).error).not.toBeNull();
    expect((await service.from("import_jobs").select("attested_at").eq("id", ids.jobA).single()).data?.attested_at).toBe(job.data?.attested_at);
    // counts and status are the server's to update while the import runs
    expect((await service.from("import_jobs").update({ status: "completed", counts: { total: 1 } }).eq("id", ids.jobA)).error).toBeNull();
  });
});
