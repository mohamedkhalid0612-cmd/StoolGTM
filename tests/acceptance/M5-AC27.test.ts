/**
 * M5-AC27: A Researcher without the Reviewer role cannot approve (US12). PRD v2.2 §13.10.   Plan: T-M5-A27.   Requirements: FR-APR-2, FR-ORG-2.
 * The Reviewer-only half of AC27 (the M1 half, admin-only org settings, is AC27.test.ts). Given a Researcher who calls the approve API directly: 403
 * FORBIDDEN, the state is unchanged, ROLE_DENIED is audited with the actor and no approval row exists. A Reviewer, an Admin and a person who is both
 * Researcher and Reviewer may approve.   Log: ROLE_DENIED.
 *
 * Live, route level. Skipped until M5_READY=1. The six-action matrix (reject, revoke, edit, copy, export) and the cross-organization cases are in
 * M5-AC68.test.ts; the AC27.test.ts case gated on APPROVE_PATH now runs against a seeded draft (see that file).
 *
 * Test name -> requirement / test ID
 *   "M5-AC27: a researcher ..."            AC27  FR-APR-2
 *   "M5-AC27: ROLE_DENIED ..."             AC27  FR-LOG-1
 *   "M5-AC27: a reviewer, an admin ..."    AC27  FR-APR-2  (controls)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError } from "../support/assertions";
import { createHarness, type Harness } from "../support/supabase";
import { approveRaw, countAction, dbDraftById, getDraft, m5AuditRows, m5SkipReason, makeM5World, rowsFor, seedScenario, type M5World, type Scenario } from "../support/m5";

const skip = m5SkipReason(true);
announceSkip("M5-AC27", skip);

describe.skipIf(!!skip)("M5-AC27: only a Reviewer (or Admin) approves", () => {
  let h: Harness;
  let w: M5World;
  let target: Scenario;
  const stateOf = async (id: string) => (await dbDraftById(h, w.org.id, id)).state;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac27");
    target = await seedScenario(w, { draft: {} });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC27: a researcher calling the approve API gets 403 FORBIDDEN and the draft is unchanged", async () => {
    expectApiError(await approveRaw(w.researcher, target.draftId!), 403, "FORBIDDEN");
    expectApiError(await approveRaw(w.researcher, target.draftId!, { consent_confirmed: true }), 403, "FORBIDDEN");
    const d = await dbDraftById(h, w.org.id, target.draftId!);
    expect(d.state).toBe("DRAFT_READY");
    expect(d.approved_at ?? null).toBeNull();
    expect(d.approved_by ?? null).toBeNull();
  });

  it("M5-AC27: ROLE_DENIED is audited for each denied call, with the researcher as actor, and no approval row exists", async () => {
    const audit = await m5AuditRows(h, w.org.id);
    const denied = audit.filter((r) => r.action === "ROLE_DENIED");
    expect(denied.length).toBeGreaterThanOrEqual(2);
    expect(denied.every((r) => r.actor === w.researcher.user.id)).toBe(true);
    expect(countAction(audit, "DRAFT_APPROVED")).toBe(0);
  });

  it("M5-AC27: the researcher can still read the draft but is told nothing can be done with it", async () => {
    const v = await getDraft(w.researcher, target.draftId!);
    expect(v.state).toBe("DRAFT_READY");
    expect(v.can.approve).toBe(false);
  });

  it("M5-AC27: a reviewer, an admin and a researcher-and-reviewer may approve (controls)", async () => {
    for (const [name, who] of [["reviewer", w.reviewer], ["admin", w.admin], ["both", w.both]] as const) {
      const s = await seedScenario(w, { draft: {} });
      const res = await approveRaw(who, s.draftId!);
      expect(res.status, `${name}: ${res.text.slice(0, 160)}`).toBe(200);
      expect(await stateOf(s.draftId!)).toBe("APPROVED");
      expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED", s.draftId!)).toHaveLength(1);
    }
    expect(await stateOf(target.draftId!), "the researcher's target is still waiting").toBe("DRAFT_READY");
  });
});
