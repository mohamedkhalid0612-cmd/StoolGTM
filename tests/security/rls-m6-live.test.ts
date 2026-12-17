/**
 * LIVE tests for the database half of Milestone 6 (migrations 20261218020000_be_m6_org_cancel.sql and 20261218030000_be_m6_privacy_retention_grants.sql, plus any later migration of the 202612180* ranges
 * that touches the same objects; NFR-SEC-1/2/4, FR-LOG-1, FR-CAP-5). Pattern and skip rules of tests/security/rls-cr018-live.test.ts. WS-SEC. WRITTEN, NOT RUN by its author: the coordinator runs this file
 * against the development database after the migrations are applied (it needs NO running app and no server on any port).
 *
 * NEEDS: the three Supabase variables (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, loaded by node from .env). No APP_BASE_URL, no M5_READY, no tick secret.
 * Without the three variables the whole file SKIPS with a printed reason. With them but WITHOUT the migrations the file FAILS in beforeAll and names the migration (a skip would hide it).
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/security/rls-m6-live.test.ts --no-file-parallelism
 *
 *   A. "the cancellation columns": `organizations.cancelled_at` and `delete_after` are both empty or both set, and the end is after the start (a check, 23514 otherwise); a signed-in Admin, Reviewer and
 *      Researcher of the organization, an Admin of another organization and an anonymous caller cannot set, clear or move them through the Data API (the cancellation is made by the server only, so a person
 *      cannot end the read-only time or escape it); the dates the server wrote are the same after every refused attempt.
 *   B. "the audit log stays append-only": a signed-in Admin cannot update or delete a row; the secret key itself is refused UPDATE and DELETE by the database and the row is unchanged; INSERT with the secret
 *      key works; deleting an organization keeps its audit rows (the organization id becomes empty), which is how the one deletion record survives.
 *   C. "usage_counters": members read their own organization's counters and no other's; nobody but the server writes them; a metric outside the three, or a negative number, is refused by the database.
 *   D. "the task delete grant": the server role may delete a LinkedIn task (the retention job needs it); anonymous and signed-in people still read and write none of `linkedin_tasks`.
 *   E. "the catalog" (optional, SUPABASE_ACCESS_TOKEN, read-only SELECTs): the check constraint, the two indexes, the privileges of the server role on audit_events (select and insert only) and on
 *      linkedin_tasks (delete present), and the append-only triggers.
 *
 * Everything this file makes is a `test_` organization and `qa-...@qa.example` users; the harness removes them.
 * ASSUMPTIONS (an unverifiable one is a TEST fault if it fails; the message says which):
 *   - PostgREST answers a check violation as HTTP 400 with code 23514 and a missing privilege as HTTP 401 or 403 (code 42501); a trigger that raises with errcode 42501 comes back the same way;
 *   - a signed-in person's PATCH or DELETE that no policy lets through answers with an empty list, 204 or 401/403 (the rows are the same after in every case);
 *   - the one secret-key UPDATE and DELETE of case B target a row of a test organization this run made (a row that holds nothing real), and are sent by a raw request because the harness refuses them on purpose.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, live, skipReason } from "../support/env";
import { catalogQuery, catalogSkipReason } from "../support/cr015";
import { createHarness, type Harness, type HttpResult, type TestClient, type TestOrg } from "../support/supabase";
import { DAY_MS, dbAudit, dbOrg } from "./m6-live-kit";

const skipDb = skipReason(false);
const skipCatalog = skipDb ?? catalogSkipReason();
announceSkip("rls-m6-live (cancellation columns, audit log, usage counters, task delete grant)", skipDb);
announceSkip("rls-m6-live (catalog)", skipCatalog);

const T = 600_000;
const MIGRATIONS = "20261218020000_be_m6_org_cancel.sql and 20261218030000_be_m6_privacy_retention_grants.sql";
const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();
const period = (): string => `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, "0")}-01`;

describe.skipIf(!!skipDb)("Milestone 6: cancellation columns, the audit log, usage counters and the task delete grant (live, Data API and service role)", () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let adminA: TestClient;
  let reviewerA: TestClient;
  let researcherA: TestClient;
  let adminB: TestClient;
  let anon: TestClient;

  /** A request with the secret key that the harness does not refuse (used ONLY on a row of a test organization this run made, to prove that the database itself refuses). */
  async function rawService(method: string, path: string, payload?: unknown): Promise<HttpResult> {
    const res = await fetch(`${live!.url}/rest/v1${path}`, {
      method,
      headers: { apikey: live!.secret, Authorization: `Bearer ${live!.secret}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    return { status: res.status, text, json, headers: res.headers };
  }
  /** A refusal: an error status, or nothing matched (an empty list or 204). Never a row changed. */
  const refusedOrEmpty = (r: HttpResult): boolean => r.status >= 400 || r.status === 204 || (Array.isArray(r.json) && r.json.length === 0);
  const codeOf = (r: HttpResult): string => (r.json as { code?: string } | null)?.code ?? "";
  const seedAudit = async (orgId: string, action: string): Promise<number> => (await h.seed<{ id: number }>("audit_events", { org_id: orgId, actor: null, action, target_type: "organization", target_id: orgId, details: { n: 1 } })).id;

  beforeAll(async () => {
    h = createHarness(live!, {});
    const probe = await h.service("GET", "/organizations?select=id,cancelled_at,delete_after&limit=1");
    if (probe.status !== 200) throw new Error(`organizations.cancelled_at / delete_after are missing (HTTP ${probe.status}): apply ${MIGRATIONS} to the development database first`);
    orgA = await h.createTestOrg("m6rlsa");
    orgB = await h.createTestOrg("m6rlsb");
    const user = async (org: TestOrg, roles: ("admin" | "reviewer" | "researcher")[]) => h.clientFor(await h.createTestUser(org.id, roles));
    adminA = await user(orgA, ["admin"]);
    reviewerA = await user(orgA, ["reviewer"]);
    researcherA = await user(orgA, ["researcher"]);
    adminB = await user(orgB, ["admin"]);
    anon = h.clientFor(adminA.user, { accessToken: null });
  }, T);

  afterAll(async () => {
    await h?.cleanup();
  }, T);

  // =================================================================================================================
  describe("A. the cancellation columns", () => {
    it("start empty; the check refuses one date alone and an end that is not after the start; a valid pair is accepted and can be cleared", async () => {
      expect(await dbOrg(h, orgA.id), "a new organization is active").toMatchObject({ cancelled_at: null, delete_after: null });
      const bad: [string, Record<string, unknown>][] = [
        ["cancelled_at alone", { cancelled_at: iso(0) }],
        ["delete_after alone", { delete_after: iso(DAY_MS) }],
        ["the end equals the start", { cancelled_at: "2026-12-01T00:00:00Z", delete_after: "2026-12-01T00:00:00Z" }],
        ["the end is before the start", { cancelled_at: "2026-12-02T00:00:00Z", delete_after: "2026-12-01T00:00:00Z" }],
      ];
      for (const [why, patch] of bad) {
        const r = await h.service("PATCH", `/organizations?id=eq.${orgA.id}`, patch, "return=representation");
        expect(r.status, `${why}: refused by the check (HTTP ${r.status}: ${r.text.slice(0, 200)}). Is ${MIGRATIONS} applied?`).toBe(400);
        expect(codeOf(r), `${why}: a check violation`).toBe("23514");
      }
      expect(await dbOrg(h, orgA.id), "nothing was stored by the refused writes").toMatchObject({ cancelled_at: null, delete_after: null });
      const ok = await h.service("PATCH", `/organizations?id=eq.${orgA.id}`, { cancelled_at: iso(0), delete_after: iso(30 * DAY_MS) }, "return=representation");
      expect(ok.status, `a valid pair is accepted (HTTP ${ok.status}: ${ok.text.slice(0, 200)})`).toBe(200);
      const cleared = await h.service("PATCH", `/organizations?id=eq.${orgA.id}`, { cancelled_at: null, delete_after: null }, "return=representation");
      expect(cleared.status, "both can be cleared together (an undo)").toBe(200);
      expect(await dbOrg(h, orgA.id)).toMatchObject({ cancelled_at: null, delete_after: null });
    }, T);

    it("nobody but the server can set, clear or move the dates through the Data API; the dates stay as the server wrote them", async () => {
      const written = { cancelled_at: iso(-DAY_MS), delete_after: iso(29 * DAY_MS) };
      expect((await h.service("PATCH", `/organizations?id=eq.${orgA.id}`, written, "return=representation")).status).toBe(200);
      const before = await dbOrg(h, orgA.id);
      const attempts: [string, TestClient, Record<string, unknown>][] = [];
      for (const [who, c] of [["Admin of the organization", adminA], ["Reviewer", reviewerA], ["Researcher", researcherA], ["Admin of another organization", adminB], ["anonymous", anon]] as const) {
        attempts.push([`${who} clears the dates`, c, { cancelled_at: null, delete_after: null }]);
        attempts.push([`${who} moves the end`, c, { delete_after: iso(365 * DAY_MS) }]);
      }
      for (const [why, c, patch] of attempts) {
        const r = await c.rest("PATCH", `/organizations?id=eq.${orgA.id}`, patch, "return=representation");
        expect(refusedOrEmpty(r), `${why}: refused or matched nothing (HTTP ${r.status}: ${r.text.slice(0, 160)})`).toBe(true);
      }
      expect(await dbOrg(h, orgA.id), "the dates are exactly what the server wrote").toEqual(before);
      // put it back to active for the cases below
      expect((await h.service("PATCH", `/organizations?id=eq.${orgA.id}`, { cancelled_at: null, delete_after: null })).status).toBeLessThan(300);
    }, T);
  });

  // =================================================================================================================
  describe("B. the audit log stays append-only", () => {
    it("a signed-in Admin cannot update or delete a row; the secret key is refused too and the row is unchanged; insert with the secret key works", async () => {
      const id = await seedAudit(orgA.id, "QA_M6_RLS");
      const upd = await adminA.rest("PATCH", `/audit_events?id=eq.${id}`, { action: "TAMPERED" }, "return=representation");
      const del = await adminA.rest("DELETE", `/audit_events?id=eq.${id}`, undefined, "return=representation");
      expect(refusedOrEmpty(upd), `an Admin's update changes nothing (HTTP ${upd.status})`).toBe(true);
      expect(refusedOrEmpty(del), `an Admin's delete removes nothing (HTTP ${del.status})`).toBe(true);
      const rawUpd = await rawService("PATCH", `/audit_events?id=eq.${id}`, { action: "TAMPERED" });
      const rawDel = await rawService("DELETE", `/audit_events?id=eq.${id}`);
      expect(rawUpd.status, `the database refuses the secret key's UPDATE (HTTP ${rawUpd.status}: ${rawUpd.text.slice(0, 200)})`).toBeGreaterThanOrEqual(400);
      expect(rawDel.status, `the database refuses the secret key's DELETE (HTTP ${rawDel.status}: ${rawDel.text.slice(0, 200)})`).toBeGreaterThanOrEqual(400);
      const rows = await dbAudit(h, orgA.id, `&id=eq.${id}`);
      expect(rows, "the row is still there").toHaveLength(1);
      expect(rows[0]!.action, "and unchanged").toBe("QA_M6_RLS");
    }, T);

    it("deleting an organization keeps its audit rows with an empty organization id (how the one deletion record survives)", async () => {
      const doomed = await h.createTestOrg("m6rlsdel");
      const id = await seedAudit(doomed.id, "QA_M6_RLS_KEEP");
      const del = await h.service("DELETE", `/organizations?id=eq.${doomed.id}`);
      expect([200, 204], `the organization is deleted (HTTP ${del.status})`).toContain(del.status);
      const kept = await h.readAdmin<{ id: number; org_id: string | null; action: string }>("audit_events", `select=id,org_id,action&id=eq.${id}`);
      expect(kept, "the audit row survived the deletion").toHaveLength(1);
      expect(kept[0]).toMatchObject({ org_id: null, action: "QA_M6_RLS_KEEP" });
    }, T);
  });

  // =================================================================================================================
  describe("C. usage_counters", () => {
    it("members read their own organization's counters and no other's; nobody but the server writes them", async () => {
      const own = await h.service("POST", "/usage_counters", { org_id: orgA.id, period: period(), metric: "drafts", used: 3 }, "return=representation");
      expect(own.status, `the server writes a counter (HTTP ${own.status}: ${own.text.slice(0, 200)})`).toBe(201);
      await h.service("POST", "/usage_counters", { org_id: orgB.id, period: period(), metric: "drafts", used: 7 }, "return=representation");
      for (const [who, c] of [["Admin", adminA], ["Reviewer", reviewerA], ["Researcher", researcherA]] as const) {
        const r = await c.rest("GET", `/usage_counters?select=org_id,metric,used`);
        expect(r.status, `${who} reads counters`).toBe(200);
        const rows = r.json as { org_id: string; used: number }[];
        expect(rows.length > 0 && rows.every((x) => x.org_id === orgA.id), `${who} sees only the organization's own counters`).toBe(true);
      }
      expect(((await anon.rest("GET", `/usage_counters?select=org_id`)).json as unknown[] | null)?.length ?? 0, "anonymous reads none").toBe(0);
      for (const [who, c] of [["Admin", adminA], ["Reviewer", reviewerA], ["Admin of another organization", adminB], ["anonymous", anon]] as const) {
        const ins = await c.rest("POST", "/usage_counters", { org_id: orgA.id, period: period(), metric: "research_runs", used: 0 }, "return=representation");
        expect(ins.status >= 400, `${who} cannot insert a counter (HTTP ${ins.status})`).toBe(true);
        const upd = await c.rest("PATCH", `/usage_counters?org_id=eq.${orgA.id}`, { used: 0 }, "return=representation");
        expect(refusedOrEmpty(upd), `${who} cannot reset a counter (HTTP ${upd.status})`).toBe(true);
        const del = await c.rest("DELETE", `/usage_counters?org_id=eq.${orgA.id}`, undefined, "return=representation");
        expect(refusedOrEmpty(del), `${who} cannot delete a counter (HTTP ${del.status})`).toBe(true);
      }
      const after = await h.readAdmin<{ used: number }>("usage_counters", `select=used&org_id=eq.${orgA.id}&metric=eq.drafts`);
      expect(after.map((x) => x.used), "the counter is what the server wrote").toEqual([3]);
    }, T);

    it("a metric outside the three and a negative number are refused by the database", async () => {
      for (const [why, row] of [
        ["an unknown metric", { org_id: orgA.id, period: period(), metric: "pages", used: 1 }],
        ["a negative number", { org_id: orgA.id, period: "2026-01-01", metric: "drafts", used: -1 }],
      ] as const) {
        const r = await h.service("POST", "/usage_counters", row, "return=representation");
        expect(r.status, `${why} (HTTP ${r.status}: ${r.text.slice(0, 160)})`).toBe(400);
        expect(codeOf(r), why).toBe("23514");
      }
    }, T);
  });

  // =================================================================================================================
  describe("D. the task delete grant", () => {
    it("the server role may delete a LinkedIn task; anonymous and signed-in people read and write none", async () => {
      const company = await h.seed<{ id: string }>("companies", { org_id: orgA.id, name: "QA M6 RLS Ltd", domain_normalized: `m6rls-${h.runId.replace(/[^a-z0-9]/gi, "").toLowerCase()}.example`, country: "GB", source_of_record: "Own CRM export", collected_on: "2026-10-01", status: "RESEARCHED" });
      const contact = await h.seed<{ id: string }>("outreach_contacts", { org_id: orgA.id, company_id: company.id, name: "QA M6 Person", profile_url: `https://www.linkedin.com/in/m6rls${h.runId.replace(/[^a-z0-9]/gi, "").toLowerCase()}` });
      // a contact starts as not connected; a connect task needs a queued request on it
      await h.service("PATCH", `/outreach_contacts?org_id=eq.${orgA.id}&id=eq.${contact.id}`, { connection_state: "REQUEST_QUEUED", connection_changed_at: new Date().toISOString() }, "return=representation");
      const task = await h.seed<{ id: string }>("linkedin_tasks", { org_id: orgA.id, kind: "CONNECT", state: "QUEUED", company_id: company.id, contact_id: contact.id, queued_by: null });
      for (const [who, c] of [["Admin", adminA], ["Reviewer", reviewerA], ["Admin of another organization", adminB], ["anonymous", anon]] as const) {
        const sel = await c.rest("GET", `/linkedin_tasks?select=id&id=eq.${task.id}`);
        // a refused read (401 or 403: the table has no grant for signed-in roles) is "reads none" too, and stronger than an empty list
        const seenRows = Array.isArray(sel.json) ? (sel.json as unknown[]).length : 0;
        expect(seenRows, `${who} reads none of linkedin_tasks (HTTP ${sel.status})`).toBe(0);
        const del = await c.rest("DELETE", `/linkedin_tasks?id=eq.${task.id}`, undefined, "return=representation");
        expect(refusedOrEmpty(del), `${who} deletes nothing (HTTP ${del.status})`).toBe(true);
      }
      expect((await h.readAdmin("linkedin_tasks", `select=id&id=eq.${task.id}`)).length, "the task is still there").toBe(1);
      const gone = await h.service("DELETE", `/linkedin_tasks?org_id=eq.${orgA.id}&id=eq.${task.id}`);
      expect([200, 204], `the server role deletes a task (HTTP ${gone.status}: ${gone.text.slice(0, 200)}). Is ${MIGRATIONS} applied?`).toContain(gone.status);
      expect((await h.readAdmin("linkedin_tasks", `select=id&id=eq.${task.id}`)).length, "and it is gone").toBe(0);
    }, T);
  });
});

// =====================================================================================================================
describe.skipIf(!!skipCatalog)("Milestone 6: the catalog (read-only SELECTs through the Management API)", () => {
  it("the check constraint and the two indexes exist", async () => {
    const check = await catalogQuery<{ def: string }>("select pg_get_constraintdef(c.oid) as def from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace where n.nspname = 'public' and t.relname = 'organizations' and c.conname = 'organizations_cancel_chk'");
    expect(check, "organizations_cancel_chk exists").toHaveLength(1);
    expect(check[0]!.def.replace(/\s+/g, " "), "it ties the two dates together").toMatch(/cancelled_at IS NULL.*delete_after IS NULL/i);
    const idx = await catalogQuery<{ indexname: string }>("select indexname from pg_indexes where schemaname = 'public' and indexname in ('organizations_delete_after_idx', 'audit_events_org_id_idx')");
    expect(idx.map((r) => r.indexname).sort(), "both indexes").toEqual(["audit_events_org_id_idx", "organizations_delete_after_idx"]);
  }, T);

  it("the server role has select and insert on audit_events and nothing else; it may delete a LinkedIn task; the append-only triggers are enabled", async () => {
    const priv = async (table: string, p: string): Promise<boolean> => (await catalogQuery<{ ok: boolean }>(`select has_table_privilege('service_role', 'public.${table}', '${p}') as ok`))[0]?.ok === true;
    expect({ select: await priv("audit_events", "select"), insert: await priv("audit_events", "insert") }, "read and add").toEqual({ select: true, insert: true });
    expect({ update: await priv("audit_events", "update"), delete: await priv("audit_events", "delete"), truncate: await priv("audit_events", "truncate") }, "never change or remove").toEqual({ update: false, delete: false, truncate: false });
    expect(await priv("linkedin_tasks", "delete"), "the retention job may delete a finished task").toBe(true);
    for (const role of ["anon", "authenticated"]) {
      const r = (await catalogQuery<{ u: boolean; d: boolean }>(`select has_table_privilege('${role}', 'public.audit_events', 'update') as u, has_table_privilege('${role}', 'public.audit_events', 'delete') as d`))[0];
      expect({ role, update: r?.u, delete: r?.d }, `${role} cannot change the audit log`).toEqual({ role, update: false, delete: false });
    }
    const triggers = await catalogQuery<{ tgname: string; enabled: string }>("select t.tgname, t.tgenabled as enabled from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'audit_events' and not t.tgisinternal");
    expect(triggers.map((t) => t.tgname).sort(), "the two guards of 20261124030300").toEqual(expect.arrayContaining(["audit_events_no_truncate", "audit_events_no_update_delete"]));
    expect(triggers.every((t) => t.enabled === "O"), "every audit trigger is enabled").toBe(true);
  }, T);
});
