/**
 * M5-AC25: S17, a hypothesis stated as a fact (US12). PRD v2.2 §13.10.   Plan: T-M5-A03.   Requirements: FR-DRF-3, FR-DRF-4, rule V4.
 * Given the S17 company (mock fixture vantage.example) whose mock draft states an AI_HYPOTHESIS as a fact ("You are struggling with delivery times during expansion."):
 * the validator fails the draft (V4), the draft is written again ONCE, fails again, and ends NEEDS_RESOLUTION. It is never shown as ready, never in
 * the approval queue, cannot be approved, and there are exactly two DRAFT_INVALID rows (and no DRAFT_VALID).   Log: DRAFT_INVALID x2.
 *
 * Live, route level, mock draft AI. Skipped until M5_READY=1.
 * Mock (confirmed by WS-AI, lib/ai/draft-mock.ts): the S17 domain (M5.hypothesis) gets the same bad draft on BOTH attempts, built on the hard-coded
 * hypothesis "May be struggling with delivery times during expansion", which the mock never sees in the input. So the company is seeded with exactly
 * that AI_HYPOTHESIS (S17_HYPOTHESIS): rule V4 finds the overlap in the validator's own comparison of the draft with the company's findings.
 * ASSUMPTION (listed in the README): the refused draft is ONE row (the second attempt replaces the first), so the check is "the newest row is
 * NEEDS_RESOLUTION and none is ready", not an exact row count.
 *
 * Test name -> requirement / test ID
 *   "M5-AC25: the draft ends NEEDS_RESOLUTION ..."   AC25  FR-DRF-4
 *   "M5-AC25: two DRAFT_INVALID ..."                 AC25  (log)
 *   "M5-AC25: a draft that needs resolution ..."     AC25  (never ready, not in the queue, no action)
 *   "M5-AC25: the plain reason ..."                  AC25  FR-DRF-3 (V4 named, no draft text)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import {
  M5, approveRaw, copyRaw, countAction, dbDraftsOf, exportRaw, expectPlainError, generateDraft, getCompanyDrafts, getDraft, getQueue, m5AuditRows, m5SkipReason, makeM5World, rejectRaw,
  revokeRaw, rowsFor, seedScenario, textLeaks, DEFAULT_KEYS, type M5World, type Scenario,
} from "../support/m5";
import { S17_HYPOTHESIS, prdFacts } from "../fixtures/drafts";
import type { DraftView } from "../../lib/contracts/draft";

const skip = m5SkipReason(true);
announceSkip("M5-AC25", skip);

describe.skipIf(!!skip)("M5-AC25: S17 fails the validator twice and ends NEEDS_RESOLUTION", () => {
  let h: Harness;
  let w: M5World;
  let s: Scenario;
  let view: DraftView;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac25");
    s = await seedScenario(w, {
      domain: M5.hypothesis, name: "Vantage Freight Ltd", keys: [...DEFAULT_KEYS, "hypothesis"],
      override: { hypothesis: { ...prdFacts().hypothesis, claim: S17_HYPOTHESIS } },
    });
    view = await generateDraft(w.researcher, s.companyId);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC25: the draft ends NEEDS_RESOLUTION, never DRAFT_READY, and says the draft did not pass", async () => {
    expect(view.state).toBe("NEEDS_RESOLUTION");
    expect(view.validation?.passed).toBe(false);
    const rows = await dbDraftsOf(h, w.org.id, s.companyId);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => r.state !== "DRAFT_READY" && r.state !== "APPROVED" && r.state !== "EXPORTED"), "no row is ever ready").toBe(true);
    expect(rows[rows.length - 1].state, "the newest row").toBe("NEEDS_RESOLUTION");
  });

  it("M5-AC25: exactly two DRAFT_INVALID rows (the first try and the one regeneration), a DRAFT_REQUESTED row, and no DRAFT_VALID", async () => {
    const audit = await m5AuditRows(h, w.org.id);
    expect(countAction(audit, "DRAFT_INVALID")).toBe(2);
    expect(countAction(audit, "DRAFT_VALID")).toBe(0);
    expect(countAction(audit, "DRAFT_REQUESTED")).toBe(1);
  });

  it("M5-AC25: the plain reason names rule V4 for a segment, in plain words and without the draft text", async () => {
    const v = await getDraft(w.reviewer, view.id);
    const failures = v.validation?.failures ?? [];
    expect(failures.some((f) => f.rule === "V4"), "the failed rule is V4 (a guess stated as a fact)").toBe(true);
    for (const f of failures) {
      expect(f.message.length).toBeGreaterThan(10);
      expect(f.segment === null || f.segment >= 0).toBe(true);
    }
    const texts = [v.subject, ...v.segments.map((x) => x.text)];
    for (const f of failures) expect(textLeaks(f.message, texts), "the reason does not quote the draft").toEqual([]);
    const audit = (await m5AuditRows(h, w.org.id)).filter((r) => r.action === "DRAFT_INVALID");
    for (const r of audit) expect(textLeaks(JSON.stringify(r), texts), "the audit row holds no draft text").toEqual([]);
  });

  it("M5-AC25: a draft that needs resolution is not in the approval queue and cannot be acted on", async () => {
    expect((await getQueue(w.reviewer)).items.map((i) => i.id)).not.toContain(view.id);
    const v = await getDraft(w.reviewer, view.id);
    expect(Object.values(v.can).some(Boolean), "nothing can be done to it").toBe(false);
    expectPlainError(await approveRaw(w.reviewer, view.id), 409, "CONFLICT");
    expectPlainError(await rejectRaw(w.reviewer, view.id), 409, "CONFLICT");
    expectPlainError(await revokeRaw(w.reviewer, view.id), 409, "CONFLICT");
    expectPlainError(await copyRaw(w.reviewer, view.id, "email"), 409, "CONFLICT");
    expectPlainError(await exportRaw(w.reviewer, [view.id]), 409, "CONFLICT");
    expect(countAction(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED")).toBe(0);
  });

  it("M5-AC25: the company page lists it with the state NEEDS_RESOLUTION", async () => {
    const list = await getCompanyDrafts(w.reviewer, s.companyId);
    expect(list.drafts[0].state).toBe("NEEDS_RESOLUTION");
    expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_INVALID").length).toBe(2);
  });
});
