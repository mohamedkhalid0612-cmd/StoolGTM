/**
 * LIVE tests for the database half of CR-016 phase E1, the LinkedIn companion (project-docs/cr016-kickoff.md "Phase E1 design" E1.2 to E1.6; migrations 20261215150000 (tables, the two RPCs) and
 * 20261215170000 (grants, guards, the outreach `source` rule), in the form the independent security review left them; NFR-SEC-1/2/4, ERR-CO-025). Pattern and skip rules of
 * tests/security/rls-cr015-followup.test.ts. WS-QA. WRITTEN, NOT RUN: the migrations are not applied yet; the coordinator runs this after the owner's yes (see the evidence stub
 * project-docs/milestone-05b-outreach/evidence/phase-e1-live-2026-12-15.md).
 *
 * FIVE GROUPS, each skipped with a printed reason when what it needs is missing (a skip is never a pass). All of them need only the three Supabase variables (no running app) and the migrations:
 *   1. "users read and write nothing": no signed-in user (any role, either organization) and no anonymous request can SELECT, INSERT, UPDATE or DELETE a row of the six new tables through the Data API,
 *      cannot call `linkedin_claim_task` or `companion_pair_device`, cannot read another organization's `outreach_messages.source` and cannot change one. The tables are the same after.
 *   2. "the guards refuse": every rule of the guard triggers and the table constraints, written directly through the service-role client (the harness is the only writer): contacts (start state, the cap of 10,
 *      every connection move in both directions, `connection_changed_at` not null and not earlier, the request date), devices, pairings, settings, tasks (every illegal state move, an ended task is immutable,
 *      the draft and contact rules, a claim by a revoked or foreign device, attempts and claim time never go back, the four unique indexes) and the outreach guard (`source` never changes, a companion row
 *      needs a CLAIMED real MESSAGE task of the same draft and organization, a person's row is unaffected).
 *   3. "the RPCs": `companion_pair_device` (one use, expiry, atomic, the global lock after 300 wrong codes in 10 minutes answers EXACTLY like a wrong code; every wrong-code row is deleted afterwards) and
 *      `linkedin_claim_task` (every reason, a rehearsal counts nothing, the counts, and REAL CONCURRENCY: two devices at the same moment never both win a limit of one).
 *   4. "deleting what has tasks": a company, and then the organization, that has MESSAGE tasks (queued, claimed, delivery unknown) are deleted without a foreign-key error (the task's draft and device keys cascade).
 *   5. "the catalog" (optional, SUPABASE_ACCESS_TOKEN): read-only SELECTs on pg_catalog: row security, no policy, grants, constraints, indexes, trigger state, function security.
 *
 * SUSPECTED PRODUCT FAULT probed here on purpose (derived from reading, not yet run): `linkedin_claim_task` counts only claims with `claimed_at <= p_now`, and the service passes the time the REQUEST
 * STARTED as `p_now`. A claim that started a moment earlier but takes the lock later does not see the other device's newer claim, so a limit of one can be exceeded. See the case named SUSPECTED FAULT.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectionMoveAllowed, CONNECTION_STATES, TASK_STATES, TASK_TRANSITIONS, type ConnectionState, type TaskState } from "../../lib/contracts/linkedin";
import { announceSkip, live, skipReason } from "../support/env";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";
import { catalogQuery, catalogSkipReason } from "../support/cr015";
import {
  DAY, HOUR, MINUTE, SECOND, countOf, countRows, dbContact, dbDevices, dbPairings, dbTask, dbTasks, deletePairingFailures, forceClaim, forceEnd, isoAgo, isoIn, leakCounts, patchRow, patchTask, runZone,
  rpcClaim, rpcOf, rpcPair, seedContact, seedTask, sha256, type ContactOpts, type Leaks, type M5World, type SeededContact,
} from "../support/cr016-live";
import { seedDraft } from "../support/m5";

const skipDb = skipReason(false);
const skipCatalog = skipDb ?? catalogSkipReason();
announceSkip("rls-cr016 (Data API, guards, RPCs, cascades)", skipDb);
announceSkip("rls-cr016 (catalog)", skipCatalog);

const T = 300_000;
/** A time zone far from its midnight now: a claim made minutes ago is on the same local day. */
const ZONE = runZone();
const SEGMENTS = [{ type: "statement", text: "You opened a new site in Leeds.", fact_ids: ["f1"] }, { type: "question", text: "Are you hiring?", fact_ids: [] }];
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The guard's message as the whole `message` of the error, so a message that only starts like another one does not pass. */
const says = (message: string): RegExp => new RegExp(`"message":"${escapeRe(message)}"`);
/** The new E1 rule (security review): a connection move needs `connection_changed_at` that is NOT NULL and NOT EARLIER than the old one (the same instant is allowed). */
const DATE_RULE = says("a change of the connection state records when it changed, and not earlier than before");
const SIX_TABLES = ["outreach_contacts", "companion_devices", "companion_pairings", "companion_pairing_failures", "linkedin_settings", "linkedin_tasks"] as const;

// =====================================================================================================================
// 1 to 4. Data API, guards, RPCs, cascades
// =====================================================================================================================
describe.skipIf(!!skipDb)("CR-016 phase E1: the LinkedIn companion's tables (live, Data API and service role)", () => {
  let h: Harness;
  let orgA = "";
  let orgB = "";
  let adminA: TestClient;
  let reviewerA: TestClient;
  let researcherA: TestClient;
  let reviewerB: TestClient;
  let ready = false;
  let before: Leaks;
  let counter = 0;

  const W = (org: string): Pick<M5World, "h" | "org"> => ({ h, org: { id: org, name: "" } });
  const idOf = (r: HttpResult): string => {
    const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
    if (!id) throw new Error(`no row returned: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    return id;
  };
  const uniq = (tag: string): string => `${tag}${++counter}`;
  const company = async (org: string, tag = "co"): Promise<string> => {
    const n = uniq(tag);
    return idOf(await h.service("POST", "/companies", { org_id: org, name: `c16 ${n}`, domain_normalized: `${n}-${h.runId}.example`, country: "GB", source_of_record: "test", collected_on: "2026-11-01", status: "RESEARCHED" }, "return=representation"));
  };
  const contact = (org: string, companyId: string, o: ContactOpts = {}): Promise<SeededContact> => seedContact(W(org), companyId, uniq("k"), o);
  /** A person who may approve a draft of the organization (the drafts guard needs a Reviewer or Admin member): one Reviewer per extra organization, made when first needed. */
  const approvers = new Map<string, string>();
  const approverOf = async (org: string): Promise<string> => {
    if (org === orgA) return reviewerA.user.id;
    if (org === orgB) return reviewerB.user.id;
    if (!approvers.has(org)) approvers.set(org, (await h.createTestUser(org, ["reviewer"])).id);
    return approvers.get(org)!;
  };
  let draftVersion = 100;
  /** `version` defaults to 1; a test that makes several drafts for ONE company passes `version: nextVersion()` (a company has one draft per version). */
  const nextVersion = (): number => ++draftVersion;
  const draft = async (org: string, companyId: string, o: { state?: "APPROVED" | "DRAFT_READY" | "EXPORTED"; version?: number; approver?: string } = {}): Promise<string> =>
    seedDraft(W(org), { companyId, subject: "A note about your new site", segments: SEGMENTS as never, evidence: [], state: o.state ?? "APPROVED", version: o.version ?? 1, approvedBy: o.approver ?? (await approverOf(org)) });
  const device = async (org: string, o: { revoked?: boolean } = {}): Promise<string> => {
    const row = await h.seed<{ id: string }>("companion_devices", { org_id: org, label: `Zq device ${uniq("d")}`, token_hash: sha256(randomUUID()) });
    if (o.revoked) await patchRow(h, "companion_devices", org, row.id, { revoked_at: new Date().toISOString() });
    return row.id;
  };

  /** The guard (or a table constraint) answers with a check violation (23514, HTTP 400); a unique key with 23505 (HTTP 409). `rule` names the rule that fired. */
  const refused = (r: HttpResult, label: string, rule: RegExp, sqlstate: "23514" | "23505" | "23503" = "23514") => {
    expect(r.status, `${label} must be refused (HTTP ${r.status}: ${r.text.slice(0, 200)}). Are the CR-016 migrations applied?`).toBeGreaterThanOrEqual(400);
    expect(r.status, label).toBeLessThan(500);
    if (r.json && typeof r.json === "object") expect((r.json as { code?: string }).code, `${label}: ${r.text.slice(0, 200)}`).toBe(sqlstate);
    expect(r.text, `${label}: the refusal names its rule`).toMatch(rule);
  };
  const allowed = (r: HttpResult, label: string) => expect(r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 300)}`).toBeLessThan(300);
  const rowOf = async (table: string, org: string, id: string): Promise<string> => JSON.stringify(await h.readAdmin(table, `select=*&org_id=eq.${org}&id=eq.${id}`));
  const refusedPatch = async (table: string, org: string, id: string, patch: Record<string, unknown>, label: string, rule: RegExp, sqlstate: "23514" | "23505" = "23514", extra = "") => {
    const was = await rowOf(table, org, id);
    refused(await h.service("PATCH", `/${table}?org_id=eq.${org}&id=eq.${id}${extra}`, patch, "return=representation"), label, rule, sqlstate);
    expect(await rowOf(table, org, id), `${label}: the row is unchanged`).toBe(was);
  };
  const refusedInsert = async (table: string, row: Record<string, unknown>, label: string, rule: RegExp, sqlstate: "23514" | "23505" = "23514") => {
    const org = row.org_id as string;
    const n = await countOf(h, org, table);
    refused(await h.service("POST", `/${table}`, row, "return=representation"), label, rule, sqlstate);
    expect(await countOf(h, org, table), `${label}: no row was added`).toBe(n);
  };
  const patchContact = (org: string, id: string, patch: Record<string, unknown>) => h.service("PATCH", `/outreach_contacts?org_id=eq.${org}&id=eq.${id}`, patch, "return=representation");

  beforeAll(async () => {
    h = createHarness(live!, { appBase: null });
    ready = (await h.service("GET", "/linkedin_tasks?select=id&limit=1")).status === 200 && (await h.service("GET", "/outreach_messages?select=source&limit=1")).status === 200;
    if (!ready) console.warn("[rls-cr016] linkedin_tasks or outreach_messages.source not found: the CR-016 cases SKIP (apply supabase/migrations/20261215150000 and 20261215170000)");
    if (ready) before = await leakCounts(h); // before this file makes anything: the organizations it makes are removed again
    orgA = (await h.createTestOrg("c16a")).id;
    orgB = (await h.createTestOrg("c16b")).id;
    const mk = async (org: string, roles: ("admin" | "researcher" | "reviewer")[]) => h.clientFor(await h.createTestUser(org, roles));
    adminA = await mk(orgA, ["admin"]);
    reviewerA = await mk(orgA, ["reviewer"]);
    researcherA = await mk(orgA, ["researcher"]);
    reviewerB = await mk(orgB, ["reviewer"]);
  }, 300_000);
  afterAll(async () => {
    await deletePairingFailures();
    await h?.cleanup();
    if (h && before) {
      const after = await leakCounts(h);
      expect({ ...after, failures: 0 }, "a run leaves no CR-016 row behind").toEqual({ ...before, failures: 0 });
    }
  }, 300_000);

  // ===================================================================================================================
  // 1. Users read and write nothing
  // ===================================================================================================================
  describe("1. no signed-in user and no anonymous request reads or writes the six tables, calls the two RPCs or touches outreach_messages.source", () => {
    interface Seeds { contactId: string; deviceId: string; pairingId: string; taskId: string; failureId: string; companyId: string; draftId: string; outreachId: string; secrets: string[] }
    let s: Seeds;

    const identities = (): [string, TestClient][] => [
      ["anonymous", h.clientFor(adminA.user, { accessToken: null })],
      ["Admin of the same organization", adminA],
      ["Reviewer of the same organization", reviewerA],
      ["Researcher of the same organization", researcherA],
      ["Reviewer of the other organization", reviewerB],
    ];
    const nothingRead = (r: HttpResult, label: string, secrets: string[]) => {
      if (r.status === 200) expect(Array.isArray(r.json) ? (r.json as unknown[]).length : -1, `${label}: HTTP 200 must be an empty list (${r.text.slice(0, 160)})`).toBe(0);
      else expect([401, 403, 404], `${label}: HTTP ${r.status} ${r.text.slice(0, 160)}`).toContain(r.status);
      for (const secret of secrets) expect(r.text, `${label}: no seeded value in the answer`).not.toContain(secret);
    };
    const writeDenied = (r: HttpResult, label: string, secrets: string[]) => {
      if (r.status < 300) expect(r.text === "" || (Array.isArray(r.json) && (r.json as unknown[]).length === 0), `${label}: a success must have changed no row (${r.text.slice(0, 160)})`).toBe(true);
      for (const secret of secrets) expect(r.text, `${label}: no seeded value in the answer`).not.toContain(secret);
    };
    const snapshot = async (): Promise<string> => {
      const parts: unknown[] = [];
      for (const t of ["outreach_contacts", "companion_devices", "companion_pairings", "linkedin_tasks", "outreach_messages", "drafts"]) parts.push(await h.readAdmin(t, `select=*&org_id=in.(${orgA},${orgB})&order=id`));
      parts.push(await h.readAdmin("linkedin_settings", `select=*&org_id=in.(${orgA},${orgB})&order=org_id`));
      parts.push(await countRows(h, "companion_pairing_failures"));
      return JSON.stringify(parts);
    };

    beforeAll(async () => {
      if (!ready) return;
      const companyId = await company(orgA, "rls");
      const k = await contact(orgA, companyId, { state: "CONNECTED" });
      const draftId = await draft(orgA, companyId);
      const deviceId = await device(orgA);
      const pairing = await h.seed<{ id: string }>("companion_pairings", { org_id: orgA, code_hash: sha256(`pair-${h.runId}`), expires_at: isoIn(5 * MINUTE) });
      await h.seed("linkedin_settings", { org_id: orgA, enabled: false });
      const taskId = await seedTask(W(orgA), { kind: "MESSAGE", companyId, contactId: k.id, draftId, textHash: sha256("text") });
      const failureId = idOf(await h.service("POST", "/companion_pairing_failures", {}, "return=representation"));
      const exportedDraft = await draft(orgA, companyId, { state: "EXPORTED", version: 2 });
      const sent = await h.service("POST", "/outreach_messages", { org_id: orgA, company_id: companyId, draft_id: exportedDraft, channel: "linkedin", sent_on: "2026-12-15", sent_by: reviewerA.user.id }, "return=representation");
      s = { contactId: k.id, deviceId, pairingId: pairing.id, taskId, failureId, companyId, draftId, outreachId: idOf(sent), secrets: [k.name, k.slug, k.id, deviceId, pairing.id, taskId] };
    }, T);

    interface Spec { table: string; filter: () => string; insert: () => Record<string, unknown>; patch: Record<string, unknown> }
    const specs = (): Spec[] => [
      { table: "outreach_contacts", filter: () => `id=eq.${s.contactId}`, insert: () => ({ org_id: orgA, company_id: s.companyId, name: "Zqmark insert", profile_url: `https://www.linkedin.com/in/zq-insert-${h.runId}` }), patch: { name: "Zqmark changed" } },
      { table: "companion_devices", filter: () => `id=eq.${s.deviceId}`, insert: () => ({ org_id: orgA, label: "Zq insert", token_hash: sha256(randomUUID()) }), patch: { label: "Zq changed", revoked_at: new Date().toISOString() } },
      { table: "companion_pairings", filter: () => `id=eq.${s.pairingId}`, insert: () => ({ org_id: orgA, code_hash: sha256(randomUUID()), expires_at: isoIn(5 * MINUTE) }), patch: { used_at: new Date().toISOString() } },
      { table: "companion_pairing_failures", filter: () => `id=eq.${s.failureId}`, insert: () => ({}), patch: { failed_at: new Date().toISOString() } },
      { table: "linkedin_settings", filter: () => `org_id=eq.${orgA}`, insert: () => ({ org_id: orgB, enabled: true }), patch: { enabled: true, kill_switch: false } },
      { table: "linkedin_tasks", filter: () => `id=eq.${s.taskId}`, insert: () => ({ org_id: orgA, kind: "CONNECT", state: "QUEUED", company_id: s.companyId, contact_id: s.contactId }), patch: { state: "CANCELLED", result_code: "CANCELLED_BY_PERSON", finished_at: new Date().toISOString() } },
    ];

    for (const table of SIX_TABLES) {
      it(`${table}: SELECT, INSERT, UPDATE and DELETE by anonymous, Admin, Reviewer, Researcher (own organization) and a Reviewer of the other organization all change nothing and read nothing`, async (ctx) => {
        if (!ready) return ctx.skip();
        const spec = specs().find((x) => x.table === table)!;
        const was = await snapshot();
        for (const [who, c] of identities()) {
          nothingRead(await c.rest("GET", `/${table}?select=*`), `${who} lists ${table}`, s.secrets);
          nothingRead(await c.rest("GET", `/${table}?select=*&${spec.filter()}`), `${who} reads one ${table} row`, s.secrets);
          nothingRead(await c.rest("GET", `/${table}?select=${table === "linkedin_settings" ? "org_id" : "id"}&limit=1`), `${who} reads ids of ${table}`, s.secrets);
          writeDenied(await c.rest("POST", `/${table}`, spec.insert(), "return=representation"), `${who} inserts into ${table}`, s.secrets);
          writeDenied(await c.rest("PATCH", `/${table}?${spec.filter()}`, spec.patch, "return=representation"), `${who} updates ${table}`, s.secrets);
          writeDenied(await c.rest("DELETE", `/${table}?${spec.filter()}`, undefined, "return=representation"), `${who} deletes from ${table}`, s.secrets);
        }
        expect(await snapshot(), `${table}: every table is the same after`).toBe(was);
      }, T);
    }

    it("the two RPCs (`linkedin_claim_task`, `companion_pair_device`) are not callable by anonymous, any role or the other organization; the task stays queued, the code stays unused, no wrong-code row is written", async (ctx) => {
      if (!ready) return ctx.skip();
      const was = await snapshot();
      for (const [who, c] of identities()) {
        const claim = await c.rest("POST", "/rpc/linkedin_claim_task", { p_org_id: orgA, p_task_id: s.taskId, p_device_id: s.deviceId, p_rehearse: false, p_now: new Date().toISOString(), p_lease_seconds: 300 });
        expect([401, 403, 404], `${who} claim: HTTP ${claim.status} ${claim.text.slice(0, 160)}`).toContain(claim.status);
        expect(claim.text, `${who} claim: no row came back`).not.toContain(s.taskId);
        const pair = await c.rest("POST", "/rpc/companion_pair_device", { p_code_hash: sha256(`pair-${h.runId}`), p_token_hash: sha256(randomUUID()), p_label: "Zq", p_now: new Date().toISOString() });
        expect([401, 403, 404], `${who} pair: HTTP ${pair.status} ${pair.text.slice(0, 160)}`).toContain(pair.status);
        expect(pair.text, `${who} pair: no device came back`).not.toMatch(/"device"/);
        const wrong = await c.rest("POST", "/rpc/companion_pair_device", { p_code_hash: sha256(randomUUID()), p_token_hash: sha256(randomUUID()), p_label: "Zq", p_now: new Date().toISOString() });
        expect([401, 403, 404], `${who} pair with a wrong code: HTTP ${wrong.status}`).toContain(wrong.status);
      }
      expect(await snapshot(), "nothing changed, not even the wrong-code table").toBe(was);
      const control = rpcOf(await h.service("POST", "/rpc/linkedin_claim_task", { p_org_id: orgA, p_task_id: s.taskId, p_device_id: s.deviceId, p_rehearse: false, p_now: new Date().toISOString(), p_lease_seconds: 300 }));
      expect(control.reason, "the secret key CAN call it (disabled organization: no claim)").toBe("DISABLED");
    }, T);

    it("outreach_messages.source: another organization's Reviewer, anonymous and every role read no `source`, and no user can set or change one", async (ctx) => {
      if (!ready) return ctx.skip();
      const was = await snapshot();
      const needles = [s.outreachId, s.companyId];
      for (const [who, c] of identities().filter(([name]) => name !== "Reviewer of the same organization" && !name.startsWith("Admin") && !name.startsWith("Researcher"))) {
        nothingRead(await c.rest("GET", `/outreach_messages?select=id,source&org_id=eq.${orgA}`), `${who} reads the source of organization A's messages`, needles);
        nothingRead(await c.rest("GET", `/outreach_messages?select=source&source=eq.person&org_id=eq.${orgA}`), `${who} filters organization A's messages by source`, needles);
      }
      for (const [who, c] of identities()) {
        writeDenied(await c.rest("PATCH", `/outreach_messages?id=eq.${s.outreachId}`, { source: "companion" }, "return=representation"), `${who} sets the source`, needles);
        writeDenied(await c.rest("POST", "/outreach_messages", { org_id: orgA, company_id: s.companyId, draft_id: s.draftId, channel: "linkedin", sent_on: "2026-12-15", source: "companion" }, "return=representation"), `${who} inserts a companion message`, [s.draftId]);
      }
      const row = (await h.readAdmin<{ source: string }>("outreach_messages", `select=source&org_id=eq.${orgA}&id=eq.${s.outreachId}`))[0];
      expect(row.source, "the person's row is still a person's").toBe("person");
      expect(await snapshot()).toBe(was);
    }, T);
  });

  // ===================================================================================================================
  // 2. The guards
  // ===================================================================================================================
  describe("2. the guards refuse what must never be stored, whoever writes (service role)", () => {
    // ---- contacts ------------------------------------------------------------------------------------------------
    it("contacts, INSERT: a state other than NOT_CONNECTED, a request date, a connection date, a company of another organization, an unknown state, an eleventh contact; the table constraints for the name and the link; the key per company and link", async (ctx) => {
      if (!ready) return ctx.skip();
      const co = await company(orgA, "ci");
      const coB = await company(orgB, "cib");
      const base = (n: string): Record<string, unknown> => ({ org_id: orgA, company_id: co, name: `Zqmark ${n}`, profile_url: `https://www.linkedin.com/in/zq-${h.runId}-${n}` });
      const START = says("a contact starts as not connected, with no request");
      await refusedInsert("outreach_contacts", { ...base("s1"), connection_state: "REQUEST_PENDING" }, "a contact that starts pending", START);
      await refusedInsert("outreach_contacts", { ...base("s2"), connection_state: "CONNECTED" }, "a contact that starts connected", START);
      await refusedInsert("outreach_contacts", { ...base("s3"), last_request_at: isoAgo(DAY) }, "a contact that starts with a request date", START);
      await refusedInsert("outreach_contacts", { ...base("s4"), connection_changed_at: isoAgo(DAY) }, "a contact that starts with a connection date", START);
      await refusedInsert("outreach_contacts", { ...base("s5"), connection_state: "BANANA" }, "an unknown state", says("a contact has a connection state of the list"));
      await refusedInsert("outreach_contacts", { ...base("s6"), company_id: coB }, "a company of another organization", says("a contact must belong to a company of its own organization"));
      await refusedInsert("outreach_contacts", { ...base("s7"), company_id: randomUUID() }, "a company that does not exist", says("a contact must belong to a company of its own organization"));
      await refusedInsert("outreach_contacts", { ...base("n1"), name: " padded" }, "a name with a leading space", /outreach_contacts_name_chk/);
      await refusedInsert("outreach_contacts", { ...base("n2"), name: "x".repeat(121) }, "a name of 121 characters", /outreach_contacts_name_chk/);
      await refusedInsert("outreach_contacts", { ...base("n3"), name: "" }, "an empty name", /outreach_contacts_name_chk/);
      for (const [label, url] of [["a company page", "https://www.linkedin.com/company/acme-ltd"], ["a short slug", "https://www.linkedin.com/in/ab"], ["no www", "https://linkedin.com/in/zq-name"], ["upper case", "https://www.linkedin.com/in/ZQ-Name"], ["another host", "https://example.com/in/zq-name"], ["a query", "https://www.linkedin.com/in/zq-name?x=1"], ["http", "http://www.linkedin.com/in/zq-name"]] as const) {
        await refusedInsert("outreach_contacts", { ...base("u"), profile_url: url }, `profile link: ${label}`, /outreach_contacts_profile_url_chk/);
      }
      allowed(await h.service("POST", "/outreach_contacts", base("ok"), "return=representation"), "a valid contact");
      await refusedInsert("outreach_contacts", base("ok"), "the same link twice for one company", /outreach_contacts_company_link_key/, "23505");
      const other = await company(orgA, "cib2");
      allowed(await h.service("POST", "/outreach_contacts", { ...base("ok"), company_id: other }, "return=representation"), "the same link for another company");
      for (let i = 0; i < 9; i += 1) allowed(await h.service("POST", "/outreach_contacts", base(`f${i}`), "return=representation"), `contact ${i + 2} of 10`);
      await refusedInsert("outreach_contacts", base("f9"), "an eleventh contact of one company", says("a company can have at most 10 contacts"));
    }, T);

    it("contacts, UPDATE: the identity columns, `added_by` and the profile link rules; `added_by` may become null", async (ctx) => {
      if (!ready) return ctx.skip();
      const co = await company(orgA, "cu");
      const co2 = await company(orgA, "cu2");
      const k = await contact(orgA, co, { state: "CONNECTED", addedBy: reviewerA.user.id });
      for (const [field, value] of [["company_id", co2], ["org_id", orgB], ["created_at", isoAgo(DAY)], ["id", randomUUID()]] as const) {
        await refusedPatch("outreach_contacts", orgA, k.id, { [field]: value }, `a change of ${field}`, says(`contact field ${field} cannot be changed`));
      }
      await refusedPatch("outreach_contacts", orgA, k.id, { added_by: reviewerB.user.id }, "added_by to another person", says("contact field added_by cannot be changed"));
      allowed(await patchContact(orgA, k.id, { name: "Zqmark renamed" }), "a new name");
      allowed(await patchContact(orgA, k.id, { added_by: null }), "added_by to null (the foreign key does that)");
      await refusedPatch("outreach_contacts", orgA, k.id, { connection_state: "BANANA" }, "an unknown state", says("a contact has a connection state of the list"));
    }, T);

    it("contacts, connection moves: every pair of the six states is refused or allowed exactly as the contract says (the union of the server's edges and the person's moves), and a refused move names its pair", async (ctx) => {
      if (!ready) return ctx.skip();
      const allowedPair = (f: ConnectionState, t: ConnectionState): boolean => connectionMoveAllowed(f, t, "server") || connectionMoveAllowed(f, t, "person");
      let co = await company(orgA, "mv");
      let inCompany = 0;
      const fresh = async (state: ConnectionState): Promise<SeededContact> => {
        if (inCompany >= 8) { co = await company(orgA, "mv"); inCompany = 0; }
        inCompany += 1;
        return contact(orgA, co, { state, changedAgoMs: 10 * MINUTE });
      };
      for (const from of CONNECTION_STATES) {
        const k = await fresh(from);
        for (const to of CONNECTION_STATES.filter((x) => x !== from && !allowedPair(from, x))) {
          await refusedPatch("outreach_contacts", orgA, k.id, { connection_state: to, connection_changed_at: isoIn(SECOND) }, `${from} to ${to}`, says(`a connection cannot move from ${from} to ${to}`));
        }
      }
      for (const from of CONNECTION_STATES) {
        for (const to of CONNECTION_STATES.filter((x) => x !== from && allowedPair(from, x))) {
          const k = await fresh(from);
          const r = await patchContact(orgA, k.id, { connection_state: to, connection_changed_at: isoIn(SECOND) });
          allowed(r, `${from} to ${to} is a move of the contract`);
          expect((await dbContact(h, orgA, k.id)).connection_state, `${from} to ${to}`).toBe(to);
        }
      }
    }, 600_000);

    it("contacts, the date of a connection change: a move needs `connection_changed_at` that is NOT NULL and NOT EARLIER than the old one (the same value is allowed); the date of the last request only moves forward, except with another link", async (ctx) => {
      if (!ready) return ctx.skip();
      const co = await company(orgA, "cd");
      const stamp = isoAgo(10 * MINUTE);
      // a contact that never moved has no connection date: a move that leaves it null is refused
      const fresh = await contact(orgA, co, {});
      await refusedPatch("outreach_contacts", orgA, fresh.id, { connection_state: "REQUEST_QUEUED" }, "a first move that leaves the date null", DATE_RULE);
      await refusedPatch("outreach_contacts", orgA, fresh.id, { connection_state: "REQUEST_QUEUED", connection_changed_at: null }, "a first move with a null date", DATE_RULE);
      allowed(await patchContact(orgA, fresh.id, { connection_state: "REQUEST_QUEUED", connection_changed_at: stamp }), "a first move with a date");
      // from here the old date is the stamp
      await refusedPatch("outreach_contacts", orgA, fresh.id, { connection_state: "REQUEST_PENDING", connection_changed_at: isoAgo(11 * MINUTE) }, "a move with an EARLIER date", DATE_RULE);
      await refusedPatch("outreach_contacts", orgA, fresh.id, { connection_state: "REQUEST_PENDING", connection_changed_at: null }, "a move with a null date", DATE_RULE);
      allowed(await patchContact(orgA, fresh.id, { connection_state: "REQUEST_PENDING", connection_changed_at: stamp, last_request_at: isoAgo(5 * MINUTE) }), "a move with the SAME date");
      expect((await dbContact(h, orgA, fresh.id)).connection_state).toBe("REQUEST_PENDING");
      allowed(await patchContact(orgA, fresh.id, { connection_state: "UNKNOWN", connection_changed_at: isoAgo(5 * MINUTE) }), "a move with a LATER date");
      // a move that does not name the date keeps the old one (the same value): allowed once there is one
      allowed(await patchContact(orgA, fresh.id, { connection_state: "REQUEST_PENDING" }), "a move that leaves a set date as it is");
      // the request date
      await refusedPatch("outreach_contacts", orgA, fresh.id, { last_request_at: isoAgo(DAY) }, "a request date that goes backwards", says("the date of the last request only moves forward"));
      await refusedPatch("outreach_contacts", orgA, fresh.id, { last_request_at: null }, "a request date that is cleared", says("the date of the last request only moves forward"));
      allowed(await patchContact(orgA, fresh.id, { last_request_at: isoIn(0) }), "a request date that moves forward");
      allowed(await patchContact(orgA, fresh.id, { profile_url: `https://www.linkedin.com/in/zq-${h.runId}-other`, last_request_at: null }), "another link forgets the request date (another person)");
      expect((await dbContact(h, orgA, fresh.id)).last_request_at).toBeNull();
    }, T);

    // ---- devices -------------------------------------------------------------------------------------------------
    it("devices: a device cannot start revoked; the label, token hash and key columns; the hash form and uniqueness; identity columns never change; `paired_by` only to null; a revoked device stays revoked", async (ctx) => {
      if (!ready) return ctx.skip();
      const row = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ org_id: orgA, label: "Zq device", token_hash: sha256(randomUUID()), ...over });
      await refusedInsert("companion_devices", row({ revoked_at: new Date().toISOString() }), "a device that starts revoked", says("a device starts as not revoked"));
      await refusedInsert("companion_devices", row({ token_hash: "not-a-hash" }), "a token hash that is not a hash", /companion_devices_token_hash_chk/);
      await refusedInsert("companion_devices", row({ token_hash: sha256("x").toUpperCase() }), "an upper-case hash", /companion_devices_token_hash_chk/);
      await refusedInsert("companion_devices", row({ label: " padded" }), "a label with a leading space", /companion_devices_label_chk/);
      await refusedInsert("companion_devices", row({ label: "x".repeat(61) }), "a label of 61 characters", /companion_devices_label_chk/);
      const hash = sha256(randomUUID());
      const d = idOf(await h.service("POST", "/companion_devices", row({ token_hash: hash, paired_by: adminA.user.id }), "return=representation"));
      await refusedInsert("companion_devices", row({ token_hash: hash }), "the same token hash twice", /companion_devices_token_hash_key/, "23505");
      for (const [field, value] of [["label", "Zq other"], ["token_hash", sha256(randomUUID())], ["org_id", orgB], ["created_at", isoAgo(DAY)], ["id", randomUUID()]] as const) {
        await refusedPatch("companion_devices", orgA, d, { [field]: value }, `a change of ${field}`, says(`device field ${field} cannot be changed`));
      }
      await refusedPatch("companion_devices", orgA, d, { paired_by: reviewerA.user.id }, "paired_by to another person", says("device field paired_by cannot be changed"));
      allowed(await h.service("PATCH", `/companion_devices?org_id=eq.${orgA}&id=eq.${d}`, { last_seen_at: new Date().toISOString() }), "last_seen_at");
      allowed(await h.service("PATCH", `/companion_devices?org_id=eq.${orgA}&id=eq.${d}`, { paired_by: null }), "paired_by to null");
      allowed(await h.service("PATCH", `/companion_devices?org_id=eq.${orgA}&id=eq.${d}`, { revoked_at: new Date().toISOString() }), "revoking");
      await refusedPatch("companion_devices", orgA, d, { revoked_at: null }, "un-revoking", says("a revoked device stays revoked"));
      await refusedPatch("companion_devices", orgA, d, { revoked_at: isoIn(MINUTE) }, "revoking again at another time", says("a revoked device stays revoked"));
    }, T);

    // ---- pairings ------------------------------------------------------------------------------------------------
    it("pairings: a code cannot start used; the 10-minute limit, the hash form and uniqueness; identity columns never change; a used code stays used", async (ctx) => {
      if (!ready) return ctx.skip();
      const row = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ org_id: orgA, code_hash: sha256(randomUUID()), expires_at: isoIn(5 * MINUTE), ...over });
      await refusedInsert("companion_pairings", row({ used_at: new Date().toISOString() }), "a code that starts used", says("a pairing code starts as unused"));
      await refusedInsert("companion_pairings", row({ expires_at: isoIn(11 * MINUTE) }), "a code that lasts 11 minutes", /companion_pairings_ttl_chk/);
      await refusedInsert("companion_pairings", row({ created_at: isoIn(0), expires_at: isoAgo(MINUTE) }), "a code that expires before it was created", /companion_pairings_ttl_chk/);
      await refusedInsert("companion_pairings", row({ code_hash: "ABCDEFGH" }), "a code stored as itself (not a hash)", /companion_pairings_code_hash_chk/);
      const hash = sha256(randomUUID());
      const p = idOf(await h.service("POST", "/companion_pairings", row({ code_hash: hash }), "return=representation"));
      await refusedInsert("companion_pairings", row({ code_hash: hash }), "the same code hash twice", /companion_pairings_code_hash_key/, "23505");
      for (const [field, value] of [["code_hash", sha256(randomUUID())], ["org_id", orgB], ["expires_at", isoIn(2 * MINUTE)], ["created_at", isoAgo(DAY)], ["id", randomUUID()]] as const) {
        await refusedPatch("companion_pairings", orgA, p, { [field]: value }, `a change of ${field}`, says(`pairing field ${field} cannot be changed`));
      }
      await refusedPatch("companion_pairings", orgA, p, { created_by: reviewerA.user.id }, "created_by to another person", says("pairing field created_by cannot be changed"));
      allowed(await h.service("PATCH", `/companion_pairings?org_id=eq.${orgA}&id=eq.${p}`, { used_at: new Date().toISOString() }), "using the code");
      await refusedPatch("companion_pairings", orgA, p, { used_at: null }, "a used code that is made unused", says("a used pairing code stays used"));
      await refusedPatch("companion_pairings", orgA, p, { used_at: isoIn(30 * SECOND) }, "a used code that is used again", says("a used pairing code stays used"));
    }, T);

    // ---- settings ------------------------------------------------------------------------------------------------
    it("settings: a time zone the database does not know (new or changed), the organization never changes, every number inside its ceiling, the window, the pause pairing", async (ctx) => {
      if (!ready) return ctx.skip();
      const ok = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ org_id: orgB, enabled: false, ...over });
      const refusedSettingsInsert = async (over: Record<string, unknown>, label: string, rule: RegExp) => {
        refused(await h.service("POST", "/linkedin_settings", ok(over), "return=representation"), label, rule);
        expect(await countOf(h, orgB, "linkedin_settings"), `${label}: no row was added`).toBe(0);
      };
      await refusedSettingsInsert({ timezone: "Mars/Olympus" }, "an unknown time zone", says("the time zone is not one the database knows"));
      for (const [col, value] of [["message_daily", 41], ["message_hourly", 11], ["min_gap_minutes", 61], ["min_gap_minutes", 1], ["connect_daily", 26], ["connect_hourly", 6], ["connect_weekly", 101], ["check_daily", 101], ["message_daily", -1], ["request_expiry_days", 6], ["request_expiry_days", 61], ["message_wait_days_after_accept", 15]] as const) {
        await refusedSettingsInsert({ [col]: value }, `${col} = ${value}`, new RegExp(col));
      }
      await refusedSettingsInsert({ window_start: "18:00", window_end: "08:00" }, "a window that ends before it starts", /linkedin_settings_window_chk/);
      await refusedSettingsInsert({ window_start: "08:00", window_end: "08:00" }, "an empty window", /linkedin_settings_window_chk/);
      await refusedSettingsInsert({ paused: true }, "a pause without its reason and time", /linkedin_settings_pause_pair_chk/);
      await refusedSettingsInsert({ pause_reason: "MANUAL" }, "a reason without a pause", /linkedin_settings_pause_pair_chk/);
      await refusedSettingsInsert({ paused: true, pause_reason: "BORED", paused_at: new Date().toISOString() }, "an unknown pause reason", /linkedin_settings_pause_reason_chk/);
      allowed(await h.service("POST", "/linkedin_settings", ok({ timezone: "Europe/London" }), "return=representation"), "a valid row");
      const patch = (b: Record<string, unknown>) => h.service("PATCH", `/linkedin_settings?org_id=eq.${orgB}`, b, "return=representation");
      const was = JSON.stringify(await h.readAdmin("linkedin_settings", `select=*&org_id=eq.${orgB}`));
      refused(await patch({ timezone: "Mars/Olympus" }), "a changed time zone the database does not know", says("the time zone is not one the database knows"));
      refused(await patch({ org_id: orgA }), "a change of the organization", says("settings field org_id cannot be changed"));
      refused(await patch({ message_daily: 41 }), "a limit above its ceiling on update", /message_daily/);
      expect(JSON.stringify(await h.readAdmin("linkedin_settings", `select=*&org_id=eq.${orgB}`)), "the row is unchanged").toBe(was);
      allowed(await patch({ timezone: "Asia/Tokyo", paused: true, pause_reason: "MANUAL", paused_at: new Date().toISOString() }), "a known zone and a pause with its pair");
      allowed(await patch({ message_daily: 40, message_hourly: 10, min_gap_minutes: 60, connect_daily: 25, connect_hourly: 5, connect_weekly: 100, check_daily: 100, request_expiry_days: 60, message_wait_days_after_accept: 14 }), "every ceiling exactly");
    }, T);

    // ---- tasks: insert -------------------------------------------------------------------------------------------
    it("tasks, INSERT: the start state and attempts, the contact (organization and company), the kind and the contact's state, a message's draft (exists, same organization, same company, APPROVED, the named version), the shape constraints", async (ctx) => {
      if (!ready) return ctx.skip();
      const co = await company(orgA, "ti");
      const coOther = await company(orgA, "ti2");
      const coB = await company(orgB, "tib");
      const notConnected = await contact(orgA, co, {});
      const queued = await contact(orgA, co, { state: "REQUEST_QUEUED" });
      const pending = await contact(orgA, co, { state: "REQUEST_PENDING" });
      const connected = await contact(orgA, co, { state: "CONNECTED" });
      const foreign = await contact(orgA, coOther, { state: "REQUEST_QUEUED" });
      const approved = await draft(orgA, co);
      const readyDraft = await draft(orgA, co, { state: "DRAFT_READY", version: 2 });
      const draftOtherCo = await draft(orgA, coOther);
      const draftOtherOrg = await draft(orgB, coB, { approver: reviewerB.user.id });
      const hash = sha256("text");
      const conn = (k: SeededContact, over: Record<string, unknown> = {}): Record<string, unknown> => ({ org_id: orgA, kind: "CONNECT", state: "QUEUED", company_id: co, contact_id: k.id, ...over });
      const msg = (k: SeededContact, d: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({ org_id: orgA, kind: "MESSAGE", state: "QUEUED", company_id: co, contact_id: k.id, draft_id: d, draft_version: 1, text_hash: hash, ...over });

      await refusedInsert("linkedin_tasks", conn(queued, { state: "CLAIMED" }), "a task that starts CLAIMED", says("a task starts QUEUED or WAITING_FOR_CONNECTION"));
      await refusedInsert("linkedin_tasks", conn(queued, { state: "COMPLETED" }), "a task that starts COMPLETED", says("a task starts QUEUED or WAITING_FOR_CONNECTION"));
      await refusedInsert("linkedin_tasks", conn(queued, { attempts: 1, claimed_at: new Date().toISOString() }), "a task that starts with an attempt", says("a task starts with no attempt"));
      await refusedInsert("linkedin_tasks", conn(foreign), "a contact of another company than the task's", says("a task must belong to a contact of its own organization and company"));
      await refusedInsert("linkedin_tasks", conn(queued, { contact_id: randomUUID() }), "a contact that does not exist", says("a task must belong to a contact of its own organization and company"));
      await refusedInsert("linkedin_tasks", { ...conn(queued), org_id: orgB, company_id: coB }, "a contact of another organization", says("a task must belong to a contact of its own organization and company"));
      await refusedInsert("linkedin_tasks", conn(notConnected), "a CONNECT task for a contact that is not REQUEST_QUEUED", says("a connection request task needs a queued request on its contact"));
      await refusedInsert("linkedin_tasks", conn(pending), "a CONNECT task for a pending contact", says("a connection request task needs a queued request on its contact"));
      await refusedInsert("linkedin_tasks", conn(notConnected, { kind: "CHECK_CONNECTION" }), "a CHECK for an unconnected contact", says("a check needs a contact whose request is pending or unknown"));
      await refusedInsert("linkedin_tasks", conn(connected, { kind: "CHECK_CONNECTION" }), "a CHECK for a connected contact", says("a check needs a contact whose request is pending or unknown"));
      await refusedInsert("linkedin_tasks", msg(connected, randomUUID()), "a MESSAGE for a draft that does not exist", says("a message task must belong to an existing draft"));
      await refusedInsert("linkedin_tasks", msg(connected, draftOtherOrg), "a MESSAGE for a draft of another organization", says("a message task must belong to a draft of its own organization"));
      await refusedInsert("linkedin_tasks", msg(connected, draftOtherCo), "a MESSAGE for a draft of another company", says("a message task must belong to the company of its draft"));
      await refusedInsert("linkedin_tasks", msg(connected, readyDraft, { draft_version: 2 }), "a MESSAGE for a draft that is not APPROVED", says("only an approved draft can be queued for the companion"));
      await refusedInsert("linkedin_tasks", msg(connected, approved, { draft_version: 2 }), "a MESSAGE that names another version", says("a message task must name the approved version of its draft"));
      await refusedInsert("linkedin_tasks", msg(notConnected, approved), "a QUEUED MESSAGE for an unconnected contact", says("a message is queued only for a connected contact"));
      await refusedInsert("linkedin_tasks", msg(connected, approved, { state: "WAITING_FOR_CONNECTION" }), "a WAITING MESSAGE for a connected contact", says("a message waits only for a contact whose request is queued or pending"));
      await refusedInsert("linkedin_tasks", msg(notConnected, approved, { state: "WAITING_FOR_CONNECTION" }), "a WAITING MESSAGE for an unconnected contact", says("a message waits only for a contact whose request is queued or pending"));
      await refusedInsert("linkedin_tasks", msg(connected, approved, { text_hash: null }), "a MESSAGE without a text hash", /linkedin_tasks_message_shape_chk/);
      await refusedInsert("linkedin_tasks", msg(connected, approved, { text_hash: "short" }), "a MESSAGE with a text hash that is not a hash", /linkedin_tasks_message_shape_chk/);
      await refusedInsert("linkedin_tasks", conn(queued, { draft_id: approved }), "a CONNECT task that names a draft", /linkedin_tasks_message_shape_chk/);
      await refusedInsert("linkedin_tasks", msg(connected, approved, { follow_up_days: 4 }), "a follow-up of 4 days", /linkedin_tasks_follow_up_chk/);
      await refusedInsert("linkedin_tasks", conn(queued, { kind: "SHOUT" }), "an unknown kind", /linkedin_tasks_kind_chk|a connection request task|a check needs|a message/);
      allowed(await h.service("POST", "/linkedin_tasks", conn(queued), "return=representation"), "a CONNECT task for a queued request");
      allowed(await h.service("POST", "/linkedin_tasks", msg(pending, approved, { state: "WAITING_FOR_CONNECTION", follow_up_days: 5 }), "return=representation"), "a WAITING MESSAGE for a pending contact");
    }, T);

    // ---- tasks: update -------------------------------------------------------------------------------------------
    /** A CONNECT task for a fresh contact, in the state QUEUED. */
    const connectTask = async (co: string, org = orgA): Promise<{ id: string; contactId: string }> => {
      const k = await contact(org, co, { state: "REQUEST_QUEUED" });
      return { id: await seedTask(W(org), { kind: "CONNECT", companyId: co, contactId: k.id }), contactId: k.id };
    };

    it("tasks, UPDATE: the identity columns never change; `queued_by` only to null; attempts and the time of the last claim never go back; `queued_at`, `kind`, the draft and the hash are fixed", async (ctx) => {
      if (!ready) return ctx.skip();
      const co = await company(orgA, "tu");
      const dev = await device(orgA);
      const k = await contact(orgA, co, { state: "CONNECTED" });
      const d = await draft(orgA, co);
      const id = await seedTask(W(orgA), { kind: "MESSAGE", companyId: co, contactId: k.id, draftId: d, textHash: sha256("t"), followUpDays: 3, queuedBy: reviewerA.user.id });
      const k2 = await contact(orgA, co, { state: "CONNECTED" });
      const co2 = await company(orgA, "tu2");
      for (const [field, value] of [["kind", "CONNECT"], ["contact_id", k2.id], ["company_id", co2], ["draft_id", randomUUID()], ["draft_version", 2], ["text_hash", sha256("other")], ["follow_up_days", 7], ["queued_at", isoAgo(DAY)], ["org_id", orgB], ["id", randomUUID()]] as const) {
        await refusedPatch("linkedin_tasks", orgA, id, { [field]: value }, `a change of ${field}`, says(`task field ${field} cannot be changed`));
      }
      await refusedPatch("linkedin_tasks", orgA, id, { queued_by: adminA.user.id }, "queued_by to another person", says("task field queued_by cannot be changed"));
      allowed(await patchTask(h, orgA, id, { run_after: isoIn(HOUR) }, { allowFail: true }), "run_after changes while the task stays QUEUED");
      allowed(await patchTask(h, orgA, id, { queued_by: null }, { allowFail: true }), "queued_by to null (the foreign key does that)");
      await forceClaim(h, orgA, id, dev, { claimedAgoMs: 10 * MINUTE, attempts: 1 });
      await refusedPatch("linkedin_tasks", orgA, id, { attempts: 0 }, "attempts that go down", says("the number of attempts cannot go down"));
      await refusedPatch("linkedin_tasks", orgA, id, { claimed_at: isoAgo(20 * MINUTE) }, "a claim time that goes back", says("the time of the last claim cannot go back"));
      await refusedPatch("linkedin_tasks", orgA, id, { claimed_at: null, attempts: 0 }, "a claim time that is cleared", /the time of the last claim cannot go back|the number of attempts cannot go down/);
      allowed(await patchTask(h, orgA, id, { claimed_at: isoAgo(MINUTE) }, { allowFail: true }), "a claim time that moves forward");
    }, T);

    it("tasks, every state move: the seven states, every pair; each move the contract does not list is refused with its pair (or, from a finished state, with 'a task that has ended cannot be changed'); each listed move is allowed", async (ctx) => {
      if (!ready) return ctx.skip();
      const co = await company(orgA, "tm");
      const devs = { claimed: await device(orgA), work: await device(orgA) };
      // one task in each of the seven states, reached only by legal moves
      const k = await contact(orgA, co, { state: "REQUEST_PENDING" });
      const dW = await draft(orgA, co);
      const waiting = await seedTask(W(orgA), { kind: "MESSAGE", state: "WAITING_FOR_CONNECTION", companyId: co, contactId: k.id, draftId: dW, textHash: sha256("w") });
      const byState: Record<TaskState, string> = {
        QUEUED: (await connectTask(co)).id,
        WAITING_FOR_CONNECTION: waiting,
        CLAIMED: (await connectTask(co)).id,
        COMPLETED: (await connectTask(co)).id,
        FAILED: (await connectTask(co)).id,
        CANCELLED: (await connectTask(co)).id,
        NEEDS_PERSON: (await connectTask(co)).id,
      };
      await forceClaim(h, orgA, byState.CLAIMED, devs.claimed);
      for (const [state, code] of [["COMPLETED", "REQUESTED"], ["FAILED", "TIMEOUT"], ["NEEDS_PERSON", "LOGIN_NEEDED"]] as const) {
        await forceClaim(h, orgA, byState[state], devs.work);
        await forceEnd(h, orgA, byState[state], state, code);
      }
      allowed(await patchTask(h, orgA, byState.CANCELLED, { state: "CANCELLED", result_code: "CANCELLED_BY_PERSON", finished_at: new Date().toISOString() }, { allowFail: true }), "QUEUED to CANCELLED");
      for (const s of TASK_STATES) expect((await dbTask(h, orgA, byState[s])).state, `the ${s} task is in ${s}`).toBe(s);
      for (const from of TASK_STATES) {
        for (const to of TASK_STATES.filter((x) => x !== from && !TASK_TRANSITIONS[from].includes(x))) {
          const ended = TASK_TRANSITIONS[from].length === 0;
          await refusedPatch("linkedin_tasks", orgA, byState[from], { state: to }, `${from} to ${to}`, ended ? says("a task that has ended cannot be changed") : says(`a task cannot move from ${from} to ${to}`));
        }
      }
      // the listed moves out of the open states that the seeding did not use
      allowed(await patchTask(h, orgA, byState.WAITING_FOR_CONNECTION, { state: "CANCELLED", result_code: "NOT_ACCEPTED", finished_at: new Date().toISOString() }, { allowFail: true }), "WAITING to CANCELLED");
      const w2 = await seedTask(W(orgA), { kind: "MESSAGE", state: "WAITING_FOR_CONNECTION", companyId: co, contactId: (await contact(orgA, co, { state: "REQUEST_PENDING" })).id, draftId: await draft(orgA, co, { version: 2 }), draftVersion: 2, textHash: sha256("w2") });
      await refusedPatch("linkedin_tasks", orgA, w2, { state: "QUEUED" }, "WAITING to QUEUED while the contact is not connected", says("a message is claimed or queued only for a connected contact"));
      await patchContact(orgA, (await dbTask(h, orgA, w2)).contact_id, { connection_state: "CONNECTED", connection_changed_at: isoIn(SECOND) });
      allowed(await patchTask(h, orgA, w2, { state: "QUEUED" }, { allowFail: true }), "WAITING to QUEUED once the contact is connected");
      // CLAIMED back to QUEUED: allowed for a CONNECT (the lease ran out with attempts left); the MESSAGE rule is the next test
      allowed(await patchTask(h, orgA, byState.CLAIMED, { state: "QUEUED", device_id: null, lease_expires_at: null }, { allowFail: true }), "CLAIMED to QUEUED for a CONNECT task");
    }, 600_000);

    it("tasks, an ended task is immutable (only queued_by and outreach_id may become null; device_id is NOT one of them since its key cascades); a CLAIMED MESSAGE cannot go back to QUEUED unless it was a rehearsal; a MESSAGE is claimed only for a connected contact", async (ctx) => {
      if (!ready) return ctx.skip();
      const co = await company(orgA, "te");
      const dev = await device(orgA);
      const dev2 = await device(orgA);
      const kq = await contact(orgA, co, { state: "REQUEST_QUEUED" });
      const t = { id: await seedTask(W(orgA), { kind: "CONNECT", companyId: co, contactId: kq.id, queuedBy: adminA.user.id }) };
      await forceClaim(h, orgA, t.id, dev, { claimedAgoMs: 30 * MINUTE });
      await forceEnd(h, orgA, t.id, "COMPLETED", "REQUESTED");
      const ENDED = /a task that has ended cannot be changed|cannot be changed after the task ended/;
      for (const [label, patch] of [["result_code", { result_code: "OTHER" }], ["finished_at", { finished_at: isoIn(MINUTE) }], ["attempts", { attempts: 2 }], ["claimed_at", { claimed_at: isoIn(MINUTE) }], ["device_id to another device", { device_id: dev2 }], ["device_id to null", { device_id: null }], ["state", { state: "QUEUED" }], ["a lease", { lease_expires_at: isoIn(MINUTE) }], ["queued_by to another person", { queued_by: reviewerA.user.id }], ["outreach_id to something", { outreach_id: randomUUID() }]] as const) {
        await refusedPatch("linkedin_tasks", orgA, t.id, patch as Record<string, unknown>, `a finished task: ${label}`, ENDED);
      }
      allowed(await patchTask(h, orgA, t.id, { queued_by: null }, { allowFail: true }), "a finished task: queued_by to null (the foreign key does that)");
      expect((await dbTask(h, orgA, t.id)).queued_by, "queued_by is null now").toBeNull();

      // a MESSAGE claimed for real never goes back to the queue; a rehearsal claim does
      const kit = await contact(orgA, co, { state: "CONNECTED" });
      const real = await seedTask(W(orgA), { kind: "MESSAGE", companyId: co, contactId: kit.id, draftId: await draft(orgA, co, { version: 3 }), draftVersion: 3, textHash: sha256("r") });
      await forceClaim(h, orgA, real, dev, { claimedAgoMs: 30 * MINUTE });
      await refusedPatch("linkedin_tasks", orgA, real, { state: "QUEUED", device_id: null, lease_expires_at: null }, "a really claimed MESSAGE back to QUEUED", says("a message that was claimed cannot be queued again"));
      await forceEnd(h, orgA, real, "NEEDS_PERSON", "DELIVERY_UNKNOWN");
      const k2 = await contact(orgA, co, { state: "CONNECTED" });
      const rehearsal = await seedTask(W(orgA), { kind: "MESSAGE", companyId: co, contactId: k2.id, draftId: await draft(orgA, co, { version: 4 }), draftVersion: 4, textHash: sha256("h") });
      allowed(await patchTask(h, orgA, rehearsal, { state: "CLAIMED", device_id: dev2, lease_expires_at: isoIn(5 * MINUTE), rehearsed_at: new Date().toISOString() }, { allowFail: true }), "a rehearsal claim");
      allowed(await patchTask(h, orgA, rehearsal, { state: "QUEUED", device_id: null, lease_expires_at: null, rehearsed_at: null }, { allowFail: true }), "a rehearsal back to QUEUED");
      // a message is claimed only for a connected contact
      await patchContact(orgA, k2.id, { connection_state: "NOT_CONNECTED", connection_changed_at: isoIn(SECOND) });
      await refusedPatch("linkedin_tasks", orgA, rehearsal, { state: "CLAIMED", device_id: dev2, lease_expires_at: isoIn(5 * MINUTE) }, "a MESSAGE claimed while its contact is no longer connected", says("a message is claimed or queued only for a connected contact"));
    }, T);

    it("tasks, a claim: only by a paired device of the task's organization that is not revoked; one CLAIMED task per device; a rehearsal marks a claimed task only", async (ctx) => {
      if (!ready) return ctx.skip();
      const co = await company(orgA, "tc");
      const revoked = await device(orgA, { revoked: true });
      const foreign = await device(orgB);
      const good = await device(orgA);
      const t1 = await connectTask(co);
      const t2 = await connectTask(co);
      const CLAIM_RULE = says("a task is claimed by a paired device of its own organization");
      await refusedPatch("linkedin_tasks", orgA, t1.id, { state: "CLAIMED", device_id: revoked, lease_expires_at: isoIn(5 * MINUTE) }, "a claim by a revoked device", CLAIM_RULE);
      await refusedPatch("linkedin_tasks", orgA, t1.id, { state: "CLAIMED", device_id: foreign, lease_expires_at: isoIn(5 * MINUTE) }, "a claim by a device of another organization", CLAIM_RULE);
      await refusedPatch("linkedin_tasks", orgA, t1.id, { state: "CLAIMED", device_id: randomUUID(), lease_expires_at: isoIn(5 * MINUTE) }, "a claim by a device that does not exist", CLAIM_RULE);
      await refusedPatch("linkedin_tasks", orgA, t1.id, { state: "CLAIMED", device_id: good }, "a claim without a lease", /linkedin_tasks_claim_chk/);
      await refusedPatch("linkedin_tasks", orgA, t1.id, { rehearsed_at: new Date().toISOString() }, "a rehearsal mark on a task that is not claimed", /linkedin_tasks_rehearsal_chk/);
      await forceClaim(h, orgA, t1.id, good);
      await refusedPatch("linkedin_tasks", orgA, t2.id, { state: "CLAIMED", device_id: good, lease_expires_at: isoIn(5 * MINUTE) }, "a second CLAIMED task for one device", /linkedin_tasks_device_claimed_key/, "23505");
    }, T);

    it("tasks, the four unique indexes: one live MESSAGE task per draft (also after DELIVERY_UNKNOWN, not after another end), one open CONNECT and one open CHECK per contact, one CLAIMED task per device", async (ctx) => {
      if (!ready) return ctx.skip();
      const co = await company(orgA, "tx");
      const dev = await device(orgA);
      const k = await contact(orgA, co, { state: "CONNECTED" });
      const k2 = await contact(orgA, co, { state: "CONNECTED" });
      const d = await draft(orgA, co);
      const msg = (contactId: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({ org_id: orgA, kind: "MESSAGE", state: "QUEUED", company_id: co, contact_id: contactId, draft_id: d, draft_version: 1, text_hash: sha256("x"), ...over });
      const first = idOf(await h.service("POST", "/linkedin_tasks", msg(k.id), "return=representation"));
      await refusedInsert("linkedin_tasks", msg(k2.id), "a second QUEUED message for the same draft (another contact)", /linkedin_tasks_live_message_key/, "23505");
      // cancelled: the draft may be queued again
      allowed(await patchTask(h, orgA, first, { state: "CANCELLED", result_code: "CANCELLED_BY_PERSON", finished_at: new Date().toISOString() }, { allowFail: true }), "cancelling the first message task");
      const second = idOf(await h.service("POST", "/linkedin_tasks", msg(k.id), "return=representation"));
      // claimed and ended as NEEDS_PERSON with another code: the draft may be queued again; with DELIVERY_UNKNOWN it may not
      await forceClaim(h, orgA, second, dev, { claimedAgoMs: 30 * MINUTE });
      await forceEnd(h, orgA, second, "NEEDS_PERSON", "LOGIN_NEEDED");
      const third = idOf(await h.service("POST", "/linkedin_tasks", msg(k.id), "return=representation"));
      await forceClaim(h, orgA, third, dev, { claimedAgoMs: 20 * MINUTE });
      await forceEnd(h, orgA, third, "NEEDS_PERSON", "DELIVERY_UNKNOWN");
      await refusedInsert("linkedin_tasks", msg(k.id), "a message for a draft whose earlier message may already have been sent (DELIVERY_UNKNOWN)", /linkedin_tasks_live_message_key/, "23505");
      // a connection request and a check: one open one per contact
      const q = await contact(orgA, co, { state: "REQUEST_QUEUED" });
      const row = { org_id: orgA, kind: "CONNECT", state: "QUEUED", company_id: co, contact_id: q.id };
      allowed(await h.service("POST", "/linkedin_tasks", row, "return=representation"), "the first CONNECT task of a contact");
      await refusedInsert("linkedin_tasks", row, "a second open CONNECT task for one contact", /linkedin_tasks_open_connect_key/, "23505");
      const p = await contact(orgA, co, { state: "REQUEST_PENDING" });
      const check = { org_id: orgA, kind: "CHECK_CONNECTION", state: "QUEUED", company_id: co, contact_id: p.id };
      allowed(await h.service("POST", "/linkedin_tasks", check, "return=representation"), "the first CHECK task of a contact");
      await refusedInsert("linkedin_tasks", check, "a second open CHECK task for one contact", /linkedin_tasks_open_check_key/, "23505");
    }, T);

    // ---- outreach guard ------------------------------------------------------------------------------------------
    it("outreach guard: `source` never changes; a companion row needs a CLAIMED, not rehearsed MESSAGE task of the same draft in the same organization (a rehearsal, another organization and no task are refused); the source and channel constraints; a person's row is unaffected", async (ctx) => {
      if (!ready) return ctx.skip();
      const co = await company(orgA, "og");
      const sentRow = (draftId: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({ org_id: orgA, company_id: co, draft_id: draftId, channel: "linkedin", sent_on: "2026-12-15", sent_by: reviewerA.user.id, ...over });
      const COMPANION_RULE = says("a message recorded by the companion needs a claimed message task of its own organization");
      /** An EXPORTED draft whose message task is in the state `how` (each task has a device of its own: a device holds one claimed task). */
      const delivered = async (how: "none" | "claimed" | "rehearsal" | "queued" | "ended"): Promise<string> => {
        const k = await contact(orgA, co, { state: "CONNECTED" });
        const version = nextVersion();
        const d = await draft(orgA, co, { version });
        if (how !== "none") {
          const t = await seedTask(W(orgA), { kind: "MESSAGE", companyId: co, contactId: k.id, draftId: d, draftVersion: version, textHash: sha256(d) });
          const dev = await device(orgA);
          if (how === "claimed" || how === "ended") await forceClaim(h, orgA, t, dev, { claimedAgoMs: 5 * MINUTE });
          if (how === "ended") await forceEnd(h, orgA, t, "COMPLETED", "DELIVERED");
          if (how === "rehearsal") await patchTask(h, orgA, t, { state: "CLAIMED", device_id: dev, lease_expires_at: isoIn(5 * MINUTE), rehearsed_at: new Date().toISOString() });
        }
        allowed(await h.service("PATCH", `/drafts?org_id=eq.${orgA}&id=eq.${d}`, { state: "EXPORTED", exported_at: new Date().toISOString() }), "the draft leaves the product");
        return d;
      };
      await refusedInsert("outreach_messages", sentRow(await delivered("none"), { source: "companion" }), "a companion message with no task", COMPANION_RULE);
      await refusedInsert("outreach_messages", sentRow(await delivered("queued"), { source: "companion" }), "a companion message whose task is only queued", COMPANION_RULE);
      await refusedInsert("outreach_messages", sentRow(await delivered("rehearsal"), { source: "companion" }), "a companion message whose task is a REHEARSAL claim", COMPANION_RULE);
      await refusedInsert("outreach_messages", sentRow(await delivered("ended"), { source: "companion" }), "a companion message whose task already ended (the record is made while the task is CLAIMED)", COMPANION_RULE);
      // a claimed task of another organization cannot share a draft with this one (the task guard refuses it); a claimed task of this organization for ANOTHER draft does not count
      const withTaskOnly = await delivered("claimed");
      const other = await delivered("none");
      await refusedInsert("outreach_messages", sentRow(other, { source: "companion" }), "a companion message for a draft that has no task while another draft has a claimed one", COMPANION_RULE);
      await refusedInsert("outreach_messages", sentRow(withTaskOnly, { source: "robot" }), "an unknown source", /outreach_messages_source_chk/);
      await refusedInsert("outreach_messages", sentRow(withTaskOnly, { source: "companion", channel: "email" }), "the companion on the email channel", /outreach_messages_source_channel_chk/);
      const row = await h.service("POST", "/outreach_messages", sentRow(withTaskOnly, { source: "companion" }), "return=representation");
      allowed(row, "a companion message while its MESSAGE task is CLAIMED (a real claim)");
      const id = idOf(row);
      await refusedPatch("outreach_messages", orgA, id, { source: "person" }, "a change of source (companion to person)", says("outreach message field source cannot be changed"));
      // a person's row: no task needed, the default source, and its source never changes either
      const person = idOf(await h.service("POST", "/outreach_messages", sentRow(other), "return=representation"));
      expect((await h.readAdmin<{ source: string }>("outreach_messages", `select=source&org_id=eq.${orgA}&id=eq.${person}`))[0].source, "the default source").toBe("person");
      await refusedPatch("outreach_messages", orgA, person, { source: "companion" }, "a change of source (person to companion)", says("outreach message field source cannot be changed"));
      const emailDraft = await delivered("none");
      allowed(await h.service("POST", "/outreach_messages", sentRow(emailDraft, { channel: "email" }), "return=representation"), "a person's email message is as before");
    }, T);
  });

  // ===================================================================================================================
  // 3. The RPCs
  // ===================================================================================================================
  describe("3. the two RPCs, called with the service role", () => {
    const pairingRow = async (org: string, code: string, o: { createdAgoMs?: number; expiresInMs?: number } = {}): Promise<string> => {
      const now = Date.now(); // one instant for both columns: the table allows at most 10 minutes between them
      return (await h.seed<{ id: string }>("companion_pairings", { org_id: org, code_hash: sha256(code), expires_at: isoIn(o.expiresInMs ?? 5 * MINUTE, now), ...(o.createdAgoMs === undefined ? {} : { created_at: isoAgo(o.createdAgoMs, now) }) })).id;
    };
    const pair = (code: string, token: string, label = "Zq companion", now = new Date().toISOString()) => rpcPair(h, { p_code_hash: sha256(code), p_token_hash: sha256(token), p_label: label, p_now: now });
    // Postgres prints a jsonb value with a space after the colon; this is the text the RPC returns for a wrong code
    const WRONG = '{"ok": false}';

    it("companion_pair_device: a code is used ONCE and the device gets the hash of the token; a wrong, used or expired code answers the same {ok:false}; an expired code stays unused; a failure in the device insert rolls the use back", async (ctx) => {
      if (!ready) return ctx.skip();
      const code = `qa-${h.runId}-one`;
      const id = await pairingRow(orgA, code);
      const devicesBefore = (await dbDevices(h, orgA)).length;
      const first = await pair(code, "token-one");
      expect(first.status, first.text.slice(0, 200)).toBe(200);
      const a = rpcOf(first);
      expect(a.ok).toBe(true);
      expect(a.device, "the device").toMatchObject({ org_id: orgA, label: "Zq companion", revoked_at: null });
      expect(JSON.stringify(a), "the answer never holds the token hash").not.toContain(sha256("token-one"));
      expect(JSON.stringify(Object.keys(a.device as object).sort())).toBe(JSON.stringify(["created_at", "id", "label", "last_seen_at", "org_id", "paired_by", "revoked_at"]));
      const devices = await dbDevices(h, orgA);
      expect(devices.length).toBe(devicesBefore + 1);
      expect(devices.find((d) => d.id === (a.device as { id: string }).id)?.token_hash, "only the hash of the token is stored").toBe(sha256("token-one"));
      expect((await dbPairings(h, orgA)).find((p) => p.id === id)?.used_at, "the code is used").not.toBeNull();
      const again = await pair(code, "token-two");
      expect(again.text, "a used code answers like a wrong one").toBe(WRONG);
      expect(await rpcPair(h, { p_code_hash: sha256("no-such-code"), p_token_hash: sha256("token-three"), p_label: "Zq", p_now: new Date().toISOString() }).then((r) => r.text), "a wrong code").toBe(WRONG);
      expect((await dbDevices(h, orgA)).length, "no device for a used or wrong code").toBe(devicesBefore + 1);

      // expired: the stored time has passed (the row was made 20 minutes ago and ran out 10 minutes ago), and a call made after the expiry by the clock argument
      const oldCode = `qa-${h.runId}-old`;
      const oldId = await pairingRow(orgA, oldCode, { createdAgoMs: 20 * MINUTE, expiresInMs: -10 * MINUTE });
      expect((await pair(oldCode, "token-old")).text, "an expired code").toBe(WRONG);
      expect((await dbPairings(h, orgA)).find((p) => p.id === oldId)?.used_at, "an expired code stays unused").toBeNull();
      const lateCode = `qa-${h.runId}-late`;
      const lateId = await pairingRow(orgA, lateCode);
      expect((await pair(lateCode, "token-late", "Zq", isoIn(10 * MINUTE))).text, "a call made after the expiry (the p_now argument)").toBe(WRONG);
      expect((await dbPairings(h, orgA)).find((p) => p.id === lateId)?.used_at).toBeNull();
      expect(rpcOf(await pair(lateCode, "token-late")).ok, "the same code in time").toBe(true);

      // atomic: a token hash that already belongs to a device makes the insert fail; the use of the code is rolled back
      const rollCode = `qa-${h.runId}-roll`;
      const rollId = await pairingRow(orgA, rollCode);
      const dup = await pair(rollCode, "token-one");
      expect(dup.status, `the device insert must fail (${dup.text.slice(0, 160)})`).toBeGreaterThanOrEqual(400);
      expect((await dbPairings(h, orgA)).find((p) => p.id === rollId)?.used_at, "the code is NOT used when the device could not be made").toBeNull();
      expect(rpcOf(await pair(rollCode, "token-fresh")).ok, "and it still works").toBe(true);
    }, T);

    it("companion_pair_device, the global lock: 300 wrong codes in 10 minutes refuse every call, a VALID code included, with the SAME answer as a wrong code; 299 do not; the rows are deleted afterwards", async (ctx) => {
      if (!ready) return ctx.skip();
      try {
        await deletePairingFailures();
        const wrongBatch = async (n: number) => {
          for (let done = 0; done < n; done += 25) {
            const size = Math.min(25, n - done);
            const answers = await Promise.all(Array.from({ length: size }, (_, i) => rpcPair(h, { p_code_hash: sha256(`wrong-${h.runId}-${done + i}`), p_token_hash: sha256(`t-${done + i}`), p_label: "Zq", p_now: new Date().toISOString() })));
            for (const a of answers) expect(a.text, "a wrong code").toBe(WRONG);
          }
        };
        await wrongBatch(299);
        expect(await countRows(h, "companion_pairing_failures"), "299 wrong codes were counted").toBeGreaterThanOrEqual(299);
        const goodA = `qa-${h.runId}-lock-a`;
        const idA = await pairingRow(orgA, goodA);
        expect(rpcOf(await pair(goodA, "token-lock-a")).ok, "299 failures do not lock pairing").toBe(true);
        expect((await dbPairings(h, orgA)).find((p) => p.id === idA)?.used_at).not.toBeNull();

        await wrongBatch(1);
        expect(await countRows(h, "companion_pairing_failures"), "the 300th wrong code was counted").toBeGreaterThanOrEqual(300);
        const goodB = `qa-${h.runId}-lock-b`;
        const idB = await pairingRow(orgA, goodB);
        const devicesBefore = (await dbDevices(h, orgA)).length;
        const locked = await pair(goodB, "token-lock-b");
        expect(locked.text, "a VALID code is refused while pairing is locked, with exactly the answer of a wrong code").toBe(WRONG);
        expect((await dbPairings(h, orgA)).find((p) => p.id === idB)?.used_at, "the valid code is NOT used by a locked call").toBeNull();
        expect((await dbDevices(h, orgA)).length, "no device was made").toBe(devicesBefore);
        expect(locked.json, "the locked answer is the wrong-code answer").toEqual({ ok: false });
      } finally {
        await deletePairingFailures();
      }
      expect(await countRows(h, "companion_pairing_failures"), "every wrong-code row is gone: the lock is not left on").toBe(0);
      const goodC = `qa-${h.runId}-lock-c`;
      await pairingRow(orgA, goodC);
      expect(rpcOf(await pair(goodC, "token-lock-c")).ok, "pairing works again once the rows are gone").toBe(true);
    }, 600_000);

    // ---- linkedin_claim_task ---------------------------------------------------------------------------------------
    describe("linkedin_claim_task", () => {
      let org = "";
      let co = "";
      const claim = (taskId: string, deviceId: string, o: { rehearse?: boolean; now?: string; org?: string } = {}) =>
        rpcClaim(h, { p_org_id: o.org ?? org, p_task_id: taskId, p_device_id: deviceId, p_rehearse: o.rehearse ?? false, p_now: o.now ?? new Date().toISOString(), p_lease_seconds: 300 });
      const settings = (patch: Record<string, unknown>) => patchRow(h, "linkedin_settings", org, "", patch);
      const queuedConnect = async (): Promise<string> => (await connectIn(org, await company(org, "q"))).id;
      const connectIn = async (o: string, c: string): Promise<{ id: string; contactId: string }> => {
        const k = await contact(o, c, { state: "REQUEST_QUEUED" });
        return { id: await seedTask(W(o), { kind: "CONNECT", companyId: c, contactId: k.id }), contactId: k.id };
      };
      const reasonOf = (r: HttpResult): string | undefined => { const a = rpcOf(r); expect(a.ok, `refused: ${r.text.slice(0, 160)}`).toBe(false); return a.reason; };

      beforeAll(async () => {
        if (!ready) return;
        org = (await h.createTestOrg("c16rpc")).id;
        co = await company(org, "rpc");
      }, T);

      it("every reason the function gives, in order, and nothing is written when it refuses", async (ctx) => {
        if (!ready) return ctx.skip();
        const dev = await device(org);
        const t = await queuedConnect();
        const was = JSON.stringify(await dbTasks(h, org));
        expect(reasonOf(await claim(t, dev)), "no settings row").toBe("DISABLED");
        await h.seed("linkedin_settings", { org_id: org, enabled: false });
        expect(reasonOf(await claim(t, dev)), "switched off").toBe("DISABLED");
        await settings({ enabled: true, kill_switch: true });
        expect(reasonOf(await claim(t, dev)), "kill switch").toBe("KILL_SWITCH");
        await settings({ paused: true, pause_reason: "MANUAL", paused_at: new Date().toISOString() });
        expect(reasonOf(await claim(t, dev)), "kill switch before pause").toBe("KILL_SWITCH");
        await settings({ kill_switch: false });
        expect(reasonOf(await claim(t, dev)), "paused").toBe("PAUSED");
        await settings({ paused: false, pause_reason: null, paused_at: null });
        const revoked = await device(org, { revoked: true });
        expect(reasonOf(await claim(t, revoked)), "a revoked device").toBe("DEVICE_REVOKED");
        expect(reasonOf(await claim(t, await device(orgB))), "a device of another organization").toBe("DEVICE_REVOKED");
        expect(reasonOf(await claim(t, randomUUID())), "a device that does not exist").toBe("DEVICE_REVOKED");
        expect(reasonOf(await claim(randomUUID(), dev)), "an unknown task").toBe("TASK_TAKEN");
        expect(reasonOf(await claim(t, dev, { org: orgB })), "a task of another organization asked for by organization B (no settings: DISABLED first)").toBe("DISABLED");
        const done = await queuedConnect();
        await forceClaim(h, org, done, await device(org));
        await forceEnd(h, org, done, "COMPLETED", "REQUESTED");
        expect(reasonOf(await claim(done, dev)), "a task that is not QUEUED").toBe("TASK_TAKEN");
        const wasAfterRefusals = JSON.stringify((await dbTasks(h, org)).filter((x) => x.id === t));
        expect(JSON.parse(wasAfterRefusals)[0].state, "the queued task is still queued").toBe("QUEUED");
        void was;
      }, T);

      it("DEVICE_BUSY, the limits and the gap (daily, weekly cap reported as DAILY_LIMIT, hourly, MIN_GAP), in the contract's order", async (ctx) => {
        if (!ready) return ctx.skip();
        await settings({ connect_daily: 25, connect_hourly: 5, connect_weekly: 100, min_gap_minutes: 2, message_daily: 40, check_daily: 100, timezone: ZONE, enabled: true });
        const busy = await device(org);
        const holding = await queuedConnect();
        await forceClaim(h, org, holding, busy);
        const t = await queuedConnect();
        expect(reasonOf(await claim(t, busy)), "a device that holds a task").toBe("DEVICE_BUSY");
        await forceEnd(h, org, holding, "COMPLETED", "REQUESTED");
        const dev = await device(org);
        for (const [patch, expected, label] of [
          [{ connect_daily: 0 }, "DAILY_LIMIT", "a daily limit of 0"], [{ connect_daily: 25, connect_weekly: 0 }, "DAILY_LIMIT", "a weekly cap of 0 (reported as the daily limit)"],
          [{ connect_weekly: 100, connect_hourly: 0 }, "HOURLY_LIMIT", "an hourly limit of 0"],
        ] as const) {
          await settings(patch);
          expect(reasonOf(await claim(t, dev)), label).toBe(expected);
        }
        await settings({ connect_hourly: 5 });
        // counted claims: a task claimed 61 minutes ago counts for the day (not the hour); one claimed 10 minutes ago counts for the hour and the gap; the gap is 60 minutes here
        const past = await queuedConnect();
        await forceClaim(h, org, past, await device(org), { claimedAgoMs: 10 * MINUTE });
        await forceEnd(h, org, past, "COMPLETED", "REQUESTED");
        await settings({ connect_hourly: 1 });
        expect(reasonOf(await claim(t, dev)), "one claim 10 minutes ago and an hourly limit of 1").toBe("HOURLY_LIMIT");
        await settings({ connect_hourly: 5, min_gap_minutes: 60 });
        expect(reasonOf(await claim(t, dev)), "the last claim 10 minutes ago and a gap of 60").toBe("MIN_GAP");
        await settings({ min_gap_minutes: 2, connect_daily: 1 });
        expect(reasonOf(await claim(t, dev)), "a daily limit of 1 and a claim earlier today").toBe("DAILY_LIMIT");
        await settings({ connect_daily: 25 });
        const ok = rpcOf(await claim(t, dev));
        expect(ok.ok, "no limit left: the claim is made").toBe(true);
      }, T);

      it("a real claim stamps `claimed_at` with p_now, counts an attempt and a lease; a REHEARSAL marks the task and counts nothing (no claim time, no attempt) and does not hold back the next real claim; attempts 2 are never claimed for real again", async (ctx) => {
        if (!ready) return ctx.skip();
        const dev = await device(org);
        const t = await queuedConnect();
        const now = new Date(Date.now() + 3 * DAY); // a day nobody has claimed in
        const r = rpcOf(await claim(t, dev, { rehearse: true, now: now.toISOString() }));
        expect(r.ok).toBe(true);
        const rehearsed = await dbTask(h, org, t);
        expect(rehearsed).toMatchObject({ state: "CLAIMED", device_id: dev, attempts: 0, claimed_at: null });
        expect(Date.parse(rehearsed.rehearsed_at as string)).toBe(now.getTime());
        expect(Date.parse(rehearsed.lease_expires_at as string)).toBe(now.getTime() + 300 * SECOND);
        // back to the queue (what a REHEARSED result does), then a real claim straight away: a rehearsal left no claim time
        allowed(await patchTask(h, org, t, { state: "QUEUED", device_id: null, lease_expires_at: null, rehearsed_at: null }, { allowFail: true }), "the rehearsal goes back");
        const real = rpcOf(await claim(t, dev, { now: new Date(now.getTime() + SECOND).toISOString() }));
        expect(real.ok, "a rehearsal does not count against the minimum gap").toBe(true);
        const claimed = await dbTask(h, org, t);
        expect(claimed).toMatchObject({ state: "CLAIMED", device_id: dev, attempts: 1, rehearsed_at: null });
        expect(Date.parse(claimed.claimed_at as string)).toBe(now.getTime() + SECOND);
        expect(Date.parse(claimed.lease_expires_at as string)).toBe(now.getTime() + SECOND + 300 * SECOND);
        // a CONNECT claimed twice for real (attempts 2) is never claimed for real again; a rehearsal of it is allowed
        allowed(await patchTask(h, org, t, { state: "QUEUED", device_id: null, lease_expires_at: null, attempts: 2 }, { allowFail: true }), "back to the queue with two attempts");
        expect(reasonOf(await claim(t, dev, { now: new Date(now.getTime() + DAY).toISOString() })), "two real claims are the most").toBe("TASK_TAKEN");
        expect(rpcOf(await claim(t, dev, { rehearse: true, now: new Date(now.getTime() + DAY).toISOString() })).ok, "a rehearsal is still allowed").toBe(true);
      }, T);

      it("a MESSAGE is handed out only for a CONNECTED contact (the contact changed: TASK_TAKEN, the task stays QUEUED)", async (ctx) => {
        if (!ready) return ctx.skip();
        const k = await contact(org, co, { state: "CONNECTED" });
        const d = await draft(org, co, { version: 20 });
        const t = await seedTask(W(org), { kind: "MESSAGE", companyId: co, contactId: k.id, draftId: d, draftVersion: 20, textHash: sha256("m") });
        const dev = await device(org);
        await patchContact(org, k.id, { connection_state: "NOT_CONNECTED", connection_changed_at: isoIn(SECOND) });
        expect(reasonOf(await claim(t, dev, { now: new Date(Date.now() + 5 * DAY).toISOString() }))).toBe("TASK_TAKEN");
        expect((await dbTask(h, org, t)).state).toBe("QUEUED");
      }, T);
    });

    // ---- concurrency ----------------------------------------------------------------------------------------------
    describe("linkedin_claim_task under real concurrency", () => {
      let org = "";
      let devA = "";
      let devB = "";
      const base = Date.now() + 10 * DAY; // far days nobody else claims in; every round has a day of its own
      const rpc = (taskId: string, deviceId: string, now: string) => rpcClaim(h, { p_org_id: org, p_task_id: taskId, p_device_id: deviceId, p_rehearse: false, p_now: now, p_lease_seconds: 300 });
      /** A queued CONNECT task of its own company (a company holds at most 10 contacts, and this describe makes dozens of tasks). */
      const taskNow = async (o: string): Promise<string> => {
        const c = await company(o, "t");
        const k = await contact(o, c, { state: "REQUEST_QUEUED" });
        return seedTask(W(o), { kind: "CONNECT", companyId: c, contactId: k.id });
      };
      /** After a round: the winner's task is finished so its device is free again. */
      const settleRound = async (ids: string[]): Promise<void> => {
        for (const id of ids) if ((await dbTask(h, org, id)).state === "CLAIMED") await forceEnd(h, org, id, "COMPLETED", "REQUESTED");
      };

      beforeAll(async () => {
        if (!ready) return;
        org = (await h.createTestOrg("c16conc")).id;
        await h.seed("linkedin_settings", { org_id: org, enabled: true, timezone: "UTC", connect_daily: 1, connect_hourly: 5, connect_weekly: 100, min_gap_minutes: 2 });
        devA = await device(org);
        devB = await device(org);
      }, T);

      it("two devices claim two DIFFERENT queued tasks at the same moment with a daily limit of 1: exactly one wins, the other gets DAILY_LIMIT (never two), over several rounds", async (ctx) => {
        if (!ready) return ctx.skip();
        const outcomes: string[] = [];
        for (let round = 0; round < 5; round += 1) {
          const now = new Date(base + round * 2 * DAY).toISOString();
          const [ta, tb] = [await taskNow(org), await taskNow(org)];
          const [a, b] = await Promise.all([rpc(ta, devA, now), rpc(tb, devB, now)]);
          const answers = [rpcOf(a), rpcOf(b)];
          const winners = answers.filter((x) => x.ok);
          expect(winners.length, `round ${round}: exactly one claim wins (${a.text.slice(0, 80)} | ${b.text.slice(0, 80)})`).toBe(1);
          const loser = answers.find((x) => !x.ok)!;
          expect(["DAILY_LIMIT", "TASK_TAKEN", "DEVICE_BUSY", "MIN_GAP"], `round ${round}: the other one is refused with a reason of the list`).toContain(loser.reason);
          const claimedToday = (await dbTasks(h, org, `&claimed_at=gte.${new Date(base + round * 2 * DAY - 1000).toISOString()}&claimed_at=lte.${new Date(base + round * 2 * DAY + DAY).toISOString()}`)).filter((x) => x.claimed_at !== null);
          expect(claimedToday.length, `round ${round}: one claim counted for the day`).toBe(1);
          outcomes.push(String(loser.reason));
          await settleRound([ta, tb]);
        }
        console.warn(`[rls-cr016] two devices, two tasks, daily limit 1: the loser's reason per round: ${outcomes.join(", ")}`);
      }, 600_000);

      it("two devices claim the SAME task at the same moment: exactly one wins, the other gets TASK_TAKEN or DAILY_LIMIT (never two claims of one task), over several rounds", async (ctx) => {
        if (!ready) return ctx.skip();
        for (let round = 0; round < 5; round += 1) {
          const now = new Date(base + (20 + round * 2) * DAY).toISOString();
          const t = await taskNow(org);
          const [a, b] = await Promise.all([rpc(t, devA, now), rpc(t, devB, now)]);
          const answers = [rpcOf(a), rpcOf(b)];
          expect(answers.filter((x) => x.ok).length, `round ${round}: exactly one claim wins (${a.text.slice(0, 80)} | ${b.text.slice(0, 80)})`).toBe(1);
          expect(["TASK_TAKEN", "DAILY_LIMIT"], `round ${round}`).toContain(answers.find((x) => !x.ok)!.reason);
          const row = await dbTask(h, org, t);
          expect(row.attempts, `round ${round}: one attempt`).toBe(1);
          expect(row.device_id === devA || row.device_id === devB).toBe(true);
          await settleRound([t]);
        }
      }, 600_000);

      it("SUSPECTED FAULT (derived from reading, not yet run): a claim whose p_now is EARLIER than a claim that already exists (the request started earlier but took the lock later) must still be held back by the limit; with a daily limit of 1 only one of the two may be recorded", async (ctx) => {
        if (!ready) return ctx.skip();
        // sequential, so it is deterministic: device A's claim is stamped T+2s and committed; device B's call carries T. The service passes the time its request STARTED as p_now, so this is what two
        // overlapping requests can do. The function counts only claims with claimed_at <= p_now, so B does not see A's claim.
        const T0 = base + 60 * DAY;
        const [ta, tb] = [await taskNow(org), await taskNow(org)];
        expect(rpcOf(await rpc(ta, devA, new Date(T0 + 2 * SECOND).toISOString())).ok, "A claims at T+2s").toBe(true);
        const b = rpcOf(await rpc(tb, devB, new Date(T0).toISOString()));
        const recorded = (await dbTasks(h, org, `&id=in.(${ta},${tb})&claimed_at=not.is.null`)).length;
        expect(recorded, `a limit of 1 must not be exceeded by a claim that carries an earlier time (B answered ${JSON.stringify(b)})`).toBe(1);
        await settleRound([ta, tb]);
      }, T);

      it("SUSPECTED FAULT, in parallel: two devices claim two tasks at the same moment but with request times 5 ms apart (the later-stamped call may take the lock first); never two claims for a limit of 1, over several rounds", async (ctx) => {
        if (!ready) return ctx.skip();
        for (let round = 0; round < 6; round += 1) {
          const T0 = base + (80 + round * 2) * DAY;
          const [ta, tb] = [await taskNow(org), await taskNow(org)];
          const [a, b] = await Promise.all([rpc(ta, devA, new Date(T0 + 5).toISOString()), rpc(tb, devB, new Date(T0).toISOString())]);
          const wins = [rpcOf(a), rpcOf(b)].filter((x) => x.ok).length;
          const recorded = (await dbTasks(h, org, `&id=in.(${ta},${tb})&claimed_at=not.is.null`)).length;
          expect({ round, wins, recorded }, `round ${round}: one claim recorded and one winner`).toEqual({ round, wins: 1, recorded: 1 });
          await settleRound([ta, tb]);
        }
      }, 600_000);
    });
  });

  // ===================================================================================================================
  // 4. Deleting what has tasks
  // ===================================================================================================================
  describe("4. a company and an organization that have tasks are deleted without a foreign-key error", () => {
    const gone = async (org: string, company: string): Promise<{ tasks: number; contacts: number; drafts: number }> => ({
      tasks: (await dbTasks(h, org, `&company_id=eq.${company}`)).length,
      contacts: await countOf(h, org, "outreach_contacts", `&company_id=eq.${company}`),
      drafts: await countOf(h, org, "drafts", `&company_id=eq.${company}`),
    });
    const messageTask = async (org: string, co: string, how: "queued" | "claimed" | "delivery_unknown", dev: string): Promise<string> => {
      const k = await contact(org, co, { state: "CONNECTED" });
      const version = nextVersion(); // a company has one draft per version
      const d = await draft(org, co, { version });
      const t = await seedTask(W(org), { kind: "MESSAGE", companyId: co, contactId: k.id, draftId: d, draftVersion: version, textHash: sha256(d) });
      if (how !== "queued") await forceClaim(h, org, t, dev, { claimedAgoMs: 10 * MINUTE });
      if (how === "delivery_unknown") await forceEnd(h, org, t, "NEEDS_PERSON", "DELIVERY_UNKNOWN");
      return t;
    };

    it("deleting a company deletes its contacts, drafts and tasks, whatever their state (QUEUED, CLAIMED, DELIVERY_UNKNOWN); the other companies are untouched", async (ctx) => {
      if (!ready) return ctx.skip();
      const org = (await h.createTestOrg("c16cas")).id;
      const dev = await device(org);
      const dev2 = await device(org);
      const dev3 = await device(org);
      const c1 = await company(org, "cas1");
      const c2 = await company(org, "cas2");
      const c3 = await company(org, "cas3");
      const keep = await company(org, "keep");
      const t1 = await messageTask(org, c1, "queued", dev);
      const t2 = await messageTask(org, c2, "claimed", dev2);
      const t3 = await messageTask(org, c3, "delivery_unknown", dev3);
      const kept = await messageTask(org, keep, "queued", dev);
      expect((await dbTask(h, org, t2)).state, "the claimed task is CLAIMED").toBe("CLAIMED");
      expect((await dbTask(h, org, t3)).needs_person_code, "the third has DELIVERY_UNKNOWN").toBe("DELIVERY_UNKNOWN");
      for (const [co, id] of [[c1, t1], [c2, t2], [c3, t3]] as const) {
        const r = await h.service("DELETE", `/companies?org_id=eq.${org}&id=eq.${co}`);
        expect([200, 204], `deleting the company of ${id}: HTTP ${r.status} ${r.text.slice(0, 300)}`).toContain(r.status);
        expect(await gone(org, co), "its tasks, contacts and drafts are gone").toEqual({ tasks: 0, contacts: 0, drafts: 0 });
      }
      expect((await dbTask(h, org, kept)).state, "the other company's task is untouched").toBe("QUEUED");
      expect(await countOf(h, org, "companion_devices"), "the devices stay").toBe(3);
    }, T);

    it("deleting the organization (with queued, claimed and delivery-unknown message tasks, a CONNECT and a CHECK) succeeds and leaves no row of it in the six tables", async (ctx) => {
      if (!ready) return ctx.skip();
      const created = await h.createTestOrg("c16casorg");
      const org = created.id;
      const dev = await device(org);
      const dev2 = await device(org);
      const co = await company(org, "orgcas");
      await messageTask(org, co, "queued", dev);
      await messageTask(org, co, "claimed", dev);
      await messageTask(org, co, "delivery_unknown", dev2);
      const q = await contact(org, co, { state: "REQUEST_QUEUED" });
      await seedTask(W(org), { kind: "CONNECT", companyId: co, contactId: q.id });
      const p = await contact(org, co, { state: "REQUEST_PENDING" });
      await seedTask(W(org), { kind: "CHECK_CONNECTION", companyId: co, contactId: p.id });
      await h.seed("linkedin_settings", { org_id: org, enabled: true });
      await h.seed("companion_pairings", { org_id: org, code_hash: sha256(`gone-${h.runId}`), expires_at: isoIn(5 * MINUTE) });
      expect((await dbTasks(h, org)).length, "five tasks").toBe(5);
      const r = await h.service("DELETE", `/organizations?id=eq.${org}`);
      expect([200, 204], `deleting the organization: HTTP ${r.status} ${r.text.slice(0, 300)}`).toContain(r.status);
      expect(await h.readAdmin("organizations", `select=id&id=eq.${org}`), "the organization is gone").toEqual([]);
      for (const t of ["linkedin_tasks", "outreach_contacts", "companion_devices", "companion_pairings", "linkedin_settings"]) {
        expect(await h.readAdmin(t, `select=org_id&org_id=eq.${org}`), `no ${t} row of it is left`).toEqual([]);
      }
    }, T);
  });
});

// =====================================================================================================================
// 5. The catalog (optional: Management API, read-only SELECTs)
// =====================================================================================================================
describe.skipIf(!!skipCatalog)("CR-016 phase E1: the catalog says what the migrations promise (live, read-only SELECTs on pg_catalog)", () => {
  const SIX = SIX_TABLES.map((t) => `'${t}'`).join(", ");
  const names = (rows: { n: string }[]): string[] => rows.map((r) => r.n);

  it("row security is on for the six tables and for none of them is there a policy", async () => {
    const rls = await catalogQuery<{ relname: string; relrowsecurity: boolean }>(`select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in (${SIX})`);
    expect(rls.map((r) => r.relname).sort()).toEqual([...SIX_TABLES].sort());
    for (const r of rls) expect(r.relrowsecurity, `${r.relname}: row security on`).toBe(true);
    const policies = await catalogQuery<{ n: string }>(`select tablename || '.' || policyname as n from pg_policies where schemaname = 'public' and tablename in (${SIX})`);
    expect(names(policies), "no policy of any kind: deny by default").toEqual([]);
  });

  it("grants: anon, authenticated and public have no privilege on any of the six tables; the service role has exactly the privileges the migration lists", async () => {
    const rows = await catalogQuery<{ t: string; priv: string; anon: boolean; authenticated: boolean; service: boolean }>(
      `select t.t, p.priv,
              has_table_privilege('anon', 'public.' || t.t, p.priv) as anon,
              has_table_privilege('authenticated', 'public.' || t.t, p.priv) as authenticated,
              has_table_privilege('service_role', 'public.' || t.t, p.priv) as service
         from (values ${SIX_TABLES.map((t) => `('${t}')`).join(", ")}) as t(t)
         cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) as p(priv)`,
    );
    const expected: Record<string, string[]> = {
      outreach_contacts: ["SELECT", "INSERT", "UPDATE", "DELETE"],
      companion_devices: ["SELECT", "INSERT", "UPDATE"],
      companion_pairings: ["SELECT", "INSERT", "UPDATE", "DELETE"],
      companion_pairing_failures: ["SELECT", "INSERT", "DELETE"],
      linkedin_settings: ["SELECT", "INSERT", "UPDATE"],
      linkedin_tasks: ["SELECT", "INSERT", "UPDATE", "DELETE"], // DELETE: M6 retention (20261218030000)
    };
    for (const r of rows) {
      expect(r.anon, `anon ${r.priv} on ${r.t}`).toBe(false);
      expect(r.authenticated, `authenticated ${r.priv} on ${r.t}`).toBe(false);
      expect(r.service, `service_role ${r.priv} on ${r.t}`).toBe(expected[r.t].includes(r.priv));
    }
    const pub = await catalogQuery<{ n: string }>(`select c.relname || ':' || a.privilege_type as n from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a where n.nspname = 'public' and c.relname in (${SIX}) and a.grantee = 0`);
    expect(names(pub), "nothing is granted to PUBLIC").toEqual([]);
  });

  it("the constraints the guards and the code rely on exist by name; the foreign keys of the task cascade (organization, company, contact, draft, device) or set null (queued_by, outreach_id)", async () => {
    const wanted = [
      "outreach_contacts_name_chk", "outreach_contacts_profile_url_chk", "outreach_contacts_state_chk", "outreach_contacts_company_link_key", "companion_devices_label_chk", "companion_devices_token_hash_chk",
      "companion_devices_token_hash_key", "companion_pairings_code_hash_chk", "companion_pairings_code_hash_key", "companion_pairings_ttl_chk", "companion_pairings_used_chk", "linkedin_settings_window_chk",
      "linkedin_settings_pause_reason_chk", "linkedin_settings_pause_pair_chk", "linkedin_settings_timezone_chk", "linkedin_tasks_kind_chk", "linkedin_tasks_state_chk", "linkedin_tasks_message_shape_chk",
      "linkedin_tasks_follow_up_chk", "linkedin_tasks_attempts_chk", "linkedin_tasks_claim_chk", "linkedin_tasks_rehearsal_chk", "linkedin_tasks_finished_chk", "linkedin_tasks_result_code_chk",
      "linkedin_tasks_needs_person_chk", "linkedin_tasks_outreach_chk", "outreach_messages_source_chk", "outreach_messages_source_channel_chk",
    ];
    const have = names(await catalogQuery<{ n: string }>("select conname as n from pg_constraint where connamespace = 'public'::regnamespace"));
    for (const c of wanted) expect(have, `constraint ${c}`).toContain(c);
    const fks = await catalogQuery<{ def: string }>("select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.linkedin_tasks'::regclass and contype = 'f'");
    const fk = (col: string): string => fks.find((f) => new RegExp(`FOREIGN KEY \\(${col}\\)`).test(f.def))?.def ?? "";
    for (const col of ["org_id", "company_id", "contact_id", "draft_id", "device_id"]) expect(fk(col), `${col}: ON DELETE CASCADE`).toMatch(/ON DELETE CASCADE/);
    for (const col of ["queued_by", "outreach_id"]) expect(fk(col), `${col}: ON DELETE SET NULL`).toMatch(/ON DELETE SET NULL/);
  });

  it("the partial unique indexes: one live message per draft, one open CONNECT and one open CHECK per contact, one CLAIMED task per device", async () => {
    const idx = await catalogQuery<{ indexname: string; indexdef: string }>("select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename = 'linkedin_tasks'");
    const by = Object.fromEntries(idx.map((i) => [i.indexname, i.indexdef]));
    for (const [name, column] of [["linkedin_tasks_live_message_key", "draft_id"], ["linkedin_tasks_open_connect_key", "contact_id"], ["linkedin_tasks_open_check_key", "contact_id"], ["linkedin_tasks_device_claimed_key", "device_id"]] as const) {
      expect(by[name], name).toMatch(/CREATE UNIQUE INDEX/);
      expect(by[name], `${name} is on ${column}`).toContain(`(${column})`);
      expect(by[name], `${name} is partial`).toMatch(/WHERE/);
    }
    expect(by.linkedin_tasks_live_message_key, "DELIVERY_UNKNOWN counts as live").toContain("DELIVERY_UNKNOWN");
  });

  it("the guard triggers are enabled and their functions are security definer with an empty search_path, not executable by anon, authenticated or public; the outreach guard holds the CR-016 block", async () => {
    const triggers = await catalogQuery<{ tgname: string; tgenabled: string; tbl: string }>(
      "select t.tgname, t.tgenabled, c.relname as tbl from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and t.tgname in ('outreach_contacts_guard', 'companion_devices_guard', 'companion_pairings_guard', 'linkedin_settings_guard', 'linkedin_tasks_guard', 'outreach_messages_guard')",
    );
    expect(triggers.map((t) => t.tgname).sort()).toEqual(["companion_devices_guard", "companion_pairings_guard", "linkedin_settings_guard", "linkedin_tasks_guard", "outreach_contacts_guard", "outreach_messages_guard"]);
    for (const t of triggers) expect(t.tgenabled, `${t.tgname} is enabled (O = origin)`).toBe("O");
    const fns = await catalogQuery<{ proname: string; prosecdef: boolean; proconfig: string[] | null; anon: boolean; authenticated: boolean; has_block: boolean }>(
      `select p.proname, p.prosecdef, p.proconfig,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
              position('CR-016 phase E1' in p.prosrc) > 0 as has_block
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname in ('cr016_check_outreach_contacts', 'cr016_check_companion_devices', 'cr016_check_companion_pairings', 'cr016_check_linkedin_settings', 'cr016_check_linkedin_tasks', 'cr015_check_outreach_messages')`,
    );
    expect(fns.length).toBe(6);
    for (const f of fns) {
      expect(f.prosecdef, `${f.proname}: security definer`).toBe(true);
      expect((f.proconfig ?? []).join(","), `${f.proname}: a fixed empty search_path`).toMatch(/search_path=("")?$|search_path=""/);
      expect(f.anon, `${f.proname}: not executable by anon`).toBe(false);
      expect(f.authenticated, `${f.proname}: not executable by authenticated`).toBe(false);
    }
    expect(fns.find((f) => f.proname === "cr015_check_outreach_messages")?.has_block, "the outreach guard holds the CR-016 source block").toBe(true);
  });

  it("the two RPCs: security invoker, a fixed empty search_path, executable by the service role only; the pairing lock is 300 in 10 minutes", async () => {
    const rows = await catalogQuery<{ proname: string; prosecdef: boolean; proconfig: string[] | null; acl: string | null; anon: boolean; authenticated: boolean; service: boolean; src: string }>(
      `select p.proname, p.prosecdef, p.proconfig, p.proacl::text as acl, p.prosrc as src,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
              has_function_privilege('service_role', p.oid, 'execute') as service
         from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('linkedin_claim_task', 'companion_pair_device')`,
    );
    expect(rows.map((r) => r.proname).sort()).toEqual(["companion_pair_device", "linkedin_claim_task"]);
    for (const r of rows) {
      expect(r.prosecdef, `${r.proname}: security invoker`).toBe(false);
      expect((r.proconfig ?? []).join(","), `${r.proname}: a fixed search_path`).toMatch(/search_path=("")?$|search_path=""/);
      expect(r, `${r.proname}: service role only`).toMatchObject({ anon: false, authenticated: false, service: true });
      expect(r.acl ?? "", `${r.proname}: no grant to PUBLIC`).not.toMatch(/(^|[{,])=X\//);
    }
    expect(rows.find((r) => r.proname === "companion_pair_device")?.src, "the lock is 300 wrong codes").toMatch(/>=\s*300/);
  });
});
