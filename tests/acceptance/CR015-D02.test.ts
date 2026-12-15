/**
 * CR015-D02: the follow-up message, part 2: V7 "no false familiarity" and the AI half (CR-015 phase D; kickoff "Phase D design" D5 to D7; lib/domain/draft-validator.ts V7;
 * lib/ai/draft-mock.ts follow-up modes). WS-QA.
 *
 * Live, route level, mock AI (AI_PROVIDER=mock on the app; the company's DOMAIN picks the mode: followuponce.example fails V7 first and passes on the retry, followupcall.example fails V7
 * on both attempts, followupnumber.example fails V3 on both, every other domain writes the clean follow-up). The development file queue is NOT exercised here. Skipped with a printed reason
 * without the Supabase variables, APP_BASE_URL and M5_READY=1. Needs the phase D migrations applied and the build that has POST /api/drafts/follow-up. One world, deleted in afterAll.
 *
 * Test name -> requirement
 *   "CR015-D02 (mock, once): ..."     V7 failure is regenerated once, then passes (the same as the offline test of the same domain)
 *   "CR015-D02 (mock, call): ..."     V7 failing twice ends NEEDS_RESOLUTION: never ready, never approvable; Write again works from it
 *   "CR015-D02 (mock, number): ..."   V3 (a number that is in no quote) follows the same path
 *   "CR015-D02 (edit, V7): ..."       an edit of a follow-up that claims a call, a reply, an agreement or several earlier messages is 400 with V7 on the segment (or the subject) and NOTHING saved
 *   "CR015-D02 (edit, honest): ..."   honest wording passes; the same claim in an edit of a FIRST message is not refused by V7
 *   "CR015-D02 (facts): ..."          a follow-up uses only the first message's snapshot: a new finding is never cited, and an edit that cites it fails V1
 *   "CR015-D02 (audit): ..."          no message text, subject or quote in any audit row; the audit rows carry sequence 2
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DraftView, type DraftSegment } from "../../lib/contracts/draft";
import { ApiError } from "../../lib/contracts/org";
import { announceSkip, appBase, live } from "../support/env";
import {
  approveRaw, draftTexts, editDraft, editDraftRaw, failuresOf, getDraft, getQueue, makeM5World, rowsFor, seedFinding, seedScenario, textLeaks, type AuditRow, type M5World,
} from "../support/m5";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";
import {
  allAuditRows, chainLabels, chainTexts, cr015SkipReason, dbChain, dbOrgDrafts, expectNoStore, followUpDomain, followUpRaw, seedSentFirst, worldPrint,
} from "../support/cr015";
import { prdFacts } from "../fixtures/drafts";

const skip = cr015SkipReason(true);
announceSkip("CR015-D02", skip);

const T = 300_000;

/** The honest sentence the mock writes first: a question that points at the ONE earlier message (it needs no fact). */
const EARLIER_NOTE = "Could you take a quick look at my earlier note?";

/** Wording V7 must refuse in a follow-up, one or two per group (tests the offline suite lib/domain/draft-validator-followup.test.ts already proves for the validator itself). All are questions: they need no fact, so V7 is the only rule that can fire. */
const FALSE_FAMILIARITY: [group: string, text: string][] = [
  ["REPLY", "Thanks for getting back to me last week?"],
  ["REPLY", "It was great to hear from you, so may I ask one more thing?"],
  ["CALL", "Is it still a good time after our call last week?"],
  ["CALL", "Since we spoke last week, are you still interested?"],
  ["AGREEMENT", "As we discussed, shall I send the details?"],
  ["AGREEMENT", "You agreed to look at it, so is now fine?"],
  ["SAID", "You mentioned that you are busy, so is this a better time?"],
  ["SEVERAL_MESSAGES", "Did my previous emails reach you?"],
  ["SEVERAL_MESSAGES", "I have written to you several times, so may I ask once more?"],
  ["RELATIONSHIP", "How is our partnership going?"],
  ["SEEN", "I see you opened my message, so may I ask one thing?"],
];

describe.skipIf(!!skip)("CR015-D02: the follow-up message, V7 and the mock AI (live, route level)", () => {
  let h: Harness;
  let w: M5World;
  const answers: string[] = [];
  const texts: string[] = [];

  const segmentsOf = (v: DraftView): DraftSegment[] => v.segments.map((s) => ({ type: s.type, text: s.text, fact_ids: s.fact_ids }));
  const withSegment = (segments: DraftSegment[], at: number, seg: DraftSegment): DraftSegment[] => segments.map((s, i) => (i === at ? seg : s));
  const fieldsOf = (res: HttpResult): Record<string, string> => ApiError.parse(res.json).error.fields ?? {};
  const requestOf = async (c: TestClient, id: string): Promise<{ res: HttpResult; view: DraftView }> => {
    const res = await followUpRaw(c, id);
    answers.push(res.text);
    expect(res.status, `request a follow-up (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(201);
    expectNoStore(res, "the request");
    return { res, view: DraftView.parse(res.json) };
  };
  /** The rule names of a DRAFT_INVALID audit row: its `rules` hold { rule, segment } (ids and positions, never text). */
  const rulesOf = (r: AuditRow): string[] => ((r.details as { rules: { rule: string; segment: number | null }[] }).rules ?? []).map((x) => x.rule);
  const auditOf = async (action: string, companyId?: string): Promise<AuditRow[]> =>
    (await h.auditEvents(w.org.id, action)).filter((r) => companyId === undefined || JSON.stringify(r.details ?? {}).includes(companyId) || r.target_id === companyId);

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "cr15d02");
  }, 600_000);
  afterAll(async () => { await h?.cleanup(); }, 300_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D02 (mock, once): followuponce.example fails V7 first and is regenerated once; the second answer passes: DRAFT_READY, sequence 2, version 1, one DRAFT_INVALID row with sequence 2 and rule V7", async () => {
    const m = await seedSentFirst(w, { domain: followUpDomain("once") });
    const { view: v } = await requestOf(w.researcher, m.msg.id);
    expect(v).toMatchObject({ sequence: 2, version: 1, state: "DRAFT_READY" });
    expect(v.validation?.passed).toBe(true);
    const invalid = (await auditOf("DRAFT_INVALID", m.companyId)).filter((r) => (r.details as { sequence?: number }).sequence === 2);
    expect(invalid, "exactly one failed attempt, with the follow-up's sequence").toHaveLength(1);
    expect(invalid[0].details).toMatchObject({ company_id: m.companyId, sequence: 2, attempt: 1, rules: [{ rule: "V7", segment: 0 }] });
    const row = (await dbChain(h, w.org.id, m.companyId)).find((r) => r.sequence === 2)!;
    expect(row.state).toBe("DRAFT_READY");
    expect(row.segments.map((s) => s.text).join(" "), "the saved wording is the honest one, not the false claim").not.toMatch(/our call|we spoke/i);
    expect(row.segments[0].text).toBe(EARLIER_NOTE);
    texts.push(...chainTexts([row]));
  }, T);

  it("CR015-D02 (mock, call): followupcall.example fails V7 twice: NEEDS_RESOLUTION with the single rule V7, never DRAFT_READY, not in the queue, not approvable; Write again works from it", async () => {
    const m = await seedSentFirst(w, { domain: followUpDomain("call") });
    const { view: v1 } = await requestOf(w.researcher, m.msg.id);
    expect(v1).toMatchObject({ sequence: 2, version: 1, state: "NEEDS_RESOLUTION" });
    expect(v1.validation?.passed).toBe(false);
    expect(v1.validation?.failures.map((f) => f.rule), "the one reason").toEqual(["V7"]);
    const invalid = (await auditOf("DRAFT_INVALID", m.companyId)).filter((r) => (r.details as { sequence?: number }).sequence === 2);
    expect(invalid.map((r) => (r.details as { attempt: number }).attempt), "two failed attempts, then it stops").toEqual([1, 2]);
    for (const r of invalid) expect(rulesOf(r)).toEqual(["V7"]);
    expect(rowsFor(await allAuditRows(h, w.org.id), "DRAFT_VALID", v1.id), "no DRAFT_VALID row for a draft that never passed").toEqual([]);

    expect((await getQueue(w.reviewer)).items.find((i) => i.id === v1.id), "a NEEDS_RESOLUTION follow-up never waits in the queue").toBeUndefined();
    const view = await getDraft(w.reviewer, v1.id);
    expect(view.state).toBe("NEEDS_RESOLUTION");
    expect(view.can, "nothing can be approved, copied or exported").toMatchObject({ approve: false, copy: false, export: false });
    const before = await worldPrint(h, w.org.id);
    const approved = await approveRaw(w.reviewer, v1.id);
    expect(approved.status, `approve is refused (HTTP ${approved.status}: ${approved.text.slice(0, 200)})`).toBe(409);
    expect(ApiError.parse(approved.json).error.code).toBe("CONFLICT");
    expect({ ...(await worldPrint(h, w.org.id)), audit: 0 }, "nothing changed").toEqual({ ...before, audit: 0 });
    expect((await dbChain(h, w.org.id, m.companyId)).find((r) => r.sequence === 2)!.state).toBe("NEEDS_RESOLUTION");

    // Write again works from NEEDS_RESOLUTION: a new version of the same chain (the domain fails again, so it ends the same way)
    const { view: v2 } = await requestOf(w.researcher, m.msg.id);
    expect(v2).toMatchObject({ sequence: 2, version: 2, state: "NEEDS_RESOLUTION" });
    expect(v2.follow_up_to).toEqual(v1.follow_up_to);
    const rows = await dbChain(h, w.org.id, m.companyId);
    expect(rows.filter((r) => r.sequence === 2).map((r) => r.version)).toEqual([1, 2]);
    expect(rows.filter((r) => r.sequence === 2).every((r) => r.parent_draft_id === m.draftId)).toBe(true);
    expect(chainLabels(rows.filter((r) => r.sequence === 1))).toEqual(["1.1:EXPORTED"]);
    const requests = await auditOf("FOLLOWUP_DRAFT_REQUESTED", m.companyId);
    expect(requests).toHaveLength(2);
    expect(requests[1].details, "the second request names the version it follows").toMatchObject({ previous_version: 1 });
    expect(rows.some((r) => r.sequence === 2 && r.state === "DRAFT_READY"), "never ready").toBe(false);
    texts.push(...chainTexts(rows));
  }, T);

  it("CR015-D02 (mock, number): followupnumber.example fails V3 (a number that is in no quote) twice: NEEDS_RESOLUTION, never ready, not approvable; Write again works from it", async () => {
    const m = await seedSentFirst(w, { domain: followUpDomain("number") });
    const { view: v1 } = await requestOf(w.researcher, m.msg.id);
    expect(v1).toMatchObject({ sequence: 2, version: 1, state: "NEEDS_RESOLUTION" });
    expect(v1.validation?.failures.map((f) => f.rule), "V3 is among the reasons").toContain("V3");
    const invalid = (await auditOf("DRAFT_INVALID", m.companyId)).filter((r) => (r.details as { sequence?: number }).sequence === 2);
    expect(invalid).toHaveLength(2);
    for (const r of invalid) expect(rulesOf(r)).toContain("V3");
    expect((await getQueue(w.reviewer)).items.find((i) => i.id === v1.id)).toBeUndefined();
    expect((await getDraft(w.reviewer, v1.id)).can.approve).toBe(false);
    const approved = await approveRaw(w.reviewer, v1.id);
    expect(approved.status).toBe(409);
    const { view: v2 } = await requestOf(w.researcher, m.msg.id);
    expect(v2).toMatchObject({ sequence: 2, version: 2, state: "NEEDS_RESOLUTION" });
    const rows = await dbChain(h, w.org.id, m.companyId);
    expect(chainLabels(rows)).toEqual(["1.1:EXPORTED", "2.1:NEEDS_RESOLUTION", "2.2:NEEDS_RESOLUTION"]);
    texts.push(...chainTexts(rows));
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D02 (edit, V7): an edit of a follow-up that claims a call, a reply, an agreement, something said, several earlier messages, a relationship or that the message was read is 400 VALIDATION_FAILED with V7 on segments.0; nothing is saved", async () => {
    const m = await seedSentFirst(w);
    const { view: v } = await requestOf(w.researcher, m.msg.id);
    expect(v.state).toBe("DRAFT_READY");
    const base = segmentsOf(v);
    expect(base[0].text, "segment 0 of the mock's clean follow-up is the earlier-note question").toBe(EARLIER_NOTE);
    const printBefore = await worldPrint(h, w.org.id);
    const chainBefore = await dbChain(h, w.org.id, m.companyId);
    let refused = 0;
    for (const [group, text] of FALSE_FAMILIARITY) {
      const res = await editDraftRaw(w.reviewer, v.id, { subject: v.subject, segments: withSegment(base, 0, { type: "question", text, fact_ids: [] }) });
      answers.push(res.text);
      expect(res.status, `${group} "${text}": refused (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(400);
      expect(ApiError.parse(res.json).error.code, `${group}: VALIDATION_FAILED`).toBe("VALIDATION_FAILED");
      expectNoStore(res, group);
      const fields = fieldsOf(res);
      expect(fields["segments.0"], `${group}: V7 on the segment (fields ${JSON.stringify(fields).slice(0, 300)})`).toMatch(/^V7:/);
      expect(textLeaks(res.text, [text]), `${group}: the answer never repeats the refused text`).toEqual([]);
      refused += 1;
    }
    // the subject is checked too
    const subjectRes = await editDraftRaw(w.reviewer, v.id, { subject: "Following up on our call last week", segments: base });
    expect(subjectRes.status).toBe(400);
    expect(fieldsOf(subjectRes).subject, "V7 on the subject").toMatch(/^V7:/);
    refused += 1;
    // NOTHING saved: not a row, not a state, not a version
    expect(await dbChain(h, w.org.id, m.companyId), "the chain is exactly as it was").toEqual(chainBefore);
    const printAfter = await worldPrint(h, w.org.id);
    expect({ ...printAfter, audit: 0 }, "no draft row and no message changed").toEqual({ ...printBefore, audit: 0 });
    // (the whole audit count is not compared: the automatic persona scoring of the new follow-up writes its own rows at any moment; the rows of THIS draft are counted below)
    const invalid = (await h.auditEvents(w.org.id, "DRAFT_INVALID")).filter((r) => r.target_id === v.id);
    expect(invalid).toHaveLength(refused);
    for (const r of invalid) {
      expect(r.target_type).toBe("draft");
      expect(r.details, "source edit, sequence 2, rule V7").toMatchObject({ source: "edit", sequence: 2 });
      expect(rulesOf(r)).toContain("V7");
    }
    expect(textLeaks(invalid, FALSE_FAMILIARITY.map(([, t]) => t)), "no refused text in the audit rows").toEqual([]);
    expect((await getDraft(w.reviewer, v.id)).state, "the draft still waits").toBe("DRAFT_READY");
    texts.push(...FALSE_FAMILIARITY.map(([, t]) => t), ...chainTexts(chainBefore));
  }, T);

  it("CR015-D02 (edit, honest): honest wording about the ONE earlier message passes V7 (each edit is a new version); the same claim in an edit of a FIRST message is NOT refused by V7", async () => {
    const m = await seedSentFirst(w);
    let { view: current } = await requestOf(w.researcher, m.msg.id);
    const honest: DraftSegment[] = [
      { type: "question", text: "Did my earlier message reach the right person?", fact_ids: [] },
      { type: "sender_statement", text: "I have not heard back, which is fine.", fact_ids: [] },
      { type: "question", text: "Is this still on your radar?", fact_ids: [] },
      { type: "sender_statement", text: "I wrote to you last week about this.", fact_ids: [] },
      { type: "question", text: EARLIER_NOTE, fact_ids: [] },
    ];
    for (const [i, seg] of honest.entries()) {
      const next = await editDraft(w.reviewer, current.id, { subject: "A short follow-up to my earlier note", segments: withSegment(segmentsOf(current), 0, seg) });
      expect(next, `"${seg.text}" passes`).toMatchObject({ sequence: 2, version: current.version + 1, state: "DRAFT_READY" });
      expect(next.validation?.passed).toBe(true);
      expect(next.follow_up_to, "still a follow-up of the same message").toEqual(current.follow_up_to);
      expect(next.segments[0].text).toBe(seg.text);
      expect((await getDraft(w.reviewer, current.id)).state, `step ${i + 1}: the version it replaced`).toBe("EDITED");
      current = next;
    }
    const rows = await dbChain(h, w.org.id, m.companyId);
    expect(rows.filter((r) => r.sequence === 2).map((r) => r.version)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rows.filter((r) => r.sequence === 2).every((r) => r.parent_draft_id === m.draftId), "every version has the first message as parent").toBe(true);

    // V7 is for a follow-up only: the very claims it refuses are not refused in an edit of a FIRST message
    const first = await seedScenario(w, { name: "D02 First Message Ltd", keys: ["leeds", "careers"], draft: { state: "DRAFT_READY", requestedBy: w.researcher.user.id } });
    const claims: string[] = ["Is it still a good time after our call last week?", "Did my previous emails reach you?", "As we discussed, shall I send the details?"];
    let draftId = first.draftId!;
    let segments = first.segments!;
    for (const text of claims) {
      const edited = await editDraft(w.reviewer, draftId, { subject: first.subject!, segments: withSegment(segments, 2, { type: "question", text, fact_ids: [] }) });
      expect(edited, `a first message may say "${text}" as far as V7 goes`).toMatchObject({ state: "DRAFT_READY" });
      expect(edited.validation?.failures.map((f) => f.rule) ?? [], "no V7").not.toContain("V7");
      expect(edited.sequence ?? 1).toBe(1);
      draftId = edited.id;
      segments = segmentsOf(edited);
    }
    texts.push(...chainTexts(rows), ...claims);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D02 (facts): a follow-up uses only the facts the first message's snapshot holds: a finding added afterwards is never cited; an edit that cites it is refused (V1) and nothing is saved", async () => {
    const m = await seedSentFirst(w);
    const snapshot = Object.values(m.scenario.ids) as string[];
    expect(snapshot, "the first message cites two findings").toHaveLength(2);
    // NEW research after the first message: a verified finding the snapshot does not hold (and a second one, for a quote the writer might like)
    const fresh = await seedFinding(w, m.companyId, prdFacts().industry);
    const fresh2 = await seedFinding(w, m.companyId, prdFacts().registry);
    expect(snapshot).not.toContain(fresh);

    const { view: v } = await requestOf(w.researcher, m.msg.id);
    expect(v.state).toBe("DRAFT_READY");
    const cited = v.segments.flatMap((s) => s.fact_ids);
    expect(cited.length, "it leans on a fact").toBeGreaterThanOrEqual(1);
    for (const id of cited) expect(snapshot, "every cited fact is from the first message's snapshot").toContain(id);
    expect(cited).not.toContain(fresh);
    expect(cited).not.toContain(fresh2);
    const row = (await dbChain(h, w.org.id, m.companyId)).find((r) => r.sequence === 2)!;
    for (const e of row.evidence) expect(snapshot, "the stored evidence is a subset of the snapshot").toContain(e.fact_id);
    const requested = await auditOf("FOLLOWUP_DRAFT_REQUESTED", m.companyId);
    expect((requested[0].details as { facts: number }).facts, "the writer was given the two snapshot facts, not the four findings").toBe(2);

    // an edit that cites the new finding fails V1 and saves nothing
    const base = segmentsOf(v);
    const chainBefore = await dbChain(h, w.org.id, m.companyId);
    const citing: DraftSegment = { type: "statement", text: "You run a regional freight and warehousing business.", fact_ids: [fresh] };
    const res = await editDraftRaw(w.reviewer, v.id, { subject: v.subject, segments: withSegment(base, 1, citing) });
    answers.push(res.text);
    expect(res.status, `HTTP ${res.status}: ${res.text.slice(0, 300)}`).toBe(400);
    expect(ApiError.parse(res.json).error.code).toBe("VALIDATION_FAILED");
    expect(failuresOf(res).some((f) => f.rule === "V1" && f.segment === 1), `V1 on segments.1 (found ${JSON.stringify(failuresOf(res))})`).toBe(true);
    expect(await dbChain(h, w.org.id, m.companyId), "nothing was saved").toEqual(chainBefore);
    // Write again after the research changed: still the snapshot only
    const { view: again } = await requestOf(w.researcher, m.msg.id);
    expect(again).toMatchObject({ version: 2, state: "DRAFT_READY" });
    for (const id of again.segments.flatMap((s) => s.fact_ids)) expect(snapshot).toContain(id);
    texts.push(...chainTexts(await dbChain(h, w.org.id, m.companyId)), citing.text);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-D02 (audit): no message text, subject or quote is in any audit row of the organization; the draft audit rows of a follow-up carry sequence 2 and those of a first message do not", async () => {
    const audit = await allAuditRows(h, w.org.id);
    const drafts = await dbOrgDrafts(h, w.org.id);
    expect(textLeaks(audit, [...new Set([...texts, ...chainTexts(drafts), ...draftTexts("A short follow-up to my earlier note", [])])]), "no text in any audit row").toEqual([]);
    const followIds = new Set(drafts.filter((d) => d.sequence === 2).map((d) => d.id));
    const firstIds = new Set(drafts.filter((d) => d.sequence === 1).map((d) => d.id));
    const draftActions = ["DRAFT_VALID", "DRAFT_INVALID", "DRAFT_EDITED"];
    const ofFollowUps = audit.filter((r) => draftActions.includes(r.action) && r.target_id !== null && followIds.has(r.target_id));
    expect(ofFollowUps.length, "there are draft audit rows of follow-ups").toBeGreaterThan(0);
    for (const r of ofFollowUps) expect(r.details, `${r.action} of a follow-up`).toMatchObject({ sequence: 2 });
    for (const r of audit.filter((x) => draftActions.includes(x.action) && x.target_id !== null && firstIds.has(x.target_id))) {
      expect(r.details, `${r.action} of a first message`).not.toHaveProperty("sequence");
    }
    for (const r of audit.filter((x) => x.action === "FOLLOWUP_DRAFT_REQUESTED")) {
      for (const k of Object.keys(r.details as object)) expect(["company_id", "outreach_id", "parent_draft_id", "facts", "previous_version", "reader_feedback"], `key ${k}`).toContain(k);
    }
    for (const [i, text] of answers.entries()) for (const id of [w.admin, w.reviewer, w.researcher, w.both].map((c) => c.user.id)) expect(text, `answer ${i} carries a user id`).not.toContain(id);
  }, T);
});
