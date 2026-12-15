/**
 * CR015-A01: A Reviewer marks an EXPORTED draft as sent (CR-015 phase A; FR-OUT-3; kickoff decisions 1, 2, 4 and 16; milestone-05b-outreach C15-A01).
 * Live, route level, against the development database. Only an EXPORTED draft (one a person copied or exported) can be marked; a DRAFT_READY, APPROVED or
 * REJECTED draft is 409; marking twice is 409 and leaves one row; two clicks at the same moment give exactly one 201; the dates are checked by the server; the audit
 * row OUTREACH_MARKED_SENT holds ids, the channel and dates only (never a subject, a sentence, a quote or a name). Nothing is sent by the product.
 *
 * Needs the app as a MOCK-AI production build (AI_PROVIDER=mock STOOL_ALLOW_DEV_PROVIDERS=1 RUN_DISPATCHER=inprocess) and the migrations
 * 20261215010000 and 20261215030000 applied. Skipped (never passed) until APP_BASE_URL and M5_READY=1 are set.
 *
 * Test name -> requirement / test ID
 *   "CR015-A01: ..."   C15-A01   FR-OUT-3
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OUTREACH_ALREADY_SENT_MESSAGE, OUTREACH_FOLLOW_UP_DATE_MESSAGE, OUTREACH_NOT_EXPORTED_MESSAGE, OUTREACH_SENT_DATE_MESSAGE } from "../../lib/contracts/outreach";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import {
  approve, copyDraft, dbDraftById, draftTexts, evidenceOf, expectPlainError, getDraft, makeM5World, textLeaks, type M5World,
} from "../support/m5";
import {
  OUTREACH_AUDIT_KEYS, addDaysIso, cr015SkipReason, dbOutreach, dbOutreachByDraft, detailKeys, getDraftView, markSent, markSentRaw, outreachAuditRows, seedExported, seedInState, utcToday,
} from "../support/cr015";
import { expectApiError } from "../support/assertions";

const skip = cr015SkipReason(true);
announceSkip("CR015-A01", skip);

const body = (res: { json: unknown }) => res.json as { error?: { code?: string; message?: string; fields?: Record<string, string> } };

describe.skipIf(!!skip)("CR015-A01: a Reviewer marks an EXPORTED draft as sent", () => {
  let h: Harness;
  let w: M5World;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "c15a01", { offer: false });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 180_000);

  const rows = () => dbOutreach(h, w.org.id);
  const marks = async () => (await outreachAuditRows(h, w.org.id)).filter((r) => r.action === "OUTREACH_MARKED_SENT");

  it("CR015-A01: setup control: the seeded draft is EXPORTED and there is no sent message yet", async () => {
    const s = await seedExported(w);
    expect((await dbDraftById(h, w.org.id, s.draftId!)).state).toBe("EXPORTED");
    expect(await dbOutreachByDraft(h, w.org.id, s.draftId!)).toEqual([]);
    const view = await getDraftView(w.reviewer, s.draftId!);
    expect(view.outreach, "a Reviewer may mark this draft now").toEqual({ can_mark_sent: true, blocked_reason: null, sent: null });
  }, 120_000);

  it("CR015-A01: the whole path through the real routes: DRAFT_READY and APPROVED are 409, the copy exports the draft, then it is marked as sent (201) and one row exists", async () => {
    const s = await seedInState(w, "DRAFT_READY");
    // waiting for a decision
    const early = await markSentRaw(w.reviewer, s.draftId!, { channel: "email" });
    expectPlainError(early, 409, "CONFLICT");
    expect(body(early).error?.message).toBe(OUTREACH_NOT_EXPORTED_MESSAGE);
    expect(await dbOutreachByDraft(h, w.org.id, s.draftId!)).toEqual([]);
    expect((await getDraftView(w.reviewer, s.draftId!)).outreach).toEqual({ can_mark_sent: false, blocked_reason: null, sent: null });
    // approved, not copied or exported yet
    expect((await approve(w.reviewer, s.draftId!)).state).toBe("APPROVED");
    const approved = await markSentRaw(w.reviewer, s.draftId!, { channel: "email" });
    expectPlainError(approved, 409, "CONFLICT");
    expect(body(approved).error?.message).toBe(OUTREACH_NOT_EXPORTED_MESSAGE);
    expect(await dbOutreachByDraft(h, w.org.id, s.draftId!)).toEqual([]);
    // the copy that exports the draft already shows the button
    const copied = await copyDraft(w.reviewer, s.draftId!, "email");
    expect(copied.draft.state).toBe("EXPORTED");
    expect(copied.draft.outreach).toEqual({ can_mark_sent: true, blocked_reason: null, sent: null });
    const before = utcToday();
    const res = await markSentRaw(w.reviewer, s.draftId!, { channel: "email" });
    const after = utcToday();
    expect(res.status, `201 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(201);
    expect(res.headers.get("cache-control") ?? "", "the answer is never cached").toMatch(/no-store/);
    const stored = await dbOutreachByDraft(h, w.org.id, s.draftId!);
    expect(stored, "exactly one row for the draft").toHaveLength(1);
    expect(stored[0]).toMatchObject({ org_id: w.org.id, company_id: s.companyId, draft_id: s.draftId, channel: "email", sent_by: w.reviewer.user.id, outcome: null, outcome_at: null, outcome_by: null, follow_up_on: null, campaign_id: null });
    expect([before, after], "sent_on defaults to the server's day").toContain(stored[0].sent_on);
    // the answer: the view of the contract; no user id, no text
    const view = JSON.parse(res.text) as Record<string, unknown>;
    expect(view).toMatchObject({ id: stored[0].id, draft_id: s.draftId, company_id: s.companyId, company_name: s.name, domain: s.domain, country: "GB", channel: "email", sent_by_you: true, outcome: null, outcome_at: null, follow_up_on: null, follow_up_due: false, company_note: null, can_update: true });
    expect(res.text, "the user id never leaves the server").not.toContain(w.reviewer.user.id);
    expect(textLeaks(res.text, draftTexts(s.subject!, s.segments!)), "no message text in the answer").toEqual([]);
    // the approval view follows
    const open = (await getDraftView(w.reviewer, s.draftId!)).outreach;
    expect(open).toMatchObject({ can_mark_sent: false, blocked_reason: null });
    expect(open?.sent?.id).toBe(stored[0].id);
    // the draft itself never changes (it is not SENT: the product sends nothing)
    expect((await getDraft(w.reviewer, s.draftId!)).state).toBe("EXPORTED");
    expect((await dbDraftById(h, w.org.id, s.draftId!)).state).toBe("EXPORTED");
  }, 300_000);

  it("CR015-A01: an Admin counts as a Reviewer, and a person who is a Researcher and a Reviewer may mark too", async () => {
    const a = await seedExported(w);
    const viaAdmin = await markSent(w.admin, a.draftId!, { channel: "linkedin" });
    expect(viaAdmin).toMatchObject({ channel: "linkedin", sent_by_you: true, can_update: true });
    expect((await dbOutreachByDraft(h, w.org.id, a.draftId!))[0]).toMatchObject({ sent_by: w.admin.user.id });
    const b = await seedExported(w);
    expect(await markSent(w.both, b.draftId!, { channel: "email" })).toMatchObject({ sent_by_you: true });
  }, 300_000);

  it("CR015-A01: a DRAFT_READY, APPROVED or REJECTED draft is refused with 409 and a plain reason; nothing is stored and nothing is audited", async () => {
    const marksBefore = (await marks()).length;
    const rowsBefore = (await rows()).length;
    for (const state of ["DRAFT_READY", "APPROVED", "REJECTED"] as const) {
      const s = await seedInState(w, state);
      for (const c of [w.reviewer, w.admin]) {
        const res = await markSentRaw(c, s.draftId!, { channel: "linkedin" });
        expectPlainError(res, 409, "CONFLICT");
        expect(body(res).error?.message, state).toBe(OUTREACH_NOT_EXPORTED_MESSAGE);
      }
      expect((await dbDraftById(h, w.org.id, s.draftId!)).state, `${state} is unchanged`).toBe(state);
    }
    expect((await rows()).length).toBe(rowsBefore);
    expect((await marks()).length).toBe(marksBefore);
  }, 300_000);

  it("CR015-A01: marking twice is refused with 409 (whoever tries) and the first message stays the only row", async () => {
    const s = await seedExported(w);
    const first = await markSent(w.reviewer, s.draftId!, { channel: "email" });
    const marksBefore = (await marks()).length;
    for (const c of [w.reviewer, w.admin, w.both]) {
      const res = await markSentRaw(c, s.draftId!, { channel: "linkedin" });
      expectPlainError(res, 409, "CONFLICT");
      expect(body(res).error?.message).toBe(OUTREACH_ALREADY_SENT_MESSAGE);
    }
    const stored = await dbOutreachByDraft(h, w.org.id, s.draftId!);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id: first.id, channel: "email", sent_by: w.reviewer.user.id });
    expect((await marks()).length, "a refused second mark writes no audit row").toBe(marksBefore);
  }, 300_000);

  it("CR015-A01: two clicks at the same moment give exactly one 201, the other is a plain 409, and one row exists (the database keeps one message per draft)", async () => {
    for (let round = 0; round < 3; round++) {
      const s = await seedExported(w);
      const marksBefore = (await marks()).length;
      // round 0: the same person twice; round 1: two Reviewers; round 2: a Reviewer and an Admin
      const [a, b] = round === 0 ? [w.reviewer, w.reviewer] : round === 1 ? [w.reviewer, w.both] : [w.reviewer, w.admin];
      const results = await Promise.all([markSentRaw(a, s.draftId!, { channel: "email" }), markSentRaw(b, s.draftId!, { channel: "email" })]);
      expect(results.map((r) => r.status).sort(), `round ${round}: ${results.map((r) => `${r.status} ${r.text.slice(0, 120)}`).join(" | ")}`).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      expectPlainError(loser, 409, "CONFLICT");
      expect(body(loser).error?.message).toBe(OUTREACH_ALREADY_SENT_MESSAGE);
      expect(await dbOutreachByDraft(h, w.org.id, s.draftId!), `round ${round}: one row`).toHaveLength(1);
      expect((await marks()).length - marksBefore, `round ${round}: one audit row`).toBe(1);
    }
  }, 300_000);

  it("CR015-A01: the audit row OUTREACH_MARKED_SENT holds ids, the channel and dates only: no subject, no sentence, no quote, no company name", async () => {
    const s = await seedExported(w, { name: "Quillon Ferris Freight Ltd" });
    const sentOn = addDaysIso(utcToday(), -2);
    const followUp = addDaysIso(utcToday(), 5);
    const msg = await markSent(w.reviewer, s.draftId!, { channel: "linkedin", sent_on: sentOn, follow_up_on: followUp });
    const rowsOfDraft = (await marks()).filter((r) => r.target_id === msg.id);
    expect(rowsOfDraft, "one audit row for this message").toHaveLength(1);
    const a = rowsOfDraft[0];
    expect(a).toMatchObject({ actor: w.reviewer.user.id, action: "OUTREACH_MARKED_SENT", target_type: "outreach_message", target_id: msg.id });
    expect(a.details).toEqual({ draft_id: s.draftId, company_id: s.companyId, channel: "linkedin", sent_on: sentOn, follow_up_on: followUp });
    expect(detailKeys(a).filter((k) => !OUTREACH_AUDIT_KEYS.has(k)), "only the allowed keys").toEqual([]);
    // every outreach audit row of the organization, against every text of the draft and its quotes
    const texts = [...draftTexts(s.subject!, s.segments!, [evidenceOf(s.ids.leeds!, s.facts.leeds), evidenceOf(s.ids.careers!, s.facts.careers)]), s.name, s.domain];
    const dump = JSON.stringify(await outreachAuditRows(h, w.org.id));
    expect(textLeaks(dump, texts), "no message, subject, quote or name in the audit rows").toEqual([]);
    expect(dump).not.toMatch(/Leeds|warehouse|careers page|Quillon/i);
  }, 300_000);

  it("CR015-A01: the dates are checked by the server: a future or a more than 365 days old sent date and a follow-up in the past or over 365 days ahead are 400; nothing is stored", async () => {
    const s = await seedExported(w);
    const today = utcToday();
    const marksBefore = (await marks()).length;
    const refused = async (b: unknown, field: string, message: string) => {
      const res = await markSentRaw(w.reviewer, s.draftId!, b);
      expectApiError(res, 400, "VALIDATION_FAILED");
      expect(body(res).error?.fields?.[field], JSON.stringify(b)).toBe(message);
    };
    await refused({ channel: "email", sent_on: addDaysIso(today, 2) }, "sent_on", OUTREACH_SENT_DATE_MESSAGE);
    await refused({ channel: "email", sent_on: addDaysIso(today, -367) }, "sent_on", OUTREACH_SENT_DATE_MESSAGE);
    await refused({ channel: "email", follow_up_on: addDaysIso(today, -2) }, "follow_up_on", OUTREACH_FOLLOW_UP_DATE_MESSAGE);
    await refused({ channel: "email", follow_up_on: addDaysIso(today, 367) }, "follow_up_on", OUTREACH_FOLLOW_UP_DATE_MESSAGE);
    for (const bad of [{}, { channel: "sms" }, { channel: "email", sent_on: "15 Dec" }, { channel: "email", follow_up_on: "next week" }, { channel: "email", contact_name: "Jane Doe" }, { channel: "email", sent_by: w.admin.user.id }]) {
      expectApiError(await markSentRaw(w.reviewer, s.draftId!, bad), 400, "VALIDATION_FAILED");
    }
    expect(await dbOutreachByDraft(h, w.org.id, s.draftId!), "nothing stored by a refused request").toEqual([]);
    expect((await marks()).length).toBe(marksBefore);
    // the same draft, now with the edge dates that are allowed: yesterday, and a follow-up a week ahead
    const ok = await markSent(w.reviewer, s.draftId!, { channel: "email", sent_on: addDaysIso(today, -1), follow_up_on: addDaysIso(today, 7) });
    expect(ok).toMatchObject({ sent_on: addDaysIso(today, -1), follow_up_on: addDaysIso(today, 7), follow_up_due: false });
  }, 300_000);

  it("CR015-A01: a draft of another organization and an id that does not exist are both 404 (the isolation cases are in rls-cr015)", async () => {
    const res = await markSentRaw(w.reviewer, "00000000-0000-4000-8000-000000000000", { channel: "email" });
    expectApiError(res, 404, "NOT_FOUND");
    expectApiError(await markSentRaw(w.reviewer, "not-an-id", { channel: "email" }), 404, "NOT_FOUND");
  }, 120_000);
});
