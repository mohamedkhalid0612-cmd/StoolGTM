/**
 * CR015-D01: the follow-up message, part 1 (CR-015 phase D; kickoff decisions 11 to 13, 16, 17 and "Phase D design" D1 to D8; milestone-05b-outreach). WS-QA.
 * Eligibility, the request, Write again, the whole chain and the unneeded follow-up. The AI half (V7, the mock's modes, facts) is tests/acceptance/CR015-D02.test.ts; the database half is
 * tests/security/rls-cr015-followup.test.ts.
 *
 * Live, route level, through the real HTTP routes of the running app (a MOCK-AI production build, M5_READY=1) and the dev database. Skipped with a printed reason without the Supabase
 * variables, APP_BASE_URL and M5_READY=1 (a skip is never a pass). Needs the phase D migrations (20261215110000, 20261215130000) applied and the build that has POST /api/drafts/follow-up.
 * One world (an organization with an Admin, a Reviewer, a Researcher and a two-role person, a complete ICP and a selected offer) plus a second organization WITHOUT an offer (the foreign
 * organization of the cross-organization case and the "choose an offer first" case). Setup is bounded (at most 3 in parallel); everything is deleted in afterAll.
 *
 * Test name -> requirement
 *   "CR015-D01 (request): ..."          D1/D2/D6  the request: 201, sequence 2, follow_up_to, version 1, the audit row (ids and counts), the body, no-store, no user id
 *   "CR015-D01 (roles): ..."            D4/NFR-SEC  Researcher and Admin write; Reviewer-only 403 (one ROLE_DENIED each); no session 401
 *   "CR015-D01 (cross-org): ..."        NFR-SEC-2   another organization's outreach id = an unknown id (404, identical), audited in the caller's log only; non-uuid 400
 *   "CR015-D01 (refusals): ..."         D4  outcome, company standing, a follow-up that waits or went out, no offer, no citable fact; nothing is written on any refusal
 *   "CR015-D01 (write again): ..."      D2/D4  version 2 and up per sequence; the first message's chain is untouched; reject, revoke and Write again
 *   "CR015-D01 (chain): ..."            D3/D6/D7  the whole chain with the mock AI: request, edit, approve one by one, copy, mark as sent; campaign copied; parent's reminder cleared;
 *                                       Home and the campaign funnel count the company once while follow_ups_due counts messages; the Outreach list; the company's drafts
 *   "CR015-D01 (not needed): ..."       D8  a reply, a meeting or a bounce after the follow-up was written: warning, can.* false, 409 on approve/edit/copy/export, reject works
 *   "CR015-D01 (suppression): ..."      FR-SUP-3  a suppression voids a waiting follow-up; the queue lists first messages and follow-ups as separate rows
 *   "CR015-D01 (audit): ..."            P5/NFR-SEC  no message text, subject or quote in any audit row; the follow-up audit keys; no user id in any answer
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DraftView, type DraftSegment } from "../../lib/contracts/draft";
import {
  FOLLOW_UP_ALREADY_SENT_MESSAGE, FOLLOW_UP_BLOCKED_MESSAGE, FOLLOW_UP_EXISTS_MESSAGE, FOLLOW_UP_FACTS_MESSAGE, FOLLOW_UP_NOT_NEEDED_MESSAGE, FOLLOW_UP_OUTCOME_MESSAGE, FOLLOW_UP_ROLE_MESSAGE,
} from "../../lib/contracts/followup";
import { ApiError } from "../../lib/contracts/org";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live } from "../support/env";
import { uploadList } from "../support/m2";
import {
  approve, approveRaw, copyDraft, copyRaw, draftTexts, editDraft, editDraftRaw, exportRaw, generateDraft, getCompanyDrafts, getDraft, getQueue, makeM5World, rejectDraft, rejectRaw, revokeDraft,
  rowsFor, seedCompany, seedDraft, seedHold, seedScenario, textLeaks, type AuditRow, type M5World,
} from "../support/m5";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";
import {
  NO_SUCH_UUID, addToCampaign, allAuditRows, anonymous, auditCount, chainLabels, chainTexts, companyOutreach, cr015SkipReason, createCampaign, dbChain, dbOrgDrafts, dbOutreach,
  dbOutreachByDraft, expectNoStore, expectedFunnel, expectedNumbers, followUpBodyRaw, followUpRaw, getCampaign, getSummary, listOutreach, markSent, outreachOfDraft,
  seedFollowUpRow, seedSentFirst, setCompanyStatus, setFollowUp, setOutcome, utcToday, worldPrint, type SentFirst,
} from "../support/cr015";
import { cleanSegments } from "../fixtures/drafts";

const skip = cr015SkipReason(true);
announceSkip("CR015-D01", skip);

const T = 300_000;
/** The sentence every route's role guard (requireRole) answers with. POST /api/drafts/follow-up answers it, not FOLLOW_UP_ROLE_MESSAGE (see the report: the contract text says "403 text"). */
const GENERIC_ROLE_MESSAGE = "Your role does not allow this action.";

describe.skipIf(!!skip)("CR015-D01: the follow-up message (live, route level)", () => {
  let h: Harness;
  let w: M5World;
  let other: M5World;
  const today = utcToday();
  /** The text of every answer this file received (the "no user id in any answer" sweep reads them at the end). */
  const answers: string[] = [];
  const seen = (res: HttpResult): HttpResult => { answers.push(res.text); return res; };

  const people = (): TestClient[] => [w.admin, w.reviewer, w.researcher, w.both];
  const sent = (o: Parameters<typeof seedSentFirst>[1] = {}): Promise<SentFirst> => seedSentFirst(w, o);
  const ask = async (c: TestClient, outreachId: unknown): Promise<HttpResult> => seen(await followUpRaw(c, outreachId));
  const created = async (c: TestClient, outreachId: string): Promise<DraftView> => {
    const res = seen(await followUpRaw(c, outreachId));
    expect(res.status, `request a follow-up for ${outreachId} (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(201);
    expectNoStore(res, "the 201 answer");
    return DraftView.parse(res.json);
  };
  const messageOf = (res: HttpResult): string => ApiError.parse(res.json).error.message;
  /** A refusal of the request: 409 CONFLICT with the fixed sentence, `no-store`, and nothing written (draft rows, sent messages and audit rows are as they were). */
  const refusedWith = async (c: TestClient, outreachId: string, message: string, label: string): Promise<void> => {
    const before = await worldPrint(h, w.org.id);
    const res = await ask(c, outreachId);
    expectApiError(res, 409, "CONFLICT");
    expectNoStore(res, label);
    expect(messageOf(res), `${label}: the fixed sentence`).toBe(message);
    expect(await worldPrint(h, w.org.id), `${label}: nothing was written or audited`).toEqual(before);
  };
  const segmentsOf = (v: DraftView): DraftSegment[] => v.segments.map((s) => ({ type: s.type, text: s.text, fact_ids: s.fact_ids }));
  const followUpAudit = async (orgId = w.org.id): Promise<AuditRow[]> => h.auditEvents(orgId, "FOLLOWUP_DRAFT_REQUESTED");

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "cr15d01");
    other = await makeM5World(h, "cr15d01b", { offer: false });
  }, 600_000);
  afterAll(async () => { await h?.cleanup(); }, 300_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D01 (request): a Researcher's request answers 201 with a follow-up (sequence 2, version 1, DRAFT_READY, follow_up_to); one FOLLOWUP_DRAFT_REQUESTED row with ids and counts only; the database row is sequence 2 with the first message as parent", async () => {
    const m = await sent();
    const chainBefore = await dbChain(h, w.org.id, m.companyId);
    expect(chainLabels(chainBefore)).toEqual(["1.1:EXPORTED"]);
    const v = await created(w.researcher, m.msg.id);
    expect(v).toMatchObject({ company_id: m.companyId, sequence: 2, version: 1, state: "DRAFT_READY", requested_by_you: true });
    expect(v.follow_up_to, "the first message it follows: ids, the sent date, the channel and the outcome (no text)").toEqual({ outreach_id: m.msg.id, first_draft_id: m.draftId, sent_on: m.msg.sent_on, channel: "email", outcome: null });
    expect(v.validation?.passed, "checked by code: V1 to V7 pass").toBe(true);
    const snapshotIds = Object.values(m.scenario.ids);
    for (const s of v.segments) for (const id of s.fact_ids) expect(snapshotIds, "a follow-up cites only facts of the first message's snapshot").toContain(id);
    const rows = await dbChain(h, w.org.id, m.companyId);
    expect(chainLabels(rows)).toEqual(["1.1:EXPORTED", "2.1:DRAFT_READY"]);
    expect(rows[0], "the first message is untouched").toEqual(chainBefore[0]);
    expect(rows[1]).toMatchObject({ id: v.id, parent_draft_id: m.draftId, requested_by: w.researcher.user.id, approved_by: null });
    const requested = (await followUpAudit()).filter((a) => a.target_id === m.companyId);
    expect(requested, "exactly one request row for the company").toHaveLength(1);
    expect(requested[0]).toMatchObject({ actor: w.researcher.user.id, action: "FOLLOWUP_DRAFT_REQUESTED", target_type: "company", target_id: m.companyId });
    expect(Object.keys(requested[0].details as object).sort(), "ids and counts only").toEqual(["company_id", "facts", "outreach_id", "parent_draft_id"]);
    expect(requested[0].details).toMatchObject({ company_id: m.companyId, outreach_id: m.msg.id, parent_draft_id: m.draftId });
    expect((requested[0].details as { facts: number }).facts, "facts is a count").toBeGreaterThanOrEqual(1);
    const valid = rowsFor(await allAuditRows(h, w.org.id), "DRAFT_VALID", v.id);
    expect(valid.length, "the follow-up's own DRAFT_VALID row").toBeGreaterThanOrEqual(1);
    for (const r of valid) expect(r.details, "carries sequence 2").toMatchObject({ sequence: 2 });
    // the view a Reviewer opens
    const seenByReviewer = await getDraft(w.reviewer, v.id);
    expect(seenByReviewer).toMatchObject({ sequence: 2, version: 1, state: "DRAFT_READY" });
    expect(seenByReviewer.follow_up_to).toEqual(v.follow_up_to);
    expect(seenByReviewer.can, "a Reviewer may decide on it").toMatchObject({ approve: true, reject: true, edit: true });
  }, T);

  it("CR015-D01 (request): the body is exactly { outreach_id }: a company_id or an org_id (or anything else) is 400, nothing is written, no audit row", async () => {
    const m = await sent();
    const before = await worldPrint(h, w.org.id);
    const bodies: [string, unknown][] = [
      ["company_id beside the id", { outreach_id: m.msg.id, company_id: m.companyId }],
      ["org_id beside the id", { outreach_id: m.msg.id, org_id: w.org.id }],
      ["requested_by beside the id", { outreach_id: m.msg.id, requested_by: w.reviewer.user.id }],
      ["sequence beside the id", { outreach_id: m.msg.id, sequence: 2 }],
      ["no id", {}],
      ["a draft id key", { draft_id: m.draftId }],
      ["an id that is not a uuid", { outreach_id: "not-a-uuid" }],
      ["a number", { outreach_id: 12 }],
      ["null", { outreach_id: null }],
      ["an array", [m.msg.id]],
    ];
    for (const [label, body] of bodies) {
      const res = seen(await followUpBodyRaw(w.researcher, body));
      expectApiError(res, 400, "VALIDATION_FAILED");
      expectNoStore(res, label);
    }
    expect(await worldPrint(h, w.org.id), "nothing was written, nothing audited").toEqual(before);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D01 (roles): a Researcher and an Admin write a follow-up; a person who holds only Reviewer is 403 (one ROLE_DENIED row per call, even for an unknown id) and nothing is written; no session is 401", async () => {
    const forResearcher = await sent();
    const forAdmin = await sent();
    expect((await created(w.researcher, forResearcher.msg.id)).requested_by_you).toBe(true);
    const byAdmin = await created(w.admin, forAdmin.msg.id);
    expect(byAdmin, "an Admin writes it too").toMatchObject({ sequence: 2, state: "DRAFT_READY", requested_by_you: true });

    const target = await sent();
    const before = await worldPrint(h, w.org.id);
    let denied = await auditCount(h, w.org.id, "ROLE_DENIED");
    for (const [label, id] of [["a real message", target.msg.id], ["an unknown id", NO_SUCH_UUID], ["a bad id", "not-a-uuid"]] as const) {
      const res = await ask(w.reviewer, id);
      expectApiError(res, 403, "FORBIDDEN");
      expectNoStore(res, label);
      expect([GENERIC_ROLE_MESSAGE, FOLLOW_UP_ROLE_MESSAGE], `${label}: a plain sentence (the route's role guard says the generic one, the contract names its own; both are accepted)`).toContain(messageOf(res));
      denied += 1;
      expect(await auditCount(h, w.org.id, "ROLE_DENIED"), `${label}: exactly one ROLE_DENIED row for this call`).toBe(denied);
    }
    const afterDenied = await worldPrint(h, w.org.id);
    expect({ ...afterDenied, audit: 0 }, "nothing was written by a refused Reviewer").toEqual({ ...before, audit: 0 });
    expect((await followUpAudit()).filter((a) => a.target_id === target.companyId), "and no request row").toEqual([]);

    const anon = await anonymous(appBase!, "POST", "/api/drafts/follow-up", { outreach_id: target.msg.id });
    expect(anon.status, "no session is 401").toBe(401);
    expect(anon.headers.get("cache-control") ?? "").toMatch(/no-store/);
    expect(ApiError.parse(await anon.json()).error.code).toBe("UNAUTHENTICATED");
    expect((await worldPrint(h, w.org.id)).draftRows, "no draft row was added by the anonymous call").toBe(afterDenied.draftRows);
  }, T);

  it("CR015-D01 (cross-org): another organization's outreach id and an unknown id are 404 with identical bodies; the foreign one is audited CROSS_ORG_ACCESS_DENIED in the caller's log only; nothing is written; a non-uuid id is 400", async () => {
    const mine = await sent();
    const foreign = await seedSentFirst(other);
    const ownBefore = await worldPrint(h, w.org.id);
    const otherBefore = await worldPrint(h, other.org.id);
    const crossOwn = await auditCount(h, w.org.id, "CROSS_ORG_ACCESS_DENIED");
    const crossOther = await auditCount(h, other.org.id, "CROSS_ORG_ACCESS_DENIED");

    const unknown = await ask(w.researcher, NO_SUCH_UUID);
    expectCrossOrgDenied(unknown);
    expectNoStore(unknown, "an unknown id");
    expect(await auditCount(h, w.org.id, "CROSS_ORG_ACCESS_DENIED"), "an unknown id writes no CROSS_ORG_ACCESS_DENIED row").toBe(crossOwn);

    const res = await ask(w.researcher, foreign.msg.id);
    expectCrossOrgDenied(res, unknown);
    expectNoStore(res, "another organization's id");
    const rows = (await h.auditEvents(w.org.id, "CROSS_ORG_ACCESS_DENIED")).filter((r) => r.target_id === foreign.msg.id);
    expect(rows, "one row in the CALLER's log").toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: w.researcher.user.id, target_type: "outreach_message", target_id: foreign.msg.id });
    expect(await auditCount(h, w.org.id, "CROSS_ORG_ACCESS_DENIED")).toBe(crossOwn + 1);
    expect(await auditCount(h, other.org.id, "CROSS_ORG_ACCESS_DENIED"), "nothing in the other organization's log").toBe(crossOther);
    expect({ ...(await worldPrint(h, w.org.id)), audit: 0 }, "nothing was written in the caller's organization").toEqual({ ...ownBefore, audit: 0 });
    expect(await worldPrint(h, other.org.id), "nothing was written or audited in the other organization").toEqual(otherBefore);

    // the other organization's person cannot reach my message either; the two answers are the same shape
    const back = await seen(await followUpRaw(other.researcher, mine.msg.id));
    expectCrossOrgDenied(back, unknown);
    const bad = await ask(w.researcher, "not-a-uuid");
    expectApiError(bad, 400, "VALIDATION_FAILED");
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D01 (refusals): a REPLIED, MEETING or BOUNCED first message is 409 with the outcome sentence (the Outreach list says the same); NO_REPLY is eligible; nothing is written", async () => {
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED"] as const) {
      const m = await sent();
      await setOutcome(w.reviewer, m.msg.id, outcome);
      await refusedWith(w.researcher, m.msg.id, FOLLOW_UP_OUTCOME_MESSAGE, `outcome ${outcome}`);
      const item = outreachOfDraft(await listOutreach(w.researcher), m.draftId);
      expect(item?.follow_up_draft, `the list for ${outcome}`).toEqual({ draft: null, can_request: false, reason: FOLLOW_UP_OUTCOME_MESSAGE });
    }
    const quiet = await sent();
    await setOutcome(w.reviewer, quiet.msg.id, "NO_REPLY");
    const v = await created(w.researcher, quiet.msg.id);
    expect(v.follow_up_to, "NO_REPLY is the case a follow-up exists for").toMatchObject({ outcome: "NO_REPLY" });
    expect(v).toMatchObject({ sequence: 2, state: "DRAFT_READY" });
  }, T);

  it("CR015-D01 (refusals): a company that is ON_HOLD, SUPPRESSED or an existing client is 409 with the blocked sentence (the list says the same); nothing is written; it works again once the company is back in good standing", async () => {
    for (const standing of ["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT"] as const) {
      const m = await sent();
      if (standing === "ON_HOLD") await seedHold(w, m.companyId, "QA hold for CR015-D01");
      else await setCompanyStatus(w, m.companyId, standing);
      await refusedWith(w.researcher, m.msg.id, FOLLOW_UP_BLOCKED_MESSAGE, standing);
      expect(outreachOfDraft(await listOutreach(w.researcher), m.draftId)?.follow_up_draft, `the list for ${standing}`).toEqual({ draft: null, can_request: false, reason: FOLLOW_UP_BLOCKED_MESSAGE });
      if (standing !== "ON_HOLD") {
        await setCompanyStatus(w, m.companyId, "RESEARCHED");
        expect(outreachOfDraft(await listOutreach(w.researcher), m.draftId)?.follow_up_draft, "eligible again").toEqual({ draft: null, can_request: true, reason: null });
        expect(await created(w.researcher, m.msg.id)).toMatchObject({ sequence: 2, state: "DRAFT_READY" });
      }
    }
  }, T);

  it("CR015-D01 (refusals): a follow-up that is APPROVED is 409 \"already exists\"; one that was EXPORTED is 409 \"already copied or exported\"; nothing is written; no second chain starts", async () => {
    const approvedOne = await sent();
    await seedFollowUpRow(w, approvedOne, { state: "APPROVED" });
    await refusedWith(w.researcher, approvedOne.msg.id, FOLLOW_UP_EXISTS_MESSAGE, "an APPROVED follow-up");
    expect(outreachOfDraft(await listOutreach(w.researcher), approvedOne.draftId)?.follow_up_draft).toMatchObject({ can_request: false, reason: FOLLOW_UP_EXISTS_MESSAGE, draft: { state: "APPROVED", version: 1 } });

    const exportedOne = await sent();
    await seedFollowUpRow(w, exportedOne, { state: "EXPORTED" });
    await refusedWith(w.researcher, exportedOne.msg.id, FOLLOW_UP_ALREADY_SENT_MESSAGE, "an EXPORTED follow-up");
    expect(outreachOfDraft(await listOutreach(w.researcher), exportedOne.draftId)?.follow_up_draft).toMatchObject({ can_request: false, reason: FOLLOW_UP_ALREADY_SENT_MESSAGE, draft: { state: "EXPORTED" } });
    expect(chainLabels(await dbChain(h, w.org.id, exportedOne.companyId)), "no sequence 3 and no second chain").toEqual(["1.1:EXPORTED", "2.1:EXPORTED"]);
    // the Reviewer's list says why a person who writes drafts may not ask, in the role's own sentence
    expect(outreachOfDraft(await listOutreach(w.reviewer), approvedOne.draftId)?.follow_up_draft?.can_request, "a Reviewer-only person cannot ask").toBe(false);
  }, T);

  it("CR015-D01 (refusals): no selected offer is 409 \"Choose an offer first\"; a first message whose snapshot holds no citable fact is 409 with the facts sentence; nothing is written", async () => {
    const noOffer = await seedSentFirst(other);
    const beforeOther = await worldPrint(h, other.org.id);
    const res = seen(await followUpRaw(other.researcher, noOffer.msg.id));
    expectApiError(res, 409, "CONFLICT");
    expectNoStore(res, "no offer");
    expect(messageOf(res)).toMatch(/Choose an offer first/);
    expect(await worldPrint(h, other.org.id), "nothing was written or audited").toEqual(beforeOther);

    // a sent first message whose draft stored no evidence at all
    const co = await seedCompany(w, { name: "D01 No Facts Ltd" });
    const draftId = await seedDraft(w, {
      companyId: co.id, subject: "A note about your site", segments: cleanSegments({ leeds: NO_SUCH_UUID, careers: NO_SUCH_UUID }, w.sender || "Clear, fast websites for new logistics sites"),
      evidence: [], state: "EXPORTED", approvedBy: w.reviewer.user.id,
    });
    const msg = await markSent(w.reviewer, draftId, { channel: "email" });
    await refusedWith(w.researcher, msg.id, FOLLOW_UP_FACTS_MESSAGE, "no citable fact");
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D01 (write again): Write again makes version 2 of sequence 2 (version 1 becomes EDITED, the first message's chain is untouched); versions count per sequence; REJECTED and REVOKED allow it, APPROVED does not", async () => {
    const m = await sent();
    const firstRowBefore = (await dbChain(h, w.org.id, m.companyId))[0];
    const v1 = await created(w.researcher, m.msg.id);
    const v2 = await created(w.researcher, m.msg.id);
    expect(v2).toMatchObject({ sequence: 2, version: 2, state: "DRAFT_READY", follow_up_to: v1.follow_up_to });
    expect(v2.id).not.toBe(v1.id);
    let rows = await dbChain(h, w.org.id, m.companyId);
    expect(chainLabels(rows), "version 1 is replaced; the first message is untouched").toEqual(["1.1:EXPORTED", "2.1:EDITED", "2.2:DRAFT_READY"]);
    expect(rows[0]).toEqual(firstRowBefore);
    expect(rows.slice(1).map((r) => r.parent_draft_id), "every version has the same parent").toEqual([m.draftId, m.draftId]);
    const requests = (await followUpAudit()).filter((a) => a.target_id === m.companyId);
    expect(requests).toHaveLength(2);
    expect(requests[1].details, "the second request names the version it replaces").toMatchObject({ previous_version: 1 });
    expect(requests[0].details, "the first does not").not.toHaveProperty("previous_version");
    const history = await getCompanyDrafts(w.reviewer, m.companyId);
    expect(history.drafts.map((d) => `${d.sequence ?? 1}.${d.version}:${d.state}`), "sequence 1 first, then sequence 2 with the newest version first").toEqual(["1.1:EXPORTED", "2.2:DRAFT_READY", "2.1:EDITED"]);

    // REJECTED allows Write again
    await rejectDraft(w.reviewer, v2.id, { reason: "Too long for a reminder" });
    const v3 = await created(w.researcher, m.msg.id);
    expect(v3).toMatchObject({ version: 3, state: "DRAFT_READY" });
    // APPROVED does not; REVOKED does
    expect((await approve(w.reviewer, v3.id)).state).toBe("APPROVED");
    await refusedWith(w.researcher, m.msg.id, FOLLOW_UP_EXISTS_MESSAGE, "an APPROVED version");
    await revokeDraft(w.reviewer, v3.id);
    const v4 = await created(w.researcher, m.msg.id);
    expect(v4).toMatchObject({ version: 4, state: "DRAFT_READY" });
    rows = await dbChain(h, w.org.id, m.companyId);
    expect(rows.filter((r) => r.sequence === 2).map((r) => r.version), "versions of sequence 2 are 1 to 4, each once").toEqual([1, 2, 3, 4]);
    expect(rows.filter((r) => r.sequence === 1).map((r) => r.version), "the first message is still one version").toEqual([1]);
    expect(rows.filter((r) => r.state === "DRAFT_READY" && r.sequence === 2), "one follow-up waits").toHaveLength(1);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D01 (chain): the whole chain with the mock AI: first message exported and marked sent, follow-up requested, edited, approved, copied, marked sent; the numbers count the company once", async () => {
    // the first message through the routes (mock AI), in a campaign
    const company = await seedScenario(w, { name: "D01 Chain Freight Ltd" });
    const camp = await createCampaign(w.reviewer, `d01 chain ${h.runId}`, "email");
    await addToCampaign(w.reviewer, camp.id, [company.companyId]);
    const first = await generateDraft(w.researcher, company.companyId);
    expect(first).toMatchObject({ state: "DRAFT_READY", version: 1 });
    expect(first.sequence ?? 1, "a first message is sequence 1").toBe(1);
    expect(first.follow_up_to ?? null, "a first message follows nothing").toBeNull();
    await approve(w.reviewer, first.id);
    expect((await copyDraft(w.reviewer, first.id, "email")).draft.state).toBe("EXPORTED");
    const dueBefore = (await getSummary(w.admin)).outreach!.follow_ups_due;
    const firstMsg = await markSent(w.reviewer, first.id, { channel: "email", follow_up_on: today });
    expect(firstMsg.sequence ?? 1).toBe(1);
    expect(firstMsg.follow_up_on, "the reminder is set").toBe(today);
    expect(firstMsg.follow_up_draft, "a first message says where its follow-up stands, for the person who marked it (a Reviewer-only person does not write drafts)").toEqual({ draft: null, can_request: false, reason: FOLLOW_UP_ROLE_MESSAGE });
    expect(outreachOfDraft(await listOutreach(w.researcher), first.id)?.follow_up_draft, "a Researcher may ask").toEqual({ draft: null, can_request: true, reason: null });
    expect(firstMsg.campaign?.id, "the active campaign is copied into the first message").toBe(camp.id);

    // request, edit (a clean edit: version 2, DRAFT_READY), approve, copy
    const f1 = await created(w.researcher, firstMsg.id);
    expect(f1).toMatchObject({ sequence: 2, version: 1, state: "DRAFT_READY" });
    const edited = await editDraft(w.reviewer, f1.id, { subject: "A quick follow-up to my earlier note", segments: segmentsOf(f1) });
    expect(edited).toMatchObject({ sequence: 2, version: 2, state: "DRAFT_READY", subject: "A quick follow-up to my earlier note" });
    expect(edited.follow_up_to, "an edit keeps the follow-up a follow-up of the same message").toEqual(f1.follow_up_to);
    expect((await getDraft(w.reviewer, f1.id)).state, "the version it replaced").toBe("EDITED");
    expect((await approve(w.reviewer, edited.id)).state).toBe("APPROVED");
    const copied = await copyDraft(w.reviewer, edited.id, "email");
    expect(copied.draft.state).toBe("EXPORTED");
    expect(copied.draft).toMatchObject({ sequence: 2 });

    // marked as sent through the route: a second message of the same company
    const dueMid = (await getSummary(w.admin)).outreach!.follow_ups_due;
    expect(dueMid, "the first message's reminder (today) is still counted until the follow-up is sent").toBe(dueBefore + 1);
    const followMsg = await markSent(w.reviewer, edited.id, { channel: "email", follow_up_on: today });
    expect(followMsg).toMatchObject({ draft_id: edited.id, company_id: company.companyId, sequence: 2 });
    expect(followMsg.follow_up_draft, "a follow-up has no follow-up").toBeUndefined();
    expect(followMsg.campaign?.id, "the follow-up message copies the company's ACTIVE campaign").toBe(camp.id);

    const msgs = await dbOutreach(h, w.org.id, `&company_id=eq.${company.companyId}`);
    expect(msgs).toHaveLength(2);
    const firstRow = msgs.find((r) => r.draft_id === first.id)!;
    const followRow = msgs.find((r) => r.draft_id === edited.id)!;
    expect(firstRow.follow_up_on, "sending the follow-up answers the first message's reminder").toBeNull();
    expect(followRow.campaign_id).toBe(camp.id);
    expect(firstRow.campaign_id).toBe(camp.id);
    const sentAudit = (await h.auditEvents(w.org.id, "OUTREACH_MARKED_SENT"));
    const followAudit = sentAudit.find((a) => a.target_id === followRow.id)!;
    expect(followAudit.details, "the follow-up's audit row names its sequence, its parent and the cleared reminder").toMatchObject({ sequence: 2, parent_draft_id: first.id, cleared_parent_follow_up: true, draft_id: edited.id });
    expect(sentAudit.find((a) => a.target_id === firstRow.id)!.details, "a first message's audit row has no sequence").not.toHaveProperty("sequence");

    // Home and the campaign count the company ONCE, follow_ups_due counts messages
    const numbers = (await getSummary(w.admin)).outreach!;
    const want = await expectedNumbers(h, w.org.id);
    expect(numbers).toEqual(want);
    const companiesWithMessages = new Set((await dbOutreach(h, w.org.id)).map((r) => r.company_id)).size;
    const allMessages = (await dbOutreach(h, w.org.id)).length;
    expect(allMessages, "this company has two messages").toBeGreaterThan(companiesWithMessages);
    expect(numbers.contacted, "contacted counts companies, not messages").toBe(companiesWithMessages);
    await setFollowUp(w.reviewer, firstMsg.id, today); // both messages of the company are due now
    const both = (await getSummary(w.admin)).outreach!;
    expect(both.follow_ups_due, "follow_ups_due counts messages: the company is due twice").toBe(numbers.follow_ups_due + 1);
    expect(both.contacted, "contacted does not move").toBe(numbers.contacted);
    expect(both).toEqual(await expectedNumbers(h, w.org.id));
    await setFollowUp(w.reviewer, firstMsg.id, null);

    const detail = await getCampaign(w.reviewer, camp.id);
    expect(detail.campaign.funnel, "the campaign funnel equals the independent count from the tables").toEqual(await expectedFunnel(h, w.org.id, camp.id));
    expect(detail.campaign.funnel, "one company, sent once").toMatchObject({ companies: 1, sent: 1, replied: 0 });

    // the Outreach list shows both rows; the first says where its follow-up stands
    const list = await listOutreach(w.researcher);
    const listFirst = outreachOfDraft(list, first.id)!;
    const listFollow = outreachOfDraft(list, edited.id)!;
    expect(outreachOfDraft(await listOutreach(w.reviewer), first.id)?.follow_up_draft, "a Reviewer-only person sees the role sentence first").toMatchObject({ draft: { id: edited.id, state: "EXPORTED", version: 2 }, can_request: false, reason: FOLLOW_UP_ROLE_MESSAGE });
    expect(listFirst.follow_up_draft).toEqual({ draft: { id: edited.id, state: "EXPORTED", version: 2 }, can_request: false, reason: FOLLOW_UP_ALREADY_SENT_MESSAGE });
    expect(listFirst.follow_up_on, "the first message's reminder is gone").toBeNull();
    expect(listFollow.sequence).toBe(2);
    expect(listFollow.follow_up_draft, "the follow-up row carries no follow_up_draft").toBeUndefined();
    const companyList = await companyOutreach(w.reviewer, company.companyId);
    expect(companyList.messages.map((m) => m.draft_id).sort(), "the company page lists both").toEqual([first.id, edited.id].sort());
    const seenView = await getDraft(w.reviewer, edited.id);
    expect(seenView.outreach?.sent, "the approval view of the follow-up points at its own sent message").toMatchObject({ id: followMsg.id, draft_id: edited.id });
    // Observed, not asserted (the contract makes `sequence` optional, absent = 1): where a follow-up message says it is sequence 2
    console.warn(`[CR015-D01] sequence of the follow-up message: mark-as-sent ${String(followMsg.sequence)}, list ${String(listFollow.sequence)}, company page ${String(companyList.messages.find((m) => m.draft_id === edited.id)?.sequence)}, approval view outreach.sent ${String(seenView.outreach?.sent?.sequence)}`);

    // GET /api/companies/[id]/drafts returns both chains, sequence 1 first
    const history = await getCompanyDrafts(w.reviewer, company.companyId);
    expect(history.drafts.map((d) => `${d.sequence ?? 1}.${d.version}:${d.state}`)).toEqual(["1.1:EXPORTED", "2.2:EXPORTED", "2.1:EDITED"]);
    const dbRows = await dbChain(h, w.org.id, company.companyId);
    expect(chainLabels(dbRows)).toEqual(["1.1:EXPORTED", "2.1:EDITED", "2.2:EXPORTED"]);
    expect(dbRows.slice(1).every((r) => r.parent_draft_id === first.id)).toBe(true);

    // one follow-up per first message: another request is refused; a follow-up message has no follow-up (404)
    await refusedWith(w.researcher, firstMsg.id, FOLLOW_UP_ALREADY_SENT_MESSAGE, "after the follow-up was sent");
    const noFollowUpOfAFollowUp = await ask(w.researcher, followMsg.id);
    expectApiError(noFollowUpOfAFollowUp, 404, "NOT_FOUND");
    expect(await dbOutreachByDraft(h, w.org.id, edited.id)).toHaveLength(1);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D01 (not needed): after a REPLIED outcome the waiting follow-up warns FOLLOW_UP_NOT_NEEDED, offers no approve, edit, copy or export; those are 409 with the not-needed sentence; reject (and revoke) still work", async () => {
    const a = await sent(); // its follow-up stays DRAFT_READY
    const b = await sent(); // its follow-up is APPROVED
    const fa = await created(w.researcher, a.msg.id);
    const fb = await created(w.researcher, b.msg.id);
    expect((await approve(w.reviewer, fb.id)).state).toBe("APPROVED");
    const queueBefore = await getQueue(w.reviewer);
    expect(queueBefore.items.find((i) => i.id === fa.id), "the waiting follow-up is a queue row of its own, tagged sequence 2").toMatchObject({ sequence: 2, company_id: a.companyId });
    expect(queueBefore.items.find((i) => i.id === fa.id)?.flags, "needed: no warning flag").not.toContain("WARNINGS");

    await setOutcome(w.reviewer, a.msg.id, "REPLIED");
    await setOutcome(w.reviewer, b.msg.id, "MEETING");

    for (const c of [w.reviewer, w.admin, w.researcher]) {
      const va = await getDraft(c, fa.id);
      expect(va.warnings, "the warning").toContain("FOLLOW_UP_NOT_NEEDED");
      expect(va.follow_up_to, "the outcome now").toMatchObject({ outcome: "REPLIED" });
      expect(va.can).toMatchObject({ approve: false, edit: false, copy: false, export: false });
    }
    expect((await getDraft(w.reviewer, fa.id)).can.reject, "reject is the way out").toBe(true);
    const vb = await getDraft(w.reviewer, fb.id);
    expect(vb.warnings).toContain("FOLLOW_UP_NOT_NEEDED");
    expect(vb.follow_up_to).toMatchObject({ outcome: "MEETING" });
    expect(vb.can).toMatchObject({ approve: false, edit: false, copy: false, export: false });
    const queueAfter = await getQueue(w.reviewer);
    expect(queueAfter.items.find((i) => i.id === fa.id)?.flags, "the queue row carries the warning flag").toContain("WARNINGS");

    const before = await worldPrint(h, w.org.id);
    const body = { subject: "A short follow-up to my earlier note", segments: segmentsOf(fa) };
    const calls: [string, HttpResult][] = [
      ["approve (ready)", seen(await approveRaw(w.reviewer, fa.id))],
      ["edit (ready)", seen(await editDraftRaw(w.reviewer, fa.id, body))],
      ["copy (approved)", seen(await copyRaw(w.reviewer, fb.id, "email"))],
      ["export (approved)", seen(await exportRaw(w.reviewer, [fb.id]))],
    ];
    for (const [label, res] of calls) {
      expectApiError(res, 409, "CONFLICT");
      expectNoStore(res, label);
      expect(messageOf(res), `${label}: the fixed sentence`).toBe(FOLLOW_UP_NOT_NEEDED_MESSAGE);
    }
    expect({ ...(await worldPrint(h, w.org.id)), audit: 0 }, "no draft row, state or message changed").toEqual({ ...before, audit: 0 });
    expect((await dbChain(h, w.org.id, a.companyId)).filter((r) => r.sequence === 2).map((r) => r.state)).toEqual(["DRAFT_READY"]);
    expect((await dbChain(h, w.org.id, b.companyId)).filter((r) => r.sequence === 2).map((r) => r.state)).toEqual(["APPROVED"]);

    // reject works (a reason of at least 3 characters); revoke works on the approved one, then reject
    const tooShort = seen(await rejectRaw(w.reviewer, fa.id, { reason: "ab" }));
    expectApiError(tooShort, 400, "VALIDATION_FAILED");
    expect((await getDraft(w.reviewer, fa.id)).state, "a refused reject changes nothing").toBe("DRAFT_READY");
    const rejected = await rejectDraft(w.reviewer, fa.id, { reason: "Not needed after the reply" });
    expect(rejected.state).toBe("REJECTED");
    const revoked = await revokeDraft(w.reviewer, fb.id);
    expect(["REVOKED", "DRAFT_READY"]).toContain(revoked.state);
    expect((await rejectDraft(w.reviewer, fb.id, { reason: "Not needed after the meeting" })).state).toBe("REJECTED");
    expect((await dbChain(h, w.org.id, b.companyId)).filter((r) => r.sequence === 2).map((r) => r.state)).toEqual(["REJECTED"]);
    expect((await getQueue(w.reviewer)).items.find((i) => i.id === fa.id), "no longer in the queue").toBeUndefined();
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D01 (suppression): a suppression voids a waiting follow-up (one DRAFT_VOIDED row, the first message untouched); the queue lists first messages and follow-ups as separate rows", async () => {
    const s = await sent();
    const fs = await created(w.researcher, s.msg.id);
    const keep = await sent();
    const fk = await created(w.researcher, keep.msg.id);
    const firstWaiting = await seedScenario(w, { name: "D01 Waiting First Ltd", keys: ["leeds", "careers"], draft: { state: "DRAFT_READY", requestedBy: w.researcher.user.id } });

    const queue = await getQueue(w.reviewer);
    const followRow = queue.items.find((i) => i.id === fs.id);
    const firstRow = queue.items.find((i) => i.id === firstWaiting.draftId);
    expect(followRow, "the follow-up is a row").toMatchObject({ sequence: 2, company_id: s.companyId, version: 1 });
    expect(firstRow, "a first message is a row of its own").toBeDefined();
    expect(firstRow?.sequence ?? 1, "a first message is sequence 1").toBe(1);
    expect(queue.items.filter((i) => (i.sequence ?? 1) === 2).length, "follow-ups and first messages are told apart").toBeGreaterThanOrEqual(2);

    const upload = await uploadList(w.admin, "suppression", [s.scenario.domain], { reason: "opted out" });
    expect(upload.companies_suppressed).toBe(1);
    const rows = await dbChain(h, w.org.id, s.companyId);
    expect(chainLabels(rows), "the follow-up is VOIDED; the first message (already sent) is left as it is").toEqual(["1.1:EXPORTED", "2.1:VOIDED"]);
    expect(rowsFor(await allAuditRows(h, w.org.id), "DRAFT_VOIDED", fs.id), "one DRAFT_VOIDED row for it").toHaveLength(1);
    expect((await getQueue(w.reviewer)).items.find((i) => i.id === fs.id), "it left the queue").toBeUndefined();
    expect((await getQueue(w.reviewer)).items.find((i) => i.id === fk.id), "another company's follow-up stays").toBeDefined();
    await refusedWith(w.researcher, s.msg.id, FOLLOW_UP_BLOCKED_MESSAGE, "after the suppression");
    expect((await getDraft(w.reviewer, fs.id)).can, "nothing can be done with a voided follow-up").toMatchObject({ approve: false, edit: false, copy: false, export: false });
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D01 (audit): no message text, subject or quote is in any audit row of the organization; FOLLOWUP_DRAFT_REQUESTED holds ids and counts only; no answer carries a user id", async () => {
    const audit = await allAuditRows(h, w.org.id);
    const drafts = await dbOrgDrafts(h, w.org.id);
    expect(drafts.some((d) => d.sequence === 2), "there are follow-ups to check").toBe(true);
    const texts = [...chainTexts(drafts), ...draftTexts("A short follow-up to my earlier note", [])];
    expect(textLeaks(audit, texts), "no subject, message text or quote in any audit row").toEqual([]);
    const requested = audit.filter((a) => a.action === "FOLLOWUP_DRAFT_REQUESTED");
    expect(requested.length).toBeGreaterThan(5);
    const allowed = new Set(["company_id", "outreach_id", "parent_draft_id", "facts", "previous_version", "reader_feedback"]);
    for (const r of requested) {
      expect(r.target_type).toBe("company");
      for (const k of Object.keys(r.details as object)) expect(allowed.has(k), `FOLLOWUP_DRAFT_REQUESTED holds only ids and counts (found "${k}")`).toBe(true);
    }
    const ids = [...people().map((c) => c.user.id), w.org.id, other.org.id];
    for (const [i, text] of answers.entries()) for (const id of ids) expect(text, `answer ${i} carries a user or organization id`).not.toContain(id);
  }, T);
});
