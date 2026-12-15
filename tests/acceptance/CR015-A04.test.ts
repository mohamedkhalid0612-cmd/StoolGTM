/**
 * CR015-A04: Outcomes and follow-up dates (CR-015 phase A; FR-OUT-1; kickoff decisions 5 and 7 (the date rules only); milestone-05b-outreach C15-A04).
 * An outcome is set, changed and cleared; every change is audited with the previous value. REPLIED, MEETING and BOUNCED clear the follow-up date; NO_REPLY keeps it.
 * Setting a follow-up date while such an outcome stands is 409 (clear the outcome first). The same outcome again changes nothing and writes no audit row. The dates are
 * checked by the server. The stored row (outcome, outcome_at, outcome_by) is checked in the database after every step.
 *
 * Live, route level (mock-AI production build, M5_READY=1, the CR-015 migrations applied).
 *
 * Test name -> requirement / test ID
 *   "CR015-A04 outcome: ..."    C15-A04   FR-OUT-1
 *   "CR015-A04 follow-up: ..."  C15-A04   decision 5, decision 7 (dates)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE, OUTREACH_FOLLOW_UP_DATE_MESSAGE, OUTREACH_OUTCOMES } from "../../lib/contracts/outreach";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError } from "../support/assertions";
import { createHarness, type Harness } from "../support/supabase";
import { draftTexts, expectPlainError, makeM5World, textLeaks, type M5World, type Scenario } from "../support/m5";
import {
  OUTREACH_AUDIT_KEYS, addDaysIso, cr015SkipReason, dbOutreachById, detailKeys, markSent, outreachAuditRows, seedExported, setFollowUp, setFollowUpRaw, setOutcome, setOutcomeRaw, utcToday,
} from "../support/cr015";

const skip = cr015SkipReason(true);
announceSkip("CR015-A04", skip);

describe.skipIf(!!skip)("CR015-A04: outcomes and follow-up dates", () => {
  let h: Harness;
  let w: M5World;
  const today = utcToday();

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "c15a04", { offer: false });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 180_000);

  /** A sent message (email) with an optional follow-up date. */
  const sentMessage = async (followUpInDays: number | null = null): Promise<{ id: string; s: Scenario }> => {
    const s = await seedExported(w);
    const m = await markSent(w.reviewer, s.draftId!, { channel: "email", ...(followUpInDays === null ? {} : { follow_up_on: addDaysIso(today, followUpInDays) }) });
    return { id: m.id, s };
  };
  const auditsOf = async (id: string, action: string) => (await outreachAuditRows(h, w.org.id)).filter((r) => r.action === action && r.target_id === id);

  it("CR015-A04 outcome: set, changed and cleared; the stored row follows each step; every change is audited with the previous value", async () => {
    const { id, s } = await sentMessage();
    const v1 = await setOutcome(w.reviewer, id, "REPLIED");
    expect(v1).toMatchObject({ outcome: "REPLIED", follow_up_due: false });
    expect(v1.outcome_at, "the time is set").not.toBeNull();
    expect(await dbOutreachById(h, w.org.id, id)).toMatchObject({ outcome: "REPLIED", outcome_by: w.reviewer.user.id });
    expect((await dbOutreachById(h, w.org.id, id)).outcome_at).not.toBeNull();
    expect((await setOutcome(w.admin, id, "NO_REPLY")).outcome).toBe("NO_REPLY");
    expect(await dbOutreachById(h, w.org.id, id)).toMatchObject({ outcome: "NO_REPLY", outcome_by: w.admin.user.id });
    const cleared = await setOutcome(w.reviewer, id, null);
    expect(cleared).toMatchObject({ outcome: null, outcome_at: null });
    expect(await dbOutreachById(h, w.org.id, id), "an outcome, its time and its person are cleared together").toMatchObject({ outcome: null, outcome_at: null, outcome_by: null });
    expect((await setOutcome(w.reviewer, id, "MEETING")).outcome).toBe("MEETING");
    const audit = await auditsOf(id, "OUTREACH_OUTCOME_SET");
    expect(audit.map((a) => [(a.details as Record<string, unknown>).previous_outcome, (a.details as Record<string, unknown>).outcome])).toEqual([[null, "REPLIED"], ["REPLIED", "NO_REPLY"], ["NO_REPLY", null], [null, "MEETING"]]);
    expect(audit.map((a) => a.actor)).toEqual([w.reviewer.user.id, w.admin.user.id, w.reviewer.user.id, w.reviewer.user.id]);
    for (const a of audit) {
      expect(a).toMatchObject({ action: "OUTREACH_OUTCOME_SET", target_type: "outreach_message", target_id: id });
      expect(a.details).toMatchObject({ draft_id: s.draftId, company_id: s.companyId });
      expect(detailKeys(a).filter((k) => !OUTREACH_AUDIT_KEYS.has(k)), "only the allowed keys").toEqual([]);
    }
    expect(textLeaks(JSON.stringify(audit), draftTexts(s.subject!, s.segments!)), "no message text in the audit rows").toEqual([]);
  }, 300_000);

  it("CR015-A04 outcome: every outcome of the list is accepted; anything else is a plain 400 and changes nothing", async () => {
    for (const o of OUTREACH_OUTCOMES) {
      const { id } = await sentMessage();
      expect((await setOutcome(w.reviewer, id, o)).outcome).toBe(o);
      expect((await dbOutreachById(h, w.org.id, id)).outcome).toBe(o);
    }
    const { id } = await sentMessage();
    const auditBefore = (await outreachAuditRows(h, w.org.id)).length;
    for (const bad of ["SENT", "replied", "", 7, ["REPLIED"]]) expectApiError(await setOutcomeRaw(w.reviewer, id, bad), 400, "VALIDATION_FAILED");
    const extra = await w.reviewer.app("PUT", `/api/outreach/${id}/outcome`, { outcome: "REPLIED", note: "x" });
    expectApiError(extra, 400, "VALIDATION_FAILED");
    expectApiError(await w.reviewer.app("PUT", `/api/outreach/${id}/outcome`, {}), 400, "VALIDATION_FAILED");
    expect((await dbOutreachById(h, w.org.id, id)).outcome).toBeNull();
    expect((await outreachAuditRows(h, w.org.id)).length).toBe(auditBefore);
  }, 400_000);

  it("CR015-A04 outcome: setting the outcome it already has changes nothing and writes no audit row", async () => {
    const { id } = await sentMessage();
    await setOutcome(w.reviewer, id, "NO_REPLY");
    const stored = await dbOutreachById(h, w.org.id, id);
    const audits = (await auditsOf(id, "OUTREACH_OUTCOME_SET")).length;
    expect((await setOutcome(w.reviewer, id, "NO_REPLY")).outcome).toBe("NO_REPLY");
    expect(await dbOutreachById(h, w.org.id, id), "the row is the same, including who and when").toEqual(stored);
    expect(await auditsOf(id, "OUTREACH_OUTCOME_SET")).toHaveLength(audits);
    await setOutcome(w.reviewer, id, null);
    const afterClear = (await auditsOf(id, "OUTREACH_OUTCOME_SET")).length;
    await setOutcome(w.reviewer, id, null);
    expect(await auditsOf(id, "OUTREACH_OUTCOME_SET")).toHaveLength(afterClear);
  }, 300_000);

  for (const outcome of ["REPLIED", "MEETING", "BOUNCED"] as const) {
    it(`CR015-A04 outcome: ${outcome} clears the follow-up date (view and row), and the audit row says so`, async () => {
      const { id, s } = await sentMessage(5);
      expect((await dbOutreachById(h, w.org.id, id)).follow_up_on).toBe(addDaysIso(today, 5));
      const v = await setOutcome(w.reviewer, id, outcome);
      expect(v).toMatchObject({ outcome, follow_up_on: null, follow_up_due: false });
      expect(await dbOutreachById(h, w.org.id, id)).toMatchObject({ outcome, follow_up_on: null });
      const [a] = await auditsOf(id, "OUTREACH_OUTCOME_SET");
      expect(a.details).toEqual({ draft_id: s.draftId, company_id: s.companyId, previous_outcome: null, outcome, follow_up_cleared: true });
    }, 300_000);
  }

  it("CR015-A04 outcome: NO_REPLY keeps the follow-up date; clearing a reply later does not bring a cleared date back", async () => {
    const { id } = await sentMessage(5);
    const v = await setOutcome(w.reviewer, id, "NO_REPLY");
    expect(v.follow_up_on).toBe(addDaysIso(today, 5));
    const [a] = await auditsOf(id, "OUTREACH_OUTCOME_SET");
    expect(a.details, "no date was cleared").not.toHaveProperty("follow_up_cleared");
    await setOutcome(w.reviewer, id, "REPLIED");
    expect((await dbOutreachById(h, w.org.id, id)).follow_up_on).toBeNull();
    expect((await setOutcome(w.reviewer, id, null)).follow_up_on, "the cleared date does not come back").toBeNull();
    expect((await dbOutreachById(h, w.org.id, id)).follow_up_on).toBeNull();
  }, 300_000);

  it("CR015-A04 follow-up: set, changed and cleared; each change is audited with the previous date", async () => {
    const { id, s } = await sentMessage();
    expect((await setFollowUp(w.reviewer, id, addDaysIso(today, 3))).follow_up_on).toBe(addDaysIso(today, 3));
    expect((await dbOutreachById(h, w.org.id, id)).follow_up_on).toBe(addDaysIso(today, 3));
    expect((await setFollowUp(w.admin, id, addDaysIso(today, 7))).follow_up_on).toBe(addDaysIso(today, 7));
    expect((await setFollowUp(w.reviewer, id, null)).follow_up_on).toBeNull();
    expect((await dbOutreachById(h, w.org.id, id)).follow_up_on).toBeNull();
    const audit = await auditsOf(id, "OUTREACH_FOLLOW_UP_SET");
    expect(audit.map((a) => [(a.details as Record<string, unknown>).previous_follow_up_on, (a.details as Record<string, unknown>).follow_up_on])).toEqual([
      [null, addDaysIso(today, 3)],
      [addDaysIso(today, 3), addDaysIso(today, 7)],
      [addDaysIso(today, 7), null],
    ]);
    expect(audit[0]).toMatchObject({ actor: w.reviewer.user.id, target_type: "outreach_message", target_id: id, details: { draft_id: s.draftId, company_id: s.companyId } });
    const again = (await auditsOf(id, "OUTREACH_FOLLOW_UP_SET")).length;
    await setFollowUp(w.reviewer, id, null);
    expect(await auditsOf(id, "OUTREACH_FOLLOW_UP_SET"), "the same value again writes nothing").toHaveLength(again);
  }, 300_000);

  it("CR015-A04 follow-up: setting a date while the outcome is REPLIED, MEETING or BOUNCED is 409 with the reason; nothing changes; it works again once the outcome is cleared; NO_REPLY allows it", async () => {
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED"] as const) {
      const { id } = await sentMessage();
      await setOutcome(w.reviewer, id, outcome);
      const before = await dbOutreachById(h, w.org.id, id);
      const audits = (await auditsOf(id, "OUTREACH_FOLLOW_UP_SET")).length;
      const res = await setFollowUpRaw(w.reviewer, id, addDaysIso(today, 3));
      expectPlainError(res, 409, "CONFLICT");
      expect((res.json as { error: { message: string } }).error.message, outcome).toBe(OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE);
      expect(await dbOutreachById(h, w.org.id, id), `${outcome}: the row is unchanged`).toEqual(before);
      expect(await auditsOf(id, "OUTREACH_FOLLOW_UP_SET"), `${outcome}: nothing audited`).toHaveLength(audits);
      await setOutcome(w.reviewer, id, null);
      expect((await setFollowUp(w.reviewer, id, addDaysIso(today, 3))).follow_up_on, `${outcome}: after the outcome is cleared`).toBe(addDaysIso(today, 3));
    }
    const { id } = await sentMessage();
    await setOutcome(w.reviewer, id, "NO_REPLY");
    expect((await setFollowUp(w.reviewer, id, addDaysIso(today, 4))).follow_up_on, "NO_REPLY allows a follow-up").toBe(addDaysIso(today, 4));
  }, 400_000);

  it("CR015-A04 follow-up: a date must be from today to 365 days ahead; anything else is a plain 400 and changes nothing; the edge dates are accepted", async () => {
    const { id } = await sentMessage(3);
    for (const d of [addDaysIso(today, -1), addDaysIso(today, 366)]) {
      const res = await setFollowUpRaw(w.reviewer, id, d);
      expectApiError(res, 400, "VALIDATION_FAILED");
      expect((res.json as { error: { fields?: Record<string, string> } }).error.fields?.follow_up_on, d).toBe(OUTREACH_FOLLOW_UP_DATE_MESSAGE);
    }
    expectApiError(await setFollowUpRaw(w.reviewer, id, "soon"), 400, "VALIDATION_FAILED");
    expectApiError(await w.reviewer.app("PUT", `/api/outreach/${id}/follow-up`, {}), 400, "VALIDATION_FAILED");
    expect((await dbOutreachById(h, w.org.id, id)).follow_up_on, "nothing changed").toBe(addDaysIso(today, 3));
    expect((await setFollowUp(w.reviewer, id, utcToday())).follow_up_on, "today is allowed").toBe(utcToday());
    expect((await setFollowUp(w.reviewer, id, addDaysIso(utcToday(), 365))).follow_up_on, "365 days ahead is allowed").toBe(addDaysIso(utcToday(), 365));
  }, 300_000);

  it("CR015-A04 outcome: a message that does not exist, and a malformed id, are 404", async () => {
    expectApiError(await setOutcomeRaw(w.reviewer, "00000000-0000-4000-8000-000000000000", "REPLIED"), 404, "NOT_FOUND");
    expectApiError(await setOutcomeRaw(w.reviewer, "not-an-id", "REPLIED"), 404, "NOT_FOUND");
    expectApiError(await setFollowUpRaw(w.reviewer, "00000000-0000-4000-8000-000000000000", null), 404, "NOT_FOUND");
  }, 120_000);
});
