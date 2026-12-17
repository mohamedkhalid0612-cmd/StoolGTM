/**
 * LIVE tests for the outreach workspace, phase A (CR-015; milestone-05b-outreach C15-S01; NFR-SEC-1/2/4, ERR-CO-025). Pattern and skip rules of tests/security/rls-m5.test.ts.
 *
 * TWO GROUPS, each skipped with a printed reason when what it needs is missing (a skip is never a pass):
 *   1. "the server reads and writes, the guard refuses" (Data API). Needs the three Supabase variables AND the migrations 20261215010000 (the table) and 20261215030000 (the grants and
 *      the guard trigger) applied. Proves: NO signed-in user (anon or authenticated, any role, any organization) reads, inserts, updates or deletes a row of `outreach_messages`
 *      through the Data API (rows filtered out or the request denied, and the table is the same afterwards); the guard trigger refuses, through the service-role client, an insert for a
 *      draft that is not EXPORTED, a draft or a company of another organization, a draft that belongs to a different company, an outcome outside the list, an outcome without
 *      outcome_at (or outcome_by), a follow-up date kept with REPLIED, MEETING or BOUNCED, a channel outside email and linkedin, and an update that changes sent_on, channel, org_id,
 *      draft_id, company_id (also created_at and who marked it). Each refused write leaves the table unchanged; the legal rows and updates are accepted (controls).
 *   2. "routes" (the running app). Needs APP_BASE_URL too. Proves: another organization's draft, message and company answer 404 on every new route, identical to an id that does not
 *      exist, the attempt is audited as CROSS_ORG_ACCESS_DENIED in the CALLER's organization, nothing changes in the owner's organization, the other organization's list and numbers show
 *      none of it, and the organization, the company and the person are never taken from the request body.
 *
 * Rows are seeded with the secret key in test organizations only (tests/support refuses anything else); the harness deletes everything in afterAll.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";
import { seedDraft } from "../support/m5";
import { NO_SUCH_UUID, addDaysIso, markSent, markSentRaw, utcToday } from "../support/cr015";

const skipDb = skipReason(false);
const skipApp = skipReason(true);
announceSkip("rls-cr015 (Data API and guard)", skipDb);
announceSkip("rls-cr015 (routes)", skipApp);

interface World {
  h: Harness;
  orgA: string;
  orgB: string;
  adminA: TestClient;
  reviewerA: TestClient;
  researcherA: TestClient;
  adminB: TestClient;
  reviewerB: TestClient;
  researcherB: TestClient;
  gbA: string;
  gbA2: string;
  gbB: string;
  /** A fresh draft in the state `state` (default EXPORTED) for a company of an organization. */
  draft(org: string, company: string, approver: TestClient, state?: "EXPORTED" | "DRAFT_READY" | "APPROVED"): Promise<string>;
  /** A valid row for `outreach_messages` (a new EXPORTED draft of company gbA in org A) with the given overrides. */
  validRow(over?: Record<string, unknown>): Promise<Record<string, unknown>>;
  insert(row: Record<string, unknown>): Promise<HttpResult>;
  patch(org: string, id: string, body: Record<string, unknown>): Promise<HttpResult>;
  /** Every outreach row of both organizations, as one string (compared before and after a refused write). */
  snapshot(): Promise<string>;
}

async function world(prefix: string): Promise<World> {
  const h = createHarness(live!, { appBase });
  const orgA = (await h.createTestOrg(`${prefix}a`)).id;
  const orgB = (await h.createTestOrg(`${prefix}b`)).id;
  const mk = async (org: string, roles: ("admin" | "researcher" | "reviewer")[]) => h.clientFor(await h.createTestUser(org, roles));
  const adminA = await mk(orgA, ["admin"]);
  const reviewerA = await mk(orgA, ["reviewer"]);
  const researcherA = await mk(orgA, ["researcher"]);
  const adminB = await mk(orgB, ["admin"]);
  const reviewerB = await mk(orgB, ["reviewer"]);
  const researcherB = await mk(orgB, ["researcher"]);
  const company = async (org: string, name: string) => {
    const r = await h.service("POST", "/companies", { org_id: org, name, domain_normalized: `${name.toLowerCase().replace(/[^a-z0-9]/g, "")}-${h.runId}.example`, country: "GB", source_of_record: "test", collected_on: "2026-11-01", status: "RESEARCHED" }, "return=representation");
    const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
    if (!id) throw new Error(`seed company: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    return id;
  };
  const gbA = await company(orgA, "c15 gb one");
  const gbA2 = await company(orgA, "c15 gb two");
  const gbB = await company(orgB, "c15 gb other org");
  const versions = new Map<string, number>();
  const draft: World["draft"] = async (org, companyId, approver, state = "EXPORTED") => {
    const version = (versions.get(companyId) ?? 0) + 1;
    versions.set(companyId, version);
    return seedDraft(
      { h, org: { id: org, name: "" } },
      {
        companyId,
        subject: "A note about your new site",
        segments: [{ type: "statement", text: "You opened a new site in Leeds.", fact_ids: ["f1"] }, { type: "question", text: "Are you hiring?", fact_ids: [] }],
        evidence: [],
        state,
        version,
        approvedBy: state === "DRAFT_READY" ? undefined : approver.user.id,
      },
    );
  };
  const validRow: World["validRow"] = async (over = {}) => ({ org_id: orgA, company_id: gbA, draft_id: await draft(orgA, gbA, reviewerA), channel: "email", sent_on: utcToday(), sent_by: reviewerA.user.id, ...over });
  const insert: World["insert"] = (row) => h.service("POST", "/outreach_messages", row, "return=representation");
  const patch: World["patch"] = (org, id, body) => h.service("PATCH", `/outreach_messages?org_id=eq.${org}&id=eq.${id}`, body, "return=representation");
  const snapshot: World["snapshot"] = async () => JSON.stringify(await h.readAdmin("outreach_messages", `select=*&org_id=in.(${orgA},${orgB})&order=id`));
  return { h, orgA, orgB, adminA, reviewerA, researcherA, adminB, reviewerB, researcherB, gbA, gbA2, gbB, draft, validRow, insert, patch, snapshot };
}

const idOf = (r: HttpResult): string => {
  const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
  if (!id) throw new Error(`no row returned: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  return id;
};

// =====================================================================================================================
// 1. Data API and the guard trigger
// =====================================================================================================================
describe.skipIf(!!skipDb)("CR-015 outreach_messages: users read and write nothing, the guard refuses (live, Data API)", () => {
  let w: World;
  let table = false;
  const today = utcToday();

  /** The guard (or a table check) answers with a check violation (23514) in the 4xx range. `says` names the rule that fired, so a refusal for another reason does not pass. */
  const refused = (r: HttpResult, label: string, says?: RegExp) => {
    expect(r.status, `${label} must be refused (HTTP ${r.status}: ${r.text.slice(0, 200)}). Are the CR-015 migrations applied?`).toBeGreaterThanOrEqual(400);
    expect(r.status, label).toBeLessThan(500);
    if (r.status === 400 && r.json && typeof r.json === "object") expect((r.json as { code?: string }).code, `${label}: ${r.text.slice(0, 160)}`).toBe("23514");
    if (says) expect(r.text, `${label}: the refusal names its rule`).toMatch(says);
  };
  const allowed = (r: HttpResult, label: string) => expect(r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 200)}`).toBeLessThan(300);
  /** One refused write: the same table before and after. */
  const refusedInsert = async (over: Record<string, unknown>, label: string, says?: RegExp) => {
    const row = await w.validRow(over);
    const before = await w.snapshot();
    refused(await w.insert(row), label, says);
    expect(await w.snapshot(), `${label}: the table is unchanged`).toBe(before);
  };
  const refusedPatch = async (org: string, id: string, body: Record<string, unknown>, label: string, says?: RegExp) => {
    const before = await w.snapshot();
    refused(await w.patch(org, id, body), label, says);
    expect(await w.snapshot(), `${label}: the table is unchanged`).toBe(before);
  };

  beforeAll(async () => {
    w = await world("c15db");
    table = (await w.h.service("GET", "/outreach_messages?select=id&limit=1")).status === 200;
    if (!table) console.warn("[rls-cr015] outreach_messages not found: the Data API tests SKIP (apply supabase/migrations/20261215010000 and 20261215030000)");
  }, 300_000);
  afterAll(async () => { await w?.h.cleanup(); }, 180_000);

  // ---- no user read ------------------------------------------------------------------------------------------------
  /** A Data API read gives either a permission error (no grant) or an empty list (RLS, no policy): never a row, never an id. */
  const nothingRead = (r: HttpResult, label: string, secrets: string[]) => {
    const rows = Array.isArray(r.json) ? (r.json as unknown[]) : [];
    expect(r.status === 200 ? rows.length : r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 160)}`).toBe(r.status === 200 ? 0 : r.status);
    if (r.status !== 200) expect(r.status, label).toBeGreaterThanOrEqual(400);
    for (const s of secrets) expect(r.text, `${label} leaked ${s}`).not.toContain(s);
  };

  it("no member of ANY role reads a sent message through the Data API: not their own organization's rows, not by id, not the user-id columns; anon reads none either", async (ctx) => {
    if (!table) return ctx.skip();
    const a = idOf(await w.insert(await w.validRow()));
    const b = idOf(await w.insert(await w.validRow({ org_id: w.orgB, company_id: w.gbB, draft_id: await w.draft(w.orgB, w.gbB, w.reviewerB), sent_by: w.reviewerB.user.id })));
    const secrets = [a, b, w.reviewerA.user.id, w.reviewerB.user.id, w.gbA, w.gbB];
    for (const c of [w.adminA, w.reviewerA, w.researcherA, w.adminB, w.reviewerB, w.researcherB]) {
      const who = `${c.user.roles.join("+")} of ${c.user.orgId === w.orgA ? "A" : "B"}`;
      nothingRead(await c.rest("GET", "/outreach_messages?select=id,org_id,company_id,draft_id"), `${who}: list`, secrets);
      nothingRead(await c.rest("GET", "/outreach_messages?select=*"), `${who}: select *`, secrets);
      nothingRead(await c.rest("GET", `/outreach_messages?select=id&id=eq.${a}`), `${who}: by id`, secrets);
      nothingRead(await c.rest("GET", "/outreach_messages?select=sent_by,outcome_by"), `${who}: user-id columns`, secrets);
      nothingRead(await c.rest("GET", "/outreach_messages?select=outcome,follow_up_on,channel"), `${who}: outcome columns`, secrets);
    }
    const anon = w.h.clientFor(w.adminA.user, { accessToken: null });
    nothingRead(await anon.rest("GET", "/outreach_messages?select=*"), "anon: select *", secrets);
    nothingRead(await anon.rest("GET", `/outreach_messages?select=id&id=eq.${a}`), "anon: by id", secrets);
  }, 300_000);

  // ---- no user write -----------------------------------------------------------------------------------------------
  it("no user session (admin, reviewer, researcher, of either organization) and no anonymous request can insert, update or delete a row: every write goes through the server, and the table is the same afterwards", async (ctx) => {
    if (!table) return ctx.skip();
    const id = idOf(await w.insert(await w.validRow({ follow_up_on: addDaysIso(today, 3) })));
    const before = await w.snapshot();
    const anon = w.h.clientFor(w.adminA.user, { accessToken: null });
    for (const c of [w.adminA, w.reviewerA, w.researcherA, w.adminB, w.reviewerB, anon]) {
      const who = c === anon ? "anon" : c.user.roles.join("+");
      const ins = await c.rest("POST", "/outreach_messages", await w.validRow(), "return=representation");
      expect(ins.status, `insert by ${who}`).toBeGreaterThanOrEqual(400);
      const upd = await c.rest("PATCH", `/outreach_messages?id=eq.${id}`, { outcome: "REPLIED", outcome_at: new Date().toISOString(), outcome_by: c.user.id, follow_up_on: null }, "return=representation");
      expect(upd.text, `update by ${who} must return no row`).not.toContain(id);
      const upd2 = await c.rest("PATCH", `/outreach_messages?id=eq.${id}`, { follow_up_on: addDaysIso(today, 9) }, "return=representation");
      expect(upd2.text, `follow-up update by ${who} must return no row`).not.toContain(id);
      const del = await c.rest("DELETE", `/outreach_messages?id=eq.${id}`, undefined, "return=representation");
      expect(del.text, `delete by ${who} must return no row`).not.toContain(id);
    }
    expect(await w.snapshot(), "nothing was inserted, changed or deleted").toBe(before);
  }, 300_000);

  // ---- the guard: insert ---------------------------------------------------------------------------------------------
  it("the guard accepts a legal row (control): an EXPORTED draft of the company, in its own organization, with the email or linkedin channel", async (ctx) => {
    if (!table) return ctx.skip();
    allowed(await w.insert(await w.validRow()), "email");
    allowed(await w.insert(await w.validRow({ channel: "linkedin" })), "linkedin");
    allowed(await w.insert(await w.validRow({ follow_up_on: addDaysIso(today, 5) })), "with a follow-up date");
    allowed(await w.insert(await w.validRow({ outcome: "NO_REPLY", outcome_at: new Date().toISOString(), outcome_by: w.reviewerA.user.id, follow_up_on: addDaysIso(today, 5) })), "NO_REPLY keeps a follow-up date");
  }, 300_000);

  it("an insert for a draft that is not EXPORTED is refused: DRAFT_READY and APPROVED (only a draft that left the product can be marked as sent)", async (ctx) => {
    if (!table) return ctx.skip();
    for (const state of ["DRAFT_READY", "APPROVED"] as const) {
      await refusedInsert({ draft_id: await w.draft(w.orgA, w.gbA, w.reviewerA, state) }, `a ${state} draft`, /copied or exported/);
    }
  }, 300_000);

  it("an insert that mixes organizations or companies is refused: a company of another organization, a draft of another organization, a draft that belongs to a different company, a draft that does not exist", async (ctx) => {
    if (!table) return ctx.skip();
    const ownDraft = await w.draft(w.orgA, w.gbA, w.reviewerA);
    await refusedInsert({ draft_id: ownDraft, company_id: w.gbB }, "a company of another organization", /company of its own organization/);
    await refusedInsert({ draft_id: await w.draft(w.orgB, w.gbB, w.reviewerB) }, "a draft of another organization", /draft of its own organization/);
    await refusedInsert({ draft_id: ownDraft, company_id: w.gbA2 }, "a draft that belongs to a different company", /company of its draft/);
    await refusedInsert({ draft_id: NO_SUCH_UUID }, "a draft that does not exist");
    await refusedInsert({ org_id: w.orgB }, "the organization of the row is not the draft's", /own organization/);
  }, 300_000);

  it("an insert with a bad outcome is refused: outside the list, without outcome_at, without outcome_by, or an outcome_at with no outcome", async (ctx) => {
    if (!table) return ctx.skip();
    const at = new Date().toISOString();
    const by = w.reviewerA.user.id;
    for (const outcome of ["SENT", "replied", "MAYBE"]) await refusedInsert({ outcome, outcome_at: at, outcome_by: by }, `outcome ${outcome}`, /REPLIED, MEETING, NO_REPLY, BOUNCED or none/);
    await refusedInsert({ outcome: "REPLIED" }, "an outcome without outcome_at", /outcome_at and outcome_by|an outcome is set together with outcome_at|an outcome set by a person needs outcome_by/);
    await refusedInsert({ outcome: "NO_REPLY", outcome_by: by }, "an outcome without outcome_at, with the person", /outcome_at and outcome_by|an outcome is set together with outcome_at|an outcome set by a person needs outcome_by/);
    await refusedInsert({ outcome: "NO_REPLY", outcome_at: at }, "an outcome without outcome_by", /outcome_at and outcome_by|an outcome is set together with outcome_at|an outcome set by a person needs outcome_by/);
    await refusedInsert({ outcome_at: at }, "outcome_at with no outcome", /cleared together/);
    await refusedInsert({ outcome_by: by }, "outcome_by with no outcome", /cleared together/);
  }, 300_000);

  it("an insert that keeps a follow-up date with REPLIED, MEETING or BOUNCED is refused (they end the reminders)", async (ctx) => {
    if (!table) return ctx.skip();
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED"]) {
      await refusedInsert({ outcome, outcome_at: new Date().toISOString(), outcome_by: w.reviewerA.user.id, follow_up_on: today }, `${outcome} with a follow-up date`, /clears the follow-up date/);
    }
  }, 300_000);

  it("an insert with a channel other than email or linkedin is refused", async (ctx) => {
    if (!table) return ctx.skip();
    for (const channel of ["sms", "EMAIL", "", "phone"]) await refusedInsert({ channel }, `channel "${channel}"`);
    await refusedInsert({ channel: null }, "no channel");
  }, 300_000);

  it("a second row for a draft that already has one is refused (one message per draft)", async (ctx) => {
    if (!table) return ctx.skip();
    const first = await w.validRow();
    allowed(await w.insert(first), "the first row");
    const before = await w.snapshot();
    const dup = await w.insert({ ...first, channel: "linkedin" });
    expect(dup.status, `a duplicate must be refused (HTTP ${dup.status}: ${dup.text.slice(0, 160)})`).toBeGreaterThanOrEqual(400);
    expect(dup.status).toBeLessThan(500);
    expect(await w.snapshot()).toBe(before);
  }, 300_000);

  // ---- the guard: update --------------------------------------------------------------------------------------------
  it("an update that changes sent_on, channel, org_id, draft_id or company_id is refused, and so is a change of created_at or of who marked it; each leaves the table unchanged", async (ctx) => {
    if (!table) return ctx.skip();
    const id = idOf(await w.insert(await w.validRow({ follow_up_on: addDaysIso(today, 3), sent_on: addDaysIso(today, -2) })));
    const other = await w.draft(w.orgA, w.gbA, w.reviewerA);
    await refusedPatch(w.orgA, id, { sent_on: addDaysIso(today, -1) }, "sent_on changed", /sent_on cannot be changed/);
    await refusedPatch(w.orgA, id, { channel: "linkedin" }, "channel changed", /channel cannot be changed/);
    await refusedPatch(w.orgA, id, { org_id: w.orgB }, "org_id changed", /org_id cannot be changed/);
    await refusedPatch(w.orgA, id, { draft_id: other }, "draft_id changed", /draft_id cannot be changed/);
    await refusedPatch(w.orgA, id, { company_id: w.gbA2 }, "company_id changed", /company_id cannot be changed/);
    await refusedPatch(w.orgA, id, { company_id: w.gbB }, "company_id changed to another organization's", /company_id cannot be changed/);
    await refusedPatch(w.orgA, id, { created_at: "2020-01-01T00:00:00Z" }, "created_at changed", /created_at cannot be changed/);
    await refusedPatch(w.orgA, id, { sent_by: w.adminA.user.id }, "who marked it changed", /sent_by cannot be changed/);
    // the control: a legal update still works (the follow-up date moves)
    allowed(await w.patch(w.orgA, id, { follow_up_on: addDaysIso(today, 6) }), "a follow-up date change");
  }, 300_000);

  it("an update with a bad outcome is refused: outside the list, no time or person, a follow-up date kept, an outcome cleared without its time; the legal updates work", async (ctx) => {
    if (!table) return ctx.skip();
    const withDate = idOf(await w.insert(await w.validRow({ follow_up_on: addDaysIso(today, 3) })));
    const at = new Date().toISOString();
    const by = w.reviewerA.user.id;
    await refusedPatch(w.orgA, withDate, { outcome: "SENT", outcome_at: at, outcome_by: by }, "an outcome outside the list", /REPLIED, MEETING, NO_REPLY, BOUNCED or none/);
    await refusedPatch(w.orgA, withDate, { outcome: "NO_REPLY" }, "an outcome without outcome_at", /outcome_at and outcome_by|an outcome is set together with outcome_at|an outcome set by a person needs outcome_by/);
    await refusedPatch(w.orgA, withDate, { outcome: "NO_REPLY", outcome_at: at }, "an outcome without outcome_by", /outcome_at and outcome_by|an outcome is set together with outcome_at|an outcome set by a person needs outcome_by/);
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED"]) {
      await refusedPatch(w.orgA, withDate, { outcome, outcome_at: at, outcome_by: by }, `${outcome} with the follow-up date still set`, /clears the follow-up date/);
    }
    // legal: an outcome that ends the reminders is set together with the cleared date
    allowed(await w.patch(w.orgA, withDate, { outcome: "REPLIED", outcome_at: at, outcome_by: by, follow_up_on: null }), "REPLIED with the date cleared");
    // an outcome cleared but its time and person left behind is refused; cleared together it works
    await refusedPatch(w.orgA, withDate, { outcome: null }, "the outcome cleared, its time and person left behind", /cleared together/);
    await refusedPatch(w.orgA, withDate, { outcome: null, outcome_at: null }, "the outcome and its time cleared, the person left behind", /cleared together/);
    allowed(await w.patch(w.orgA, withDate, { outcome: null, outcome_at: null, outcome_by: null }), "the outcome cleared together with its time and person");
    // a follow-up date cannot be set back while the outcome ends the reminders
    allowed(await w.patch(w.orgA, withDate, { outcome: "MEETING", outcome_at: at, outcome_by: by }), "MEETING (the date is already cleared)");
    await refusedPatch(w.orgA, withDate, { follow_up_on: addDaysIso(today, 2) }, "a follow-up date set while the outcome is MEETING", /clears the follow-up date/);
    // NO_REPLY allows a date
    allowed(await w.patch(w.orgA, withDate, { outcome: "NO_REPLY", outcome_at: at, outcome_by: by, follow_up_on: addDaysIso(today, 2) }), "NO_REPLY with a date");
  }, 300_000);
});

// =====================================================================================================================
// 2. The routes (needs the running app with the CR-015 routes)
// =====================================================================================================================
describe.skipIf(!!skipApp)("CR-015 outreach routes: another organization's ids are 404, audited, and change nothing (live, needs the app with the CR-015 routes)", () => {
  let w: World;
  let routes = false;
  let msgA = "";
  let draftA = "";
  let draftA2 = "";
  let draftB = "";

  const crossAudits = (org: string) => w.h.auditEvents(org, "CROSS_ORG_ACCESS_DENIED");
  const outreachAudits = async (org: string) => (await w.h.readAdmin<{ id: number }>("audit_events", `select=id&org_id=eq.${org}&action=in.(OUTREACH_MARKED_SENT,OUTREACH_OUTCOME_SET,OUTREACH_FOLLOW_UP_SET)`)).length;
  const draftState = async (id: string) => (await w.h.readAdmin<{ state: string }>("drafts", `select=state&id=eq.${id}`))[0]?.state;

  beforeAll(async () => {
    w = await world("c15rt");
    routes = (await w.adminA.app("GET", "/api/outreach")).status === 200;
    if (!routes) {
      console.warn("[rls-cr015] GET /api/outreach is not 200 for an admin: the app does not have the CR-015 routes or the migrations are not applied; route tests SKIP");
      return;
    }
    draftA = await w.draft(w.orgA, w.gbA, w.reviewerA);
    draftA2 = await w.draft(w.orgA, w.gbA2, w.reviewerA);
    draftB = await w.draft(w.orgB, w.gbB, w.reviewerB);
    msgA = (await markSent(w.reviewerA, draftA, { channel: "email", follow_up_on: addDaysIso(utcToday(), 3) })).id;
  }, 300_000);
  afterAll(async () => { await w?.h.cleanup(); }, 180_000);

  it("every new route answers 404 for another organization's draft, message and company, identical to an id that does not exist; each attempt is audited as CROSS_ORG_ACCESS_DENIED in the caller's organization; nothing changes in organization A (C15-S01)", async (ctx) => {
    if (!routes) return ctx.skip();
    const snapA = JSON.stringify(await w.h.readAdmin("outreach_messages", `select=*&org_id=eq.${w.orgA}&order=id`));
    const outreachAuditsA = await outreachAudits(w.orgA);
    const stateA2 = await draftState(draftA2);
    type Call = { label: string; method: string; path: (id: string) => string; real: string; body?: unknown; target: string; writes: boolean };
    const calls: Call[] = [
      { label: "POST /api/drafts/[id]/sent", method: "POST", path: (id) => `/api/drafts/${id}/sent`, real: draftA2, body: { channel: "email" }, target: "draft", writes: true },
      { label: "PUT /api/outreach/[id]/outcome", method: "PUT", path: (id) => `/api/outreach/${id}/outcome`, real: msgA, body: { outcome: "REPLIED" }, target: "outreach_message", writes: true },
      { label: "PUT /api/outreach/[id]/follow-up", method: "PUT", path: (id) => `/api/outreach/${id}/follow-up`, real: msgA, body: { follow_up_on: null }, target: "outreach_message", writes: true },
      { label: "GET /api/companies/[id]/outreach", method: "GET", path: (id) => `/api/companies/${id}/outreach`, real: w.gbA, target: "company", writes: false },
    ];
    for (const c of [w.adminB, w.reviewerB, w.researcherB]) {
      const mayWrite = c.user.roles.includes("admin") || c.user.roles.includes("reviewer");
      for (const call of calls) {
        const who = `${c.user.roles.join("+")} of B: ${call.label}`;
        if (call.writes && !mayWrite) {
          // the role is checked first: a Researcher is 403 for both ids, which is the role rule (CR015-A02), not the isolation rule
          expectApiError(await c.app(call.method, call.path(call.real), call.body), 403, "FORBIDDEN");
          continue;
        }
        const crossBefore = (await crossAudits(w.orgB)).length;
        const real = await c.app(call.method, call.path(call.real), call.body);
        expectCrossOrgDenied(real, await c.app(call.method, call.path(NO_SUCH_UUID), call.body));
        const crossAfter = await crossAudits(w.orgB);
        expect(crossAfter.length, `${who}: one CROSS_ORG_ACCESS_DENIED row for the real id, none for the unknown id`).toBe(crossBefore + 1);
        expect(crossAfter[crossAfter.length - 1], who).toMatchObject({ actor: c.user.id, target_type: call.target, target_id: call.real });
        // the attempt is audited in the CALLER's organization only
        expect((await crossAudits(w.orgA)).filter((r) => r.target_id === call.real), `${who}: nothing in organization A's log`).toEqual([]);
      }
    }
    // organization A is untouched
    expect(JSON.stringify(await w.h.readAdmin("outreach_messages", `select=*&org_id=eq.${w.orgA}&order=id`)), "no outreach row of A changed").toBe(snapA);
    expect(await outreachAudits(w.orgA), "no OUTREACH_* audit row was added to A").toBe(outreachAuditsA);
    expect(await draftState(draftA2), "the draft was not touched").toBe(stateA2);
    expect(await w.h.readAdmin("outreach_messages", `select=id&draft_id=eq.${draftA2}`), "nothing was marked as sent").toEqual([]);
  }, 400_000);

  it("the other organization's list, company page and Home numbers show none of organization A's messages", async (ctx) => {
    if (!routes) return ctx.skip();
    for (const c of [w.adminB, w.reviewerB, w.researcherB]) {
      const list = await c.app("GET", "/api/outreach");
      expect(list.status).toBe(200);
      expect(list.json).toMatchObject({ items: [], counts: { all: 0, no_outcome: 0, due: 0 } });
      for (const secret of [msgA, draftA, w.gbA, w.reviewerA.user.id]) expect(list.text, "the list of B leaks nothing of A").not.toContain(secret);
      const summary = await c.app("GET", "/api/dashboard/summary");
      expect(summary.status).toBe(200);
      expect((summary.json as { outreach?: unknown }).outreach, "B's numbers: one company (a lead), nobody contacted").toEqual({ leads_total: 1, contacted: 0, replied: 0, meetings: 0, follow_ups_due: 0 });
    }
    // and organization A sees its own message
    const a = await w.adminA.app("GET", "/api/outreach");
    expect((a.json as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([msgA]);
  }, 120_000);

  it("the organization, the company and the person come from the session, never from the body: a body that names another organization, company, draft or person is a plain 400 and nothing is stored", async (ctx) => {
    if (!routes) return ctx.skip();
    const before = await w.h.readAdmin("outreach_messages", `select=id&order=id&org_id=in.(${w.orgA},${w.orgB})`);
    for (const extra of [{ org_id: w.orgB }, { company_id: w.gbB }, { draft_id: draftB }, { sent_by: w.adminB.user.id }, { contact_name: "Jane Doe" }, { contact_email: "jane@example.com" }, { linkedin_url: "https://www.linkedin.com/in/jane" }]) {
      expectApiError(await markSentRaw(w.reviewerA, draftA2, { channel: "email", ...extra }), 400, "VALIDATION_FAILED");
    }
    expect(await w.h.readAdmin("outreach_messages", `select=id&order=id&org_id=in.(${w.orgA},${w.orgB})`)).toEqual(before);
    // B's draft was never marked by naming it in a body
    expect(await w.h.readAdmin("outreach_messages", `select=id&draft_id=eq.${draftB}`), "B's draft was not marked by naming it in the body").toEqual([]);
  }, 300_000);
});
