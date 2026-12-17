/**
 * LIVE tests for the follow-up draft of CR-015 phase D (project-docs/cr015-kickoff.md decisions 11 to 13 and "Phase D design" D1, D2, D4, D7, D8; NFR-SEC-1/2/4, ERR-CO-025). Pattern and skip rules of
 * tests/security/rls-cr015-campaigns.test.ts and tests/security/rls-m5.test.ts. WS-QA.
 *
 * THREE GROUPS, each skipped with a printed reason when what it needs is missing (a skip is never a pass):
 *   1. "the Data API reads and writes nothing, the drafts guard refuses" (Data API, secret key). Needs the three Supabase variables AND the migrations 20261215110000 (the columns `sequence` and
 *      `parent_draft_id`, the keys) and 20261215130000 (the guard) applied. Proves:
 *      - the M5 rule still holds with the new columns present: NO signed-in user (any role of either organization) and no anonymous request reads a draft through the Data API (list, select=*, by id,
 *        the new columns, a `sequence=eq.2` filter, the user-id columns, the text columns), inserts one, changes one (also `sequence` and `parent_draft_id`) or deletes one; the table is the same after;
 *      - the guard refuses, through the service-role client, each with ITS OWN message and with the tables unchanged: a sequence outside 1 and 2, a first message with a parent, a follow-up without a
 *        parent, a parent that does not exist, a parent of another organization, a parent of another company, a parent that is itself a follow-up, a parent that is not EXPORTED, a parent that was
 *        exported but never marked as sent, a parent whose outcome is REPLIED, MEETING or BOUNCED (NO_REPLY and no outcome are accepted), a change of `sequence` and a change of `parent_draft_id`;
 *      - a state move of an existing follow-up (reject, void) is never refused because of a LATER reply, meeting or bounce; `edit_draft_version` keeps a follow-up a follow-up of the same parent
 *        (a new version of sequence 2), and its new version is refused by the guard when the first message has a reply by then (and the old version stays as it was);
 *      - the version key is (company_id, sequence, version): a second version 1 of one chain is refused (23505, `drafts_company_sequence_version_key`), version 1 of sequence 2 next to version 1 of
 *        sequence 1 is accepted, and the old key is not what refuses anything;
 *      - `edit_draft_version` is not executable by anon or a signed-in user (the call is refused and changes nothing), and the service role can call it.
 *   2. "the catalog" (optional): needs SUPABASE_ACCESS_TOKEN too (read-only SELECTs on pg_catalog through the Management API). Proves the column types and defaults, the definitions of
 *      `drafts_sequence_chk`, `drafts_follow_up_chk` and `drafts_company_sequence_version_key`, that `drafts_company_id_version_key` is gone, the foreign key has no cascade, the grants of
 *      `edit_draft_version` (service_role only) and that the guard trigger is enabled and holds the phase D block. The same rules are proven by behaviour in group 1.
 *   3. "routes" (the running app, mock AI). Needs APP_BASE_URL and M5_READY=1 too. Proves: another organization's outreach id on POST /api/drafts/follow-up answers 404, byte-identical to an id that
 *      does not exist, audited in the CALLER's log only, nothing written in either organization; the real edit route keeps a follow-up a follow-up of the same parent; and ONE concurrency case:
 *      two simultaneous requests for the same message never make two rows with one (company, sequence, version) and never answer a 5xx.
 *
 * Rows are seeded with the secret key in test organizations only (tests/support refuses anything else); the harness deletes everything in afterAll (the self-referencing foreign key of
 * `parent_draft_id` has no cascade: the delete of the organization removes parent and follow-up in one statement, and a cleanup that fails here is itself a finding).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { editDraft, getDraft, makeM5World, seedDraft, type M5World } from "../support/m5";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";
import {
  NO_SUCH_UUID, allAuditRows, auditCount, catalogQuery, catalogSkipReason, chainLabels, cr015SkipReason, dbChain, followUpRaw, requestFollowUp, seedSentFirst, utcToday, worldPrint,
} from "../support/cr015";

const skipDb = skipReason(false);
const skipCatalog = skipDb ?? catalogSkipReason();
const skipApp = cr015SkipReason(true);
announceSkip("rls-cr015-followup (Data API and guard)", skipDb);
announceSkip("rls-cr015-followup (catalog)", skipCatalog);
announceSkip("rls-cr015-followup (routes)", skipApp);

const today = utcToday();
const SEGMENTS = [{ type: "statement", text: "You opened a new site in Leeds.", fact_ids: ["f1"] }, { type: "question", text: "Are you hiring?", fact_ids: [] }];
const SUBJECT = "A short follow-up to my earlier note";
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The refusal names ITS rule: the guard's message as the whole `message` of the error, so a message that only starts like another one does not pass. */
const says = (message: string): RegExp => new RegExp(`"message":"${escapeRe(message)}"`);

// =====================================================================================================================
// 1. Data API and the guard
// =====================================================================================================================
describe.skipIf(!!skipDb)("CR-015 phase D: drafts with a sequence and a parent: users read and write nothing, the guard refuses, the keys are per sequence (live, Data API)", () => {
  let h: Harness;
  let orgA = "";
  let orgB = "";
  let adminA: TestClient;
  let reviewerA: TestClient;
  let researcherA: TestClient;
  let adminB: TestClient;
  let reviewerB: TestClient;
  let researcherB: TestClient;
  let ready = false;
  let counter = 0;

  interface Chain { org: string; company: string; first: string; outreach: string | null; approver: TestClient }
  const idOf = (r: HttpResult): string => {
    const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
    if (!id) throw new Error(`no row returned: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    return id;
  };
  const company = async (org: string, tag: string): Promise<string> => {
    counter += 1;
    const slug = tag.toLowerCase().replace(/[^a-z0-9]/g, "");
    return idOf(await h.service("POST", "/companies", { org_id: org, name: `c15d ${tag} ${counter}`, domain_normalized: `${slug}${counter}-${h.runId}.example`, country: "GB", source_of_record: "test", collected_on: "2026-11-01", status: "RESEARCHED" }, "return=representation"));
  };
  /**
   * A first message in a company (new unless `company` is given): the draft in the state `state` (EXPORTED by default, through the legal steps), and, when it is EXPORTED and `sent` is not
   * false, the sent record that marking it as sent makes (an outcome is set the way the route sets it: with its time and its person).
   */
  const chain = async (org: string, approver: TestClient, o: { state?: "EXPORTED" | "DRAFT_READY" | "APPROVED"; sent?: boolean; outcome?: string | null; company?: string; tag?: string } = {}): Promise<Chain> => {
    const state = o.state ?? "EXPORTED";
    const co = o.company ?? (await company(org, o.tag ?? "chain"));
    const first = await seedDraft({ h, org: { id: org, name: "" } }, { companyId: co, subject: "A note about your new site", segments: SEGMENTS as never, evidence: [], state, version: 1, approvedBy: approver.user.id });
    let outreach: string | null = null;
    if (state === "EXPORTED" && o.sent !== false) {
      const r = await h.service("POST", "/outreach_messages", { org_id: org, company_id: co, draft_id: first, channel: "email", sent_on: today, sent_by: approver.user.id }, "return=representation");
      outreach = idOf(r);
      if (o.outcome) {
        const p = await h.service("PATCH", `/outreach_messages?org_id=eq.${org}&id=eq.${outreach}`, { outcome: o.outcome, outcome_at: new Date().toISOString(), outcome_by: approver.user.id });
        if (p.status >= 300) throw new Error(`setting the outcome ${o.outcome}: HTTP ${p.status} ${p.text.slice(0, 200)}`);
      }
    }
    return { org, company: co, first, outreach, approver };
  };
  const followRow = (c: Chain, over: Record<string, unknown> = {}): Record<string, unknown> => ({
    org_id: c.org, company_id: c.company, version: 1, sequence: 2, parent_draft_id: c.first, subject: SUBJECT, segments: SEGMENTS, validator_result: { passed: true, failures: [] }, evidence: [], state: "DRAFT_READY", ...over,
  });
  const insertDraft = (row: Record<string, unknown>): Promise<HttpResult> => h.service("POST", "/drafts", row, "return=representation");
  const patchDraft = (org: string, id: string, body: Record<string, unknown>): Promise<HttpResult> => h.service("PATCH", `/drafts?org_id=eq.${org}&id=eq.${id}`, body, "return=representation");
  const setOutcome = async (c: Chain, outcome: string): Promise<void> => {
    const p = await h.service("PATCH", `/outreach_messages?org_id=eq.${c.org}&id=eq.${c.outreach}`, { outcome, outcome_at: new Date().toISOString(), outcome_by: c.approver.user.id });
    if (p.status >= 300) throw new Error(`setting the outcome ${outcome}: HTTP ${p.status} ${p.text.slice(0, 200)}`);
  };
  /** Every draft and every sent message of both organizations, as one string (compared before and after a refused write). */
  const snapshot = async (): Promise<string> =>
    JSON.stringify([await h.readAdmin("drafts", `select=*&org_id=in.(${orgA},${orgB})&order=id`), await h.readAdmin("outreach_messages", `select=*&org_id=in.(${orgA},${orgB})&order=id`)]);

  /** The guard (or a table constraint) answers with a check violation (23514, HTTP 400); a unique key with 23505 (HTTP 409). `rule` names the rule that fired. */
  const refused = (r: HttpResult, label: string, rule: RegExp, sqlstate: "23514" | "23505" = "23514") => {
    expect(r.status, `${label} must be refused (HTTP ${r.status}: ${r.text.slice(0, 200)}). Are the CR-015 phase D migrations applied?`).toBeGreaterThanOrEqual(400);
    expect(r.status, label).toBeLessThan(500);
    if (r.json && typeof r.json === "object") expect((r.json as { code?: string }).code, `${label}: ${r.text.slice(0, 200)}`).toBe(sqlstate);
    expect(r.text, `${label}: the refusal names its rule`).toMatch(rule);
  };
  const allowed = (r: HttpResult, label: string) => expect(r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 200)}`).toBeLessThan(300);
  const refusedInsert = async (row: Record<string, unknown>, label: string, rule: RegExp, sqlstate?: "23514" | "23505") => {
    const before = await snapshot();
    refused(await insertDraft(row), label, rule, sqlstate);
    expect(await snapshot(), `${label}: the tables are unchanged`).toBe(before);
  };
  const refusedPatch = async (org: string, id: string, body: Record<string, unknown>, label: string, rule: RegExp) => {
    const before = await snapshot();
    refused(await patchDraft(org, id, body), label, rule);
    expect(await snapshot(), `${label}: the tables are unchanged`).toBe(before);
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    orgA = (await h.createTestOrg("c15fda")).id;
    orgB = (await h.createTestOrg("c15fdb")).id;
    const mk = async (org: string, roles: ("admin" | "researcher" | "reviewer")[]) => h.clientFor(await h.createTestUser(org, roles));
    adminA = await mk(orgA, ["admin"]);
    reviewerA = await mk(orgA, ["reviewer"]);
    researcherA = await mk(orgA, ["researcher"]);
    adminB = await mk(orgB, ["admin"]);
    reviewerB = await mk(orgB, ["reviewer"]);
    researcherB = await mk(orgB, ["researcher"]);
    ready = (await h.service("GET", "/drafts?select=sequence,parent_draft_id&limit=1")).status === 200;
    if (!ready) console.warn("[rls-cr015-followup] drafts.sequence not found: the Data API tests SKIP (apply supabase/migrations/20261215110000 and 20261215130000)");
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 180_000);

  // ---- no user read ------------------------------------------------------------------------------------------------
  /** A Data API read gives either a permission error (no grant) or an empty list (RLS, no policy): never a row, never an id. */
  const nothingRead = (r: HttpResult, label: string, secrets: string[]) => {
    const rows = Array.isArray(r.json) ? (r.json as unknown[]) : [];
    expect(r.status === 200 ? rows.length : r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 160)}`).toBe(r.status === 200 ? 0 : r.status);
    if (r.status !== 200) expect(r.status, label).toBeGreaterThanOrEqual(400);
    for (const s of secrets) expect(r.text, `${label} leaked ${s}`).not.toContain(s);
  };

  it("no member of ANY role of either organization reads a draft through the Data API with the new columns present: not the organization's own rows, not by id, not `sequence` or `parent_draft_id`, not a `sequence=eq.2` filter, not the text columns; anon reads none", async (ctx) => {
    if (!ready) return ctx.skip();
    const a = await chain(orgA, reviewerA, { tag: "readable a" });
    const b = await chain(orgB, reviewerB, { tag: "readable b" });
    const fa = idOf(await insertDraft(followRow(a, { requested_by: researcherA.user.id })));
    const fb = idOf(await insertDraft(followRow(b, { requested_by: researcherB.user.id })));
    const secrets = [a.first, b.first, fa, fb, a.company, b.company, SUBJECT, "You opened a new site in Leeds.", reviewerA.user.id, reviewerB.user.id, researcherA.user.id, researcherB.user.id];
    const anon = h.clientFor(adminA.user, { accessToken: null });
    for (const c of [adminA, reviewerA, researcherA, adminB, reviewerB, researcherB, anon]) {
      const who = c === anon ? "anon" : `${c.user.roles.join("+")} of ${c.user.orgId === orgA ? "A" : "B"}`;
      nothingRead(await c.rest("GET", "/drafts?select=id,org_id,company_id,sequence,parent_draft_id,version,state"), `${who}: drafts list`, secrets);
      nothingRead(await c.rest("GET", "/drafts?select=*"), `${who}: drafts select *`, secrets);
      nothingRead(await c.rest("GET", `/drafts?select=id,sequence,parent_draft_id&id=eq.${fa}`), `${who}: a follow-up by id`, secrets);
      nothingRead(await c.rest("GET", "/drafts?select=id,parent_draft_id&sequence=eq.2"), `${who}: sequence=eq.2`, secrets);
      nothingRead(await c.rest("GET", `/drafts?select=id&parent_draft_id=eq.${a.first}`), `${who}: the follow-ups of a first message`, secrets);
      nothingRead(await c.rest("GET", "/drafts?select=sequence,parent_draft_id"), `${who}: only the new columns`, secrets);
      nothingRead(await c.rest("GET", "/drafts?select=requested_by,approved_by,rejected_by"), `${who}: the user-id columns`, secrets);
      nothingRead(await c.rest("GET", "/drafts?select=subject,segments,evidence"), `${who}: the text columns`, secrets);
    }
  }, 300_000);

  // ---- no user write -----------------------------------------------------------------------------------------------
  it("no user session (admin, reviewer, researcher, of either organization) and no anonymous request can insert, update (also `sequence` or `parent_draft_id`) or delete a draft; the tables are the same afterwards", async (ctx) => {
    if (!ready) return ctx.skip();
    const a = await chain(orgA, reviewerA, { tag: "nowrite" });
    const fa = idOf(await insertDraft(followRow(a)));
    const before = await snapshot();
    const anon = h.clientFor(adminA.user, { accessToken: null });
    for (const c of [adminA, reviewerA, researcherA, adminB, reviewerB, anon]) {
      const who = c === anon ? "anon" : c.user.roles.join("+");
      const ins = await c.rest("POST", "/drafts", followRow(a, { version: 5 }), "return=representation");
      expect(ins.status, `follow-up insert by ${who}`).toBeGreaterThanOrEqual(400);
      const insFirst = await c.rest("POST", "/drafts", { org_id: orgA, company_id: a.company, version: 7, sequence: 1, subject: "x", segments: SEGMENTS, state: "DRAFT_READY", validator_result: { passed: true, failures: [] }, evidence: [] }, "return=representation");
      expect(insFirst.status, `first message insert by ${who}`).toBeGreaterThanOrEqual(400);
      for (const body of [{ subject: "user edit" }, { state: "REJECTED", rejection_reason: "user reject" }, { sequence: 1 }, { parent_draft_id: null }, { parent_draft_id: a.first }]) {
        const upd = await c.rest("PATCH", `/drafts?id=eq.${fa}`, body, "return=representation");
        expect(upd.text, `update ${JSON.stringify(Object.keys(body))} by ${who} must return no row`).not.toContain(fa);
      }
      const del = await c.rest("DELETE", `/drafts?id=eq.${fa}`, undefined, "return=representation");
      expect(del.text, `delete by ${who} must return no row`).not.toContain(fa);
      const delFirst = await c.rest("DELETE", `/drafts?id=eq.${a.first}`, undefined, "return=representation");
      expect(delFirst.text, `delete of the first message by ${who} must return no row`).not.toContain(a.first);
    }
    expect(await snapshot(), "nothing was inserted, changed or deleted").toBe(before);
  }, 300_000);

  // ---- the guard: inserts --------------------------------------------------------------------------------------------
  it("the guard accepts the legal rows (control): a follow-up of an EXPORTED, sent first message with no outcome or NO_REPLY; version 1 of sequence 2 beside version 1 of sequence 1; a plain first message", async (ctx) => {
    if (!ready) return ctx.skip();
    const none = await chain(orgA, reviewerA, { tag: "legal none" });
    const noReply = await chain(orgA, reviewerA, { tag: "legal noreply", outcome: "NO_REPLY" });
    const f1 = await insertDraft(followRow(none));
    allowed(f1, "a follow-up of a first message with no outcome");
    allowed(await insertDraft(followRow(noReply)), "a follow-up of a first message with NO_REPLY");
    const rows = await h.readAdmin<{ id: string; sequence: number; parent_draft_id: string | null; version: number; state: string }>("drafts", `select=id,sequence,parent_draft_id,version,state&org_id=eq.${orgA}&company_id=eq.${none.company}&order=sequence.asc,version.asc`);
    expect(rows.map((r) => `${r.sequence}.${r.version}:${r.state}`), "version 1 of each sequence side by side").toEqual(["1.1:EXPORTED", "2.1:DRAFT_READY"]);
    expect(rows[1].parent_draft_id).toBe(none.first);
    expect(rows[0].parent_draft_id, "a first message has no parent").toBeNull();
    allowed(await insertDraft({ org_id: orgA, company_id: await company(orgA, "plain first"), version: 1, subject: "x", segments: SEGMENTS, state: "DRAFT_READY", validator_result: { passed: true, failures: [] }, evidence: [] }), "a first message without sequence (the default 1)");
  }, 300_000);

  it("the guard refuses an INSERT with a sequence outside 1 and 2, a first message with a parent, a follow-up without a parent and a parent that does not exist, each with its own message; the tables are unchanged", async (ctx) => {
    if (!ready) return ctx.skip();
    const c = await chain(orgA, reviewerA, { tag: "shape" });
    // the guard runs before the table checks, so its message is what a person sees; the check constraints are proven in the catalog group
    for (const sequence of [3, 4, 0, -1]) {
      await refusedInsert(followRow(c, { sequence }), `sequence ${sequence}`, new RegExp(`there is no draft sequence ${sequence}: a draft is a first message or a follow-up|drafts_sequence_chk|an answer draft needs the reply it answers`)); // a later guard (CR-018) may name its own rule first; the row is refused either way
    }
    await refusedInsert(followRow(c, { sequence: 1, parent_draft_id: c.first, version: 2 }), "a first message that names a parent", /a first message draft has no parent|drafts_follow_up_chk/);
    await refusedInsert(followRow(c, { parent_draft_id: null }), "a follow-up that names no parent", /a follow-up draft needs the first message it follows|drafts_follow_up_chk/);
    await refusedInsert(followRow(c, { parent_draft_id: NO_SUCH_UUID }), "a parent that does not exist", says("the first message of a follow-up draft does not exist"));
    await refusedInsert(followRow(c, { parent_draft_id: randomUUID() }), "another parent that does not exist", says("the first message of a follow-up draft does not exist"));
  }, 300_000);

  it("the guard refuses a follow-up whose parent is of another organization, of another company, or itself a follow-up, each with its own message", async (ctx) => {
    if (!ready) return ctx.skip();
    const a = await chain(orgA, reviewerA, { tag: "parent a" });
    const b = await chain(orgB, reviewerB, { tag: "parent b" });
    const otherCompany = await chain(orgA, reviewerA, { tag: "parent other company" });
    await refusedInsert(followRow(a, { parent_draft_id: b.first }), "a parent of another organization", says("the first message of a follow-up draft must belong to the same organization"));
    await refusedInsert(followRow(a, { parent_draft_id: otherCompany.first }), "a parent of another company of the same organization", says("the first message of a follow-up draft must belong to the same company"));
    // a follow-up as the parent of a follow-up (any state of the parent: the sequence is checked before its state)
    const f1 = idOf(await insertDraft(followRow(a)));
    await refusedInsert(followRow(a, { parent_draft_id: f1, version: 2 }), "a parent that is itself a follow-up", says("a follow-up draft can only follow a first message"));
    await refusedInsert(followRow(a, { parent_draft_id: f1, version: 3, state: "NEEDS_RESOLUTION", validator_result: { passed: false, failures: [] } }), "a follow-up as the parent, written as NEEDS_RESOLUTION", says("a follow-up draft can only follow a first message"));
  }, 300_000);

  it("the guard refuses a follow-up whose first message is not EXPORTED, was exported but never marked as sent, or has a REPLIED, MEETING or BOUNCED outcome; NO_REPLY and no outcome are accepted", async (ctx) => {
    if (!ready) return ctx.skip();
    const notExported = ["DRAFT_READY", "APPROVED"] as const;
    for (const state of notExported) {
      const c = await chain(orgA, reviewerA, { tag: `parent ${state}`, state });
      await refusedInsert(followRow(c), `a parent in state ${state}`, says("a follow-up draft can only follow a first message that was exported"));
    }
    const neverSent = await chain(orgA, reviewerA, { tag: "never sent", sent: false });
    expect(neverSent.outreach).toBeNull();
    await refusedInsert(followRow(neverSent), "an exported parent with no outreach row", says("a follow-up draft can only follow a first message that was marked as sent"));
    // a sent record of ANOTHER draft of the same company does not count: the record must be the parent's own
    const second = await seedDraft({ h, org: { id: orgA, name: "" } }, { companyId: neverSent.company, subject: "A second note", segments: SEGMENTS as never, evidence: [], state: "EXPORTED", version: 2, approvedBy: reviewerA.user.id });
    allowed(await h.service("POST", "/outreach_messages", { org_id: orgA, company_id: neverSent.company, draft_id: second, channel: "email", sent_on: today, sent_by: reviewerA.user.id }), "the second draft is marked as sent");
    await refusedInsert(followRow(neverSent), "the first draft is still not marked as sent", says("a follow-up draft can only follow a first message that was marked as sent"));
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED"]) {
      const c = await chain(orgA, reviewerA, { tag: `outcome ${outcome}`, outcome });
      await refusedInsert(followRow(c), `a parent with the outcome ${outcome}`, says("a follow-up draft is not written when the first message has a reply, a meeting or a bounce"));
    }
    // clearing the outcome makes the same parent eligible again; NO_REPLY always was
    const cleared = await chain(orgA, reviewerA, { tag: "outcome cleared", outcome: "REPLIED" });
    allowed(await h.service("PATCH", `/outreach_messages?org_id=eq.${orgA}&id=eq.${cleared.outreach}`, { outcome: null, outcome_at: null, outcome_by: null }), "the outcome is cleared");
    allowed(await insertDraft(followRow(cleared)), "a follow-up after the outcome was cleared");
  }, 400_000);

  // ---- the guard: updates ------------------------------------------------------------------------------------------------
  it("the guard refuses an UPDATE that changes `sequence` or `parent_draft_id` (a first message or a follow-up, to any value, also null); a state move of a follow-up and a plain field of the others still work", async (ctx) => {
    if (!ready) return ctx.skip();
    const c = await chain(orgA, reviewerA, { tag: "immutable" });
    const other = await chain(orgA, reviewerA, { tag: "immutable other" });
    const f = idOf(await insertDraft(followRow(c)));
    const g = idOf(await insertDraft({ org_id: orgA, company_id: await company(orgA, "immutable first"), version: 1, subject: "x", segments: SEGMENTS, state: "DRAFT_READY", validator_result: { passed: true, failures: [] }, evidence: [] }));
    await refusedPatch(orgA, f, { sequence: 1 }, "a follow-up made a first message", says("draft field sequence cannot be changed"));
    await refusedPatch(orgA, f, { sequence: 3 }, "a follow-up moved to sequence 3", says("draft field sequence cannot be changed"));
    await refusedPatch(orgA, f, { parent_draft_id: null }, "a follow-up that loses its parent", says("draft field parent_draft_id cannot be changed"));
    await refusedPatch(orgA, f, { parent_draft_id: other.first }, "a follow-up that follows another first message", says("draft field parent_draft_id cannot be changed"));
    await refusedPatch(orgA, g, { sequence: 2 }, "a first message made a follow-up", says("draft field sequence cannot be changed"));
    await refusedPatch(orgA, g, { parent_draft_id: c.first }, "a first message given a parent", says("draft field parent_draft_id cannot be changed"));
    await refusedPatch(orgA, c.first, { sequence: 2, parent_draft_id: f }, "a sent first message turned into a follow-up of its follow-up", says("draft field sequence cannot be changed"));
    // controls: the same rows still move and change as before
    allowed(await patchDraft(orgA, g, { subject: "a plain edit of a first message" }), "a subject change of a first message in production");
    allowed(await patchDraft(orgA, f, { subject: "a plain subject change of a follow-up in production" }), "a subject change of a follow-up in production");
  }, 300_000);

  it("a state move of an existing follow-up (reject, void) is NOT refused because the first message got a reply, a meeting or a bounce LATER (the guard looks at the outcome of a new row only)", async (ctx) => {
    if (!ready) return ctx.skip();
    const rejected = await chain(orgA, reviewerA, { tag: "later reply" });
    const voided = await chain(orgA, reviewerA, { tag: "later bounce" });
    const approved = await chain(orgA, reviewerA, { tag: "later meeting" });
    const fr = idOf(await insertDraft(followRow(rejected)));
    const fv = idOf(await insertDraft(followRow(voided)));
    const fa = idOf(await insertDraft(followRow(approved)));
    await setOutcome(rejected, "REPLIED");
    await setOutcome(voided, "BOUNCED");
    await setOutcome(approved, "MEETING");
    allowed(await patchDraft(orgA, fr, { state: "REJECTED", rejection_reason: "Not needed after the reply", rejected_at: new Date().toISOString() }), "reject after a later REPLIED");
    allowed(await patchDraft(orgA, fv, { state: "VOIDED" }), "void after a later BOUNCED");
    allowed(await patchDraft(orgA, fa, { state: "APPROVED", approved_by: reviewerA.user.id, approved_at: new Date().toISOString() }), "approve (the guard does not look at the outcome; the service does)");
    allowed(await patchDraft(orgA, fa, { state: "REVOKED" }), "revoke after a later MEETING");
    const states = await h.readAdmin<{ id: string; state: string }>("drafts", `select=id,state&id=in.(${fr},${fv},${fa})`);
    expect(Object.fromEntries(states.map((s) => [s.id, s.state]))).toEqual({ [fr]: "REJECTED", [fv]: "VOIDED", [fa]: "REVOKED" });
    // ... but a NEW follow-up row for such a first message is refused (this is what an edit would write)
    await refusedInsert(followRow(rejected, { version: 2 }), "a new version after the reply", says("a follow-up draft is not written when the first message has a reply, a meeting or a bounce"));
  }, 400_000);

  // ---- the version keys --------------------------------------------------------------------------------------------------
  it("the version key is (company_id, sequence, version): a second version 1 of one chain is refused by `drafts_company_sequence_version_key` (23505), also for a first message; version 2 of sequence 2 and version 1 of sequence 2 beside version 1 of sequence 1 are accepted; the OLD key refuses nothing", async (ctx) => {
    if (!ready) return ctx.skip();
    const c = await chain(orgA, reviewerA, { tag: "keys" });
    allowed(await insertDraft(followRow(c)), "version 1 of sequence 2 beside version 1 of sequence 1");
    for (const [label, row] of [
      ["a second version 1 of the follow-up chain", followRow(c)],
      ["a second version 1 of the first-message chain", { org_id: orgA, company_id: c.company, version: 1, sequence: 1, subject: "x", segments: SEGMENTS, state: "DRAFT_READY", validator_result: { passed: true, failures: [] }, evidence: [] }],
    ] as [string, Record<string, unknown>][]) {
      const before = await snapshot();
      const r = await insertDraft(row);
      refused(r, label, /drafts_company_sequence_version_key/, "23505");
      expect(r.text, `${label}: it is the NEW key that refuses, the old one is gone`).not.toMatch(/drafts_company_id_version_key/);
      expect(await snapshot(), `${label}: unchanged`).toBe(before);
    }
    allowed(await insertDraft(followRow(c, { version: 2 })), "version 2 of the follow-up chain");
    allowed(await insertDraft({ org_id: orgA, company_id: c.company, version: 2, sequence: 1, subject: "x", segments: SEGMENTS, state: "DRAFT_READY", validator_result: { passed: true, failures: [] }, evidence: [] }), "version 2 of the first-message chain (as before phase D)");
    const rows = await dbChain(h, orgA, c.company);
    expect(chainLabels(rows)).toEqual(["1.1:EXPORTED", "1.2:DRAFT_READY", "2.1:DRAFT_READY", "2.2:DRAFT_READY"]);
  }, 300_000);

  // ---- edit_draft_version -----------------------------------------------------------------------------------------------
  const RPC_ARGS = (orgId: string, fromId: string, newId: string): Record<string, unknown> => ({
    p_org_id: orgId, p_from_id: fromId, p_new_id: newId, p_subject: "A changed follow-up subject", p_segments: SEGMENTS, p_validator: { passed: true, failures: [] }, p_evidence: [], p_requested_by: null,
  });

  it("edit_draft_version (service role) keeps a follow-up a follow-up of the same parent: version 2 of sequence 2, version 1 becomes EDITED, the first message is untouched; its new version is refused when the first message has a reply by then", async (ctx) => {
    if (!ready) return ctx.skip();
    const c = await chain(orgA, reviewerA, { tag: "rpc" });
    const f1 = idOf(await insertDraft(followRow(c)));
    const firstBefore = JSON.stringify(await h.readAdmin("drafts", `select=*&id=eq.${c.first}`));
    const newId = randomUUID();
    const r = await h.service("POST", "/rpc/edit_draft_version", RPC_ARGS(orgA, f1, newId));
    expect(r.status, `HTTP ${r.status}: ${r.text.slice(0, 300)}`).toBe(200);
    expect(Array.isArray(r.json) ? (r.json as unknown[]).length : -1, "one new version came back").toBe(1);
    const rows = await dbChain(h, orgA, c.company);
    expect(chainLabels(rows)).toEqual(["1.1:EXPORTED", "2.1:EDITED", "2.2:DRAFT_READY"]);
    expect(rows.find((x) => x.id === newId), "the new version follows the same first message").toMatchObject({ sequence: 2, parent_draft_id: c.first, version: 2 });
    expect(JSON.stringify(await h.readAdmin("drafts", `select=*&id=eq.${c.first}`)), "the first message is untouched").toBe(firstBefore);
    // the newest version of the SEQUENCE decides: an older version of the same chain is not editable
    const stale = await h.service("POST", "/rpc/edit_draft_version", RPC_ARGS(orgA, f1, randomUUID()));
    expect(stale.status).toBe(200);
    expect(stale.json, "an old version is not edited again").toEqual([]);
    // a reply arrives; the follow-up's next version is refused by the guard, and the follow-up stays as it was (the update inside the function is rolled back with it)
    await setOutcome(c, "REPLIED");
    const before = JSON.stringify(await h.readAdmin("drafts", `select=*&org_id=eq.${orgA}&company_id=eq.${c.company}&order=id`));
    const late = await h.service("POST", "/rpc/edit_draft_version", RPC_ARGS(orgA, newId, randomUUID()));
    refused(late, "an edit after a reply", says("a follow-up draft is not written when the first message has a reply, a meeting or a bounce"));
    expect(JSON.stringify(await h.readAdmin("drafts", `select=*&org_id=eq.${orgA}&company_id=eq.${c.company}&order=id`)), "the follow-up is still DRAFT_READY, no row was added").toBe(before);
    // the first message's own edit path is as before: its newest version is per sequence too
    const g = await chain(orgA, reviewerA, { tag: "rpc first", state: "DRAFT_READY" });
    const edited = await h.service("POST", "/rpc/edit_draft_version", RPC_ARGS(orgA, g.first, randomUUID()));
    expect(edited.status).toBe(200);
    expect((edited.json as { sequence: number; parent_draft_id: string | null; version: number }[])[0]).toMatchObject({ sequence: 1, parent_draft_id: null, version: 2 });
  }, 300_000);

  it("edit_draft_version is not executable by anon or any signed-in user of either organization (the call is refused and changes nothing); the secret key can call it (an unknown draft changes nothing)", async (ctx) => {
    if (!ready) return ctx.skip();
    const c = await chain(orgA, reviewerA, { tag: "rpc denied" });
    const f1 = idOf(await insertDraft(followRow(c)));
    const before = await snapshot();
    const anon = h.clientFor(adminA.user, { accessToken: null });
    for (const who of [anon, adminA, reviewerA, researcherA, adminB, reviewerB, researcherB]) {
      const label = who === anon ? "anon" : who.user.roles.join("+");
      const r = await who.rest("POST", "/rpc/edit_draft_version", RPC_ARGS(orgA, f1, randomUUID()));
      expect([401, 403, 404], `${label}: HTTP ${r.status} ${r.text.slice(0, 160)}`).toContain(r.status);
      expect(r.text, `${label}: no row came back`).not.toContain(f1);
    }
    expect(await snapshot(), "nothing changed").toBe(before);
    const control = await h.service("POST", "/rpc/edit_draft_version", RPC_ARGS(orgA, NO_SUCH_UUID, randomUUID()));
    expect(control.status, "the secret key may call it").toBe(200);
    expect(control.json, "an unknown draft: nothing happens").toEqual([]);
    expect(await snapshot(), "and still nothing changed").toBe(before);
  }, 300_000);
});

// =====================================================================================================================
// 2. The catalog (optional: Management API, read-only SELECTs)
// =====================================================================================================================
describe.skipIf(!!skipCatalog)("CR-015 phase D: the catalog says what the migrations promise (live, read-only SELECTs on pg_catalog)", () => {
  const FN = "public.edit_draft_version(uuid,uuid,uuid,text,jsonb,jsonb,jsonb,uuid)";

  it("drafts.sequence is a smallint, not null, default 1; drafts.parent_draft_id is a nullable uuid", async () => {
    const cols = await catalogQuery<{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
      "select column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'drafts' and column_name in ('sequence', 'parent_draft_id') order by column_name",
    );
    const by = Object.fromEntries(cols.map((c) => [c.column_name, c]));
    expect(by.sequence).toMatchObject({ data_type: "smallint", is_nullable: "NO" });
    expect(by.sequence?.column_default).toMatch(/^1\b|\(1\)/);
    expect(by.parent_draft_id).toMatchObject({ data_type: "uuid", is_nullable: "YES" });
  });

  it("the constraints: drafts_sequence_chk (1 or 2), drafts_follow_up_chk (a first message has no parent, a follow-up has one), the unique key (company_id, sequence, version), the old key gone, a foreign key on the parent without a cascade", async () => {
    const defs = await catalogQuery<{ conname: string; def: string }>(
      "select conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.drafts'::regclass order by conname",
    );
    const by = Object.fromEntries(defs.map((d) => [d.conname, d.def]));
    expect(by.drafts_sequence_chk, "sequence check").toMatch(/sequence/);
    expect(by.drafts_sequence_chk).toMatch(/\b1\b/);
    expect(by.drafts_sequence_chk).toMatch(/\b2\b/);
    expect(by.drafts_follow_up_chk, "parent check").toMatch(/parent_draft_id IS NULL/i);
    expect(by.drafts_follow_up_chk).toMatch(/parent_draft_id IS NOT NULL/i);
    expect(by.drafts_company_sequence_version_key).toMatch(/UNIQUE \(company_id, sequence, version\)/i);
    expect(Object.keys(by), "the old key is gone").not.toContain("drafts_company_id_version_key");
    const fk = defs.find((d) => /FOREIGN KEY \(parent_draft_id\)/i.test(d.def));
    expect(fk, "a foreign key on parent_draft_id").toBeDefined();
    expect(fk?.def, "to drafts(id)").toMatch(/REFERENCES (public\.)?drafts\(id\)/i);
    expect(fk?.def, "without a cascade (a first message with a follow-up is not deleted on its own)").not.toMatch(/ON DELETE (CASCADE|SET NULL)/i);
    const idx = await catalogQuery<{ indexname: string }>("select indexname from pg_indexes where schemaname = 'public' and tablename = 'drafts' and indexname = 'drafts_parent_draft_idx'");
    expect(idx).toHaveLength(1);
  });

  it("edit_draft_version: security invoker, a fixed empty search_path, executable by the service role only (not public, anon or authenticated)", async () => {
    const rows = await catalogQuery<{ prosecdef: boolean; proconfig: string[] | null; acl: string | null; anon: boolean; authenticated: boolean; service: boolean }>(
      `select p.prosecdef, p.proconfig, p.proacl::text as acl,
              has_function_privilege('anon', '${FN}', 'execute') as anon,
              has_function_privilege('authenticated', '${FN}', 'execute') as authenticated,
              has_function_privilege('service_role', '${FN}', 'execute') as service
         from pg_proc p where p.oid = '${FN}'::regprocedure`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].prosecdef, "security invoker").toBe(false);
    expect((rows[0].proconfig ?? []).join(","), "a fixed search_path").toMatch(/search_path=("")?$|search_path=""/);
    expect(rows[0]).toMatchObject({ anon: false, authenticated: false, service: true });
    expect(rows[0].acl ?? "", "no grant to PUBLIC").not.toMatch(/(^|[{,])=X\//);
  });

  it("the guard trigger drafts_m5_guard is enabled on drafts and its function holds the phase D block", async () => {
    const trg = await catalogQuery<{ tgenabled: string }>("select tgenabled from pg_trigger where tgrelid = 'public.drafts'::regclass and tgname = 'drafts_m5_guard' and not tgisinternal");
    expect(trg).toHaveLength(1);
    expect(trg[0].tgenabled, "enabled (O = origin)").toBe("O");
    const fn = await catalogQuery<{ has_block: boolean; definer: boolean }>(
      "select position('CR-015 phase D' in p.prosrc) > 0 as has_block, p.prosecdef as definer from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'm5_check_drafts'",
    );
    expect(fn).toHaveLength(1);
    expect(fn[0].has_block).toBe(true);
    expect(fn[0].definer, "security definer with a fixed search_path, as M5").toBe(true);
  });
});

// =====================================================================================================================
// 3. The routes
// =====================================================================================================================
describe.skipIf(!!skipApp)("CR-015 phase D routes: another organization's outreach id is 404 and audited in the caller's log only; an edit keeps a follow-up a follow-up; two simultaneous requests never share a version (live, mock AI)", () => {
  let h: Harness;
  let w: M5World;
  let other: M5World;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "c15fsec");
    other = await makeM5World(h, "c15fsecb", { offer: false });
  }, 600_000);
  afterAll(async () => { await h?.cleanup(); }, 300_000);

  it("another organization's outreach id answers 404, byte-identical to an unknown id; one CROSS_ORG_ACCESS_DENIED row in the CALLER's log, none in the other's; nothing is written in either organization", async () => {
    const mine = await seedSentFirst(w);
    const foreign = await seedSentFirst(other);
    const ownBefore = await worldPrint(h, w.org.id);
    const otherBefore = await worldPrint(h, other.org.id);
    const crossOwn = await auditCount(h, w.org.id, "CROSS_ORG_ACCESS_DENIED");
    const crossOther = await auditCount(h, other.org.id, "CROSS_ORG_ACCESS_DENIED");
    const unknown = await followUpRaw(w.researcher, NO_SUCH_UUID);
    expectCrossOrgDenied(unknown);
    const res = await followUpRaw(w.researcher, foreign.msg.id);
    expectCrossOrgDenied(res, unknown);
    expect(res.headers.get("cache-control") ?? "").toMatch(/no-store/);
    const rows = (await h.auditEvents(w.org.id, "CROSS_ORG_ACCESS_DENIED")).filter((r) => r.target_id === foreign.msg.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: w.researcher.user.id, target_type: "outreach_message" });
    expect(await auditCount(h, w.org.id, "CROSS_ORG_ACCESS_DENIED")).toBe(crossOwn + 1);
    expect(await auditCount(h, other.org.id, "CROSS_ORG_ACCESS_DENIED"), "not in the other organization's log").toBe(crossOther);
    expect({ ...(await worldPrint(h, w.org.id)), audit: 0 }, "nothing written for the caller").toEqual({ ...ownBefore, audit: 0 });
    expect(await worldPrint(h, other.org.id), "nothing written or audited for the owner").toEqual(otherBefore);
    // the same from the other side; no row of mine was touched
    expectCrossOrgDenied(await followUpRaw(other.researcher, mine.msg.id), unknown);
    expect((await allAuditRows(h, other.org.id)).some((a) => JSON.stringify(a).includes(mine.msg.id) && a.action !== "CROSS_ORG_ACCESS_DENIED")).toBe(false);
  }, 300_000);

  it("the real edit route keeps a follow-up a follow-up: version 2 of sequence 2 with the same parent, version 1 EDITED, the first message untouched", async () => {
    const m = await seedSentFirst(w);
    const v1 = await requestFollowUp(w.researcher, m.msg.id);
    const firstBefore = JSON.stringify((await dbChain(h, w.org.id, m.companyId))[0]);
    const v2 = await editDraft(w.reviewer, v1.id, { subject: "A quick follow-up to my earlier note", segments: v1.segments.map((s) => ({ type: s.type, text: s.text, fact_ids: s.fact_ids })) });
    expect(v2).toMatchObject({ sequence: 2, version: 2, state: "DRAFT_READY", follow_up_to: v1.follow_up_to });
    const rows = await dbChain(h, w.org.id, m.companyId);
    expect(chainLabels(rows)).toEqual(["1.1:EXPORTED", "2.1:EDITED", "2.2:DRAFT_READY"]);
    expect(rows.filter((r) => r.sequence === 2).map((r) => r.parent_draft_id)).toEqual([m.draftId, m.draftId]);
    expect(JSON.stringify(rows[0]), "the first message is untouched").toBe(firstBefore);
    expect((await getDraft(w.reviewer, v2.id)).follow_up_to).toEqual(v1.follow_up_to);
  }, 300_000);

  it("CONCURRENCY: two simultaneous follow-up requests for the same message never make two rows with the same (company, sequence, version) and never answer a 5xx; exactly one version 1 of the chain exists", async () => {
    const outcomes: string[] = [];
    for (let round = 1; round <= 3; round += 1) {
      const m = await seedSentFirst(w);
      const [a, b] = await Promise.all([followUpRaw(w.researcher, m.msg.id), followUpRaw(w.admin, m.msg.id)]);
      const statuses = [a.status, b.status];
      for (const r of [a, b]) {
        expect(r.status, `round ${round}: never a server error (HTTP ${r.status}: ${r.text.slice(0, 200)})`).toBeLessThan(500);
        expect([201, 409], `round ${round}: written, or refused as a plain conflict`).toContain(r.status);
      }
      expect(statuses.filter((s) => s === 201).length, `round ${round}: at least one request wrote the follow-up`).toBeGreaterThanOrEqual(1);
      const rows = await dbChain(h, w.org.id, m.companyId);
      const keys = rows.map((r) => `${r.sequence}.${r.version}`);
      expect(new Set(keys).size, `round ${round}: no two rows share (company, sequence, version): ${keys.join(", ")}`).toBe(keys.length);
      expect(rows.filter((r) => r.sequence === 2 && r.version === 1), `round ${round}: exactly one version 1 of the chain`).toHaveLength(1);
      expect(rows.filter((r) => r.sequence === 1), `round ${round}: the first message is untouched`).toHaveLength(1);
      expect(rows.filter((r) => r.sequence === 2 && r.state === "DRAFT_READY"), `round ${round}: one follow-up waits for a decision`).toHaveLength(1);
      for (const r of rows.filter((x) => x.sequence === 2)) expect(r.parent_draft_id).toBe(m.draftId);
      outcomes.push(statuses.sort().join("+"));
    }
    console.warn(`[rls-cr015-followup] two simultaneous follow-up requests, outcomes per round: ${outcomes.join(", ")}`);
  }, 400_000);
});
