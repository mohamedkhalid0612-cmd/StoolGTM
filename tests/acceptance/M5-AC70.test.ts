/**
 * M5-AC70: Self-approval is allowed and visible (m5-kickoff.md decision 10; F8; PRD F8 "a Reviewer may approve what they requested"). Plan: T-M5-A70.
 * A person who holds the Reviewer role (an Admin counts as every role) may approve a draft they requested. The view shows the notice
 * SELF_APPROVAL to that person, the audit row says `self_approved: true`, and the API never returns a user id, only `requested_by_you`. A person
 * without the Reviewer role cannot approve at all (403), whoever requested the draft.
 *
 * Live, route level. Skipped until M5_READY=1. The draft's `requested_by` is seeded (the generation route is exercised in one case with the mock).
 * Decision 10 is the owner's reading of F8, approved at the gate: it is a notice, not a block.
 *
 * Test name -> requirement / test ID
 *   "M5-AC70: the person who requested ..."     AC70  F8  (view)
 *   "M5-AC70: a self-approval is allowed ..."   AC70  F8  T-M5-A70
 *   "M5-AC70: approving what someone else ..."  AC70  F8  (control)
 *   "M5-AC70: a user id is never returned ..."  AC70  decision 10
 *   "M5-AC70: a researcher ..."                 AC70  FR-APR-2
 *   "M5-AC70: a draft that a person wrote ..."  AC70  F8  (generation records the requester)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError } from "../support/assertions";
import { createHarness, type Harness } from "../support/supabase";
import {
  M5, approveRaw, dbDraftById, generateDraft, getDraft, getDraftRaw, getQueueRaw, m5AuditRows, m5SkipReason, makeM5World, rowsFor, seedScenario, textLeaks, type M5World, type Scenario,
} from "../support/m5";

const skip = m5SkipReason(true);
announceSkip("M5-AC70", skip);

describe.skipIf(!!skip)("M5-AC70: self-approval (F8)", () => {
  let h: Harness;
  let w: M5World;
  let mine: Scenario; // requested by `both` (researcher + reviewer)
  let byResearcher: Scenario; // requested by the plain researcher
  let byAdmin: Scenario; // requested by the admin
  const stateOf = async (id: string) => (await dbDraftById(h, w.org.id, id)).state;
  const approvedRow = async (id: string) => rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED", id);

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac70");
    mine = await seedScenario(w, { draft: { requestedBy: w.both.user.id } });
    byResearcher = await seedScenario(w, { draft: { requestedBy: w.researcher.user.id } });
    byAdmin = await seedScenario(w, { draft: { requestedBy: w.admin.user.id } });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC70: the person who requested the draft and holds the Reviewer role sees the SELF_APPROVAL notice and requested_by_you", async () => {
    const view = await getDraft(w.both, mine.draftId!);
    expect(view.requested_by_you).toBe(true);
    expect(view.warnings).toContain("SELF_APPROVAL");
  });

  it("M5-AC70: anybody else sees neither: requested_by_you is false and there is no notice", async () => {
    for (const [name, who] of [["reviewer", w.reviewer], ["admin", w.admin], ["researcher", w.researcher]] as const) {
      const view = await getDraft(who, mine.draftId!);
      expect(view.requested_by_you, `${name}`).toBe(false);
      expect(view.warnings, `${name}`).not.toContain("SELF_APPROVAL");
    }
  });

  it("M5-AC70: a self-approval is allowed (200, APPROVED) and the audit row says self_approved: true, with the actor, the version and the cited facts", async () => {
    const res = await approveRaw(w.both, mine.draftId!);
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    expect(await stateOf(mine.draftId!)).toBe("APPROVED");
    const rows = await approvedRow(mine.draftId!);
    expect(rows).toHaveLength(1);
    const details = (rows[0].details ?? {}) as Record<string, unknown>;
    expect(details.self_approved, "the audit says so").toBe(true);
    expect(rows[0].actor, "the actor is the person who approved").toBe(w.both.user.id);
    const text = JSON.stringify(details);
    expect(text, "the version is recorded").toMatch(/version/i);
    for (const id of [mine.ids.leeds!, mine.ids.careers!]) expect(text, "the cited fact ids are recorded").toContain(id);
  });

  it("M5-AC70: approving what someone else requested is not a self-approval: self_approved is not true", async () => {
    const res = await approveRaw(w.reviewer, byResearcher.draftId!);
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    const rows = await approvedRow(byResearcher.draftId!);
    expect(rows).toHaveLength(1);
    expect(Boolean((rows[0].details as Record<string, unknown> | null)?.self_approved), "a Reviewer approving a Researcher's draft").toBe(false);
  });

  it("M5-AC70: an admin who requested a draft may approve it (an Admin counts as every role) and it is logged as a self-approval", async () => {
    const res = await approveRaw(w.admin, byAdmin.draftId!);
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    const rows = await approvedRow(byAdmin.draftId!);
    expect(rows).toHaveLength(1);
    expect((rows[0].details as Record<string, unknown>).self_approved).toBe(true);
  });

  it("M5-AC70: a user id is never returned: no view, queue or error holds a user id, and the view has no requested_by", async () => {
    const ids = [w.both.user.id, w.researcher.user.id, w.admin.user.id, w.reviewer.user.id];
    const res = await getDraftRaw(w.reviewer, mine.draftId!);
    expect(textLeaks(res.text, ids)).toEqual([]);
    expect(res.json as Record<string, unknown>).not.toHaveProperty("requested_by");
    expect(res.json as Record<string, unknown>).not.toHaveProperty("approved_by");
    expect(textLeaks((await getQueueRaw(w.reviewer)).text, ids)).toEqual([]);
    const denied = await approveRaw(w.researcher, byResearcher.draftId!);
    expect(textLeaks(denied.text, ids)).toEqual([]);
  });

  it("M5-AC70: a researcher without the Reviewer role cannot approve even the draft they requested (403) and nothing changes", async () => {
    const own = await seedScenario(w, { draft: { requestedBy: w.researcher.user.id } });
    const view = await getDraft(w.researcher, own.draftId!);
    expect(view.requested_by_you).toBe(true);
    expect(view.warnings, "no Reviewer role: nothing to warn about, they cannot approve").not.toContain("SELF_APPROVAL");
    expectApiError(await approveRaw(w.researcher, own.draftId!), 403, "FORBIDDEN");
    expect(await stateOf(own.draftId!)).toBe("DRAFT_READY");
    expect(await approvedRow(own.draftId!)).toEqual([]);
  });

  it("M5-AC70: a draft that a person wrote through the route is theirs: requested_by_you is true for them and false for others (mock)", async () => {
    const d = await seedScenario(w, { domain: M5.clean, name: "Northwind Logistics Ltd" });
    const view = await generateDraft(w.both, d.companyId);
    expect(view.requested_by_you).toBe(true);
    expect((await getDraft(w.reviewer, view.id)).requested_by_you).toBe(false);
    if (view.state === "DRAFT_READY") expect((await getDraft(w.both, view.id)).warnings).toContain("SELF_APPROVAL");
  });
});
