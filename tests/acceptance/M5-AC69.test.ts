/**
 * M5-AC69: Germany needs a ticked consent confirmation before approval, in the API too (m5-kickoff.md decision 11; F5, R13; AC28 API half). Plan: T-M5-A69.
 * `consent_required` is true when the company's country is DE. Approve without `consent_confirmed: true` is 409 CONFLICT with the plain message, a
 * CONSENT_MISSING audit row and an unchanged state. With it, the draft is APPROVED and the draft row stores who confirmed and when. A company that
 * is not in Germany never needs it. Opening a German draft writes CONSENT_GATE_SHOWN.
 *
 * Live, route level. Skipped until M5_READY=1. The screen half (the box, the disabled button) is AC28's and WS-FE's.
 *
 * Test name -> requirement / test ID
 *   "M5-AC69: a German draft ..."            AC69  F5  (view)
 *   "M5-AC69: approving without ..."         AC69  F5, R13  T-M5-A69
 *   "M5-AC69: approving with consent ..."    AC69  F5
 *   "M5-AC69: a non-German company ..."      AC69
 *   "M5-AC69: consent_confirmed ..."         AC69  (input checks)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_CONSENT_TEXT } from "../../lib/contracts/draft";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError } from "../support/assertions";
import { createHarness, type Harness } from "../support/supabase";
import {
  M5, approveRaw, countAction, dbDraftById, expectPlainError, getDraft, getQueue, m5AuditRows, m5SkipReason, makeM5World, rowsFor, seedScenario, type M5World, type Scenario,
} from "../support/m5";

const skip = m5SkipReason(true);
announceSkip("M5-AC69", skip);

describe.skipIf(!!skip)("M5-AC69: the consent gate for Germany", () => {
  let h: Harness;
  let w: M5World;
  let de1: Scenario; // refused, then approved with consent
  let de2: Scenario; // refused with consent_confirmed: false
  let de3: Scenario; // approved by an admin with consent
  let gb: Scenario;
  let fr: Scenario;
  const row = (id: string) => dbDraftById(h, w.org.id, id);

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac69");
    de1 = await seedScenario(w, { country: "DE", draft: {} });
    de2 = await seedScenario(w, { country: "DE", draft: {} });
    de3 = await seedScenario(w, { country: "DE", draft: {} });
    gb = await seedScenario(w, { country: "GB", draft: {} });
    fr = await seedScenario(w, { country: "FR", draft: {} });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC69: a German draft says consent is required and not given, with the warning; a British one does not", async () => {
    const view = await getDraft(w.reviewer, de1.draftId!);
    expect(view.country).toBe("DE");
    expect(view.consent_required).toBe(true);
    expect(view.consent_confirmed).toBe(false);
    expect(view.warnings).toContain("DE_CONSENT_REQUIRED");
    const gbView = await getDraft(w.reviewer, gb.draftId!);
    expect(gbView.consent_required).toBe(false);
    expect(gbView.warnings).not.toContain("DE_CONSENT_REQUIRED");
    expect(DRAFT_CONSENT_TEXT.length, "the text the screen shows beside the box exists").toBeGreaterThan(20);
  });

  it("M5-AC69: opening a German draft writes CONSENT_GATE_SHOWN; opening a British one does not", async () => {
    await getDraft(w.reviewer, de1.draftId!);
    const audit = await m5AuditRows(h, w.org.id);
    expect(rowsFor(audit, "CONSENT_GATE_SHOWN", de1.draftId!).length).toBeGreaterThanOrEqual(1);
    expect(rowsFor(audit, "CONSENT_GATE_SHOWN", gb.draftId!)).toEqual([]);
  });

  it("M5-AC69: the queue flags the German draft (DE_CONSENT) and counts it", async () => {
    const q = await getQueue(w.reviewer);
    expect(q.items.find((i) => i.id === de1.draftId)?.flags).toContain("DE_CONSENT");
    expect(q.items.find((i) => i.id === gb.draftId)?.flags ?? []).not.toContain("DE_CONSENT");
    expect(q.counts.de).toBeGreaterThanOrEqual(3);
  });

  it("M5-AC69: approving without consent_confirmed is 409 with the plain message; CONSENT_MISSING is audited and nothing changes", async () => {
    const before = countAction(await m5AuditRows(h, w.org.id), "CONSENT_MISSING");
    const res = await approveRaw(w.reviewer, de1.draftId!, {});
    expectPlainError(res, 409, "CONFLICT");
    expect((JSON.parse(res.text) as { error: { message: string } }).error.message).toBe(M5.consentMessage);
    const d = await row(de1.draftId!);
    expect(d.state).toBe("DRAFT_READY");
    expect(d.approved_at ?? null).toBeNull();
    expect(d.consent_confirmed_by ?? null).toBeNull();
    const audit = await m5AuditRows(h, w.org.id);
    expect(countAction(audit, "CONSENT_MISSING") - before).toBe(1);
    expect(rowsFor(audit, "DRAFT_APPROVED", de1.draftId!), "no approval row for a refused approval").toEqual([]);
  });

  it("M5-AC69: consent_confirmed: false is refused the same way (409), as is a body with no flag at all", async () => {
    expectPlainError(await approveRaw(w.reviewer, de2.draftId!, { consent_confirmed: false }), 409, "CONFLICT");
    expectPlainError(await approveRaw(w.admin, de2.draftId!), 409, "CONFLICT");
    expect((await row(de2.draftId!)).state).toBe("DRAFT_READY");
  });

  it("M5-AC69: consent_confirmed that is not a boolean is 400, not a quiet yes", async () => {
    for (const bad of ["true", "yes", 1, null, [true]]) {
      expectApiError(await approveRaw(w.reviewer, de2.draftId!, { consent_confirmed: bad }), 400, "VALIDATION_FAILED");
    }
    expect((await row(de2.draftId!)).state).toBe("DRAFT_READY");
  });

  it("M5-AC69: approving with consent_confirmed: true approves and stores who confirmed and when", async () => {
    const t0 = Date.now() - 5_000;
    const res = await approveRaw(w.reviewer, de1.draftId!, { consent_confirmed: true });
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    const d = await row(de1.draftId!);
    expect(d.state).toBe("APPROVED");
    expect(d.consent_confirmed_by, "the reviewer who ticked the box").toBe(w.reviewer.user.id);
    expect(d.consent_confirmed_at, "the time").toBeTruthy();
    expect(new Date(d.consent_confirmed_at!).getTime()).toBeGreaterThan(t0);
    const view = await getDraft(w.reviewer, de1.draftId!);
    expect(view.consent_confirmed).toBe(true);
    expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED", de1.draftId!).length).toBe(1);
  });

  it("M5-AC69: an admin can confirm and approve too; a researcher with consent_confirmed: true is still 403", async () => {
    expectApiError(await approveRaw(w.researcher, de3.draftId!, { consent_confirmed: true }), 403, "FORBIDDEN");
    expect((await row(de3.draftId!)).state).toBe("DRAFT_READY");
    expect((await row(de3.draftId!)).consent_confirmed_by ?? null, "a denied call confirms nothing").toBeNull();
    const res = await approveRaw(w.admin, de3.draftId!, { consent_confirmed: true });
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    expect((await row(de3.draftId!)).consent_confirmed_by).toBe(w.admin.user.id);
  });

  it("M5-AC69: a company outside Germany never needs it: approved with no flag, with no CONSENT_MISSING row", async () => {
    const before = countAction(await m5AuditRows(h, w.org.id), "CONSENT_MISSING");
    for (const s of [gb, fr]) {
      const res = await approveRaw(w.reviewer, s.draftId!, {});
      expect(res.status, res.text.slice(0, 200)).toBe(200);
      expect((await row(s.draftId!)).state).toBe("APPROVED");
    }
    expect(countAction(await m5AuditRows(h, w.org.id), "CONSENT_MISSING")).toBe(before);
  });
});
