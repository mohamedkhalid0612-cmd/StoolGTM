/**
 * M5-AC66: A new suppression voids the un-exported drafts of that company (m5-kickoff.md decision 14; FR-SUP-3; AC10; issue M2-I4). Plan: T-M5-A66.
 * Every draft that has not left the product (DRAFT_READY, APPROVED, NEEDS_RESOLUTION, ...) becomes VOIDED with a DRAFT_VOIDED audit row. An EXPORTED
 * draft and a REJECTED one are left as they are, and so is the draft of a company that is not on the list or that is in another organization. A voided
 * draft can no longer be approved, edited, copied or exported, and removing the suppression entry does not bring it back.
 *
 * Live, route level. Skipped until M5_READY=1. The state set comes from DRAFT_VOIDABLE_STATES in lib/contracts/draft.ts.
 * The draft half of AC09 and AC10 (the same behaviour on the S01 import and S11) is un-skipped in AC09.test.ts and AC10.test.ts.
 *
 * Test name -> requirement / test ID
 *   "M5-AC66: one upload suppresses ..."          AC66  FR-SUP-3  T-M5-A66
 *   "M5-AC66: un-exported drafts are VOIDED ..."  AC66  decision 14 (including APPROVED)
 *   "M5-AC66: an EXPORTED draft ..."              AC66  decision 14
 *   "M5-AC66: a voided draft ..."                 AC66  (no approve, edit, copy, export)
 *   "M5-AC66: removing the suppression ..."       AC66  (the void is final)
 *   "M5-AC66 existing clients: ..."               AC66  ruling 18(d)  (the existing-client list voids un-exported drafts too, APPROVED included)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_VOIDABLE_STATES } from "../../lib/contracts/draft";
import { announceSkip, appBase, live } from "../support/env";
import { readList, uploadList } from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import {
  approve, approveRaw, copyDraft, copyRaw, countAction, dbDraftById, dbDraftCount, editDraftRaw, exportRaw, expectPlainError, generateDraftRaw, getDraft, getQueue, m5AuditRows,
  m5SkipReason, makeM5World, rejectDraft, rejectRaw, revokeRaw, rowsFor, seedCompany, seedDraft, seedScenario, evidenceOf, draftTexts, textLeaks, type M5World, type Scenario,
} from "../support/m5";
import { cleanSegments, prdFacts } from "../fixtures/drafts";

const skip = m5SkipReason(true);
announceSkip("M5-AC66", skip);

describe.skipIf(!!skip)("M5-AC66: suppression voids un-exported drafts", () => {
  let h: Harness;
  let w: M5World;
  let other: M5World;
  let ready: Scenario; // DRAFT_READY
  let approved: Scenario; // APPROVED (through the route)
  let exported: Scenario; // EXPORTED (through the first copy)
  let stuck: Scenario; // NEEDS_RESOLUTION (seeded: it failed twice)
  let rejected: Scenario; // REJECTED (through the route)
  let control: Scenario; // not suppressed
  let twin: Scenario; // same domain as `ready`, in another organization
  let countBefore = 0;
  let uploaded: Awaited<ReturnType<typeof uploadList>>;
  const stateOf = async (id: string) => (await dbDraftById(h, w.org.id, id)).state;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac66");
    other = await makeM5World(h, "m5ac66b", { offer: false });
    ready = await seedScenario(w, { draft: {} });
    approved = await seedScenario(w, { draft: {} });
    exported = await seedScenario(w, { draft: {} });
    stuck = await seedScenario(w, { draft: { state: "NEEDS_RESOLUTION" } });
    rejected = await seedScenario(w, { draft: {} });
    control = await seedScenario(w, { draft: {} });
    // The same domain in another organization: its draft must not be touched by this organization's list.
    const twinCompany = await seedCompany(other, { domain: ready.domain, name: ready.name });
    const f = prdFacts();
    const twinLeeds = await h.seed<{ id: string }>("findings", { org_id: other.org.id, company_id: twinCompany.id, claim: f.leeds.claim, label: f.leeds.label, snippet: f.leeds.snippet });
    const twinCareers = await h.seed<{ id: string }>("findings", { org_id: other.org.id, company_id: twinCompany.id, claim: f.careers.claim, label: f.careers.label, snippet: f.careers.snippet });
    const twinDraft = await seedDraft(other, {
      companyId: twinCompany.id, subject: "A note about your Leeds site",
      segments: cleanSegments({ leeds: twinLeeds.id, careers: twinCareers.id }, "Clear, fast websites for new logistics sites"),
      evidence: [evidenceOf(twinLeeds.id, f.leeds), evidenceOf(twinCareers.id, f.careers)],
    });
    twin = { companyId: twinCompany.id, name: twinCompany.name, domain: twinCompany.domain, facts: f, ids: {}, draftId: twinDraft };

    expect((await approve(w.reviewer, approved.draftId!)).state).toBe("APPROVED");
    expect((await approve(w.reviewer, exported.draftId!)).state).toBe("APPROVED");
    expect((await copyDraft(w.reviewer, exported.draftId!, "email")).draft.state).toBe("EXPORTED");
    expect((await rejectDraft(w.reviewer, rejected.draftId!)).state).toBe("REJECTED");

    countBefore = await dbDraftCount(h, w.org.id);
    uploaded = await uploadList(w.admin, "suppression", [ready, approved, exported, stuck, rejected].map((s) => s.domain), { reason: "opted out" });
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC66: the voidable states are exactly the states a draft has before it leaves the product", () => {
    expect([...DRAFT_VOIDABLE_STATES].sort()).toEqual(["APPROVED", "DRAFT_READY", "EDITED", "GENERATING", "NEEDS_RESOLUTION", "REGENERATING", "REVOKED", "VALIDATING"]);
  });

  it("M5-AC66: one upload suppresses the five companies and creates no draft row", async () => {
    expect(uploaded.added).toBe(5);
    expect(uploaded.companies_suppressed).toBe(5);
    expect(await dbDraftCount(h, w.org.id), "voiding changes a state, it never adds a row").toBe(countBefore);
  });

  it("M5-AC66: un-exported drafts are VOIDED (DRAFT_READY, APPROVED and NEEDS_RESOLUTION), each with one DRAFT_VOIDED row", async () => {
    const audit = await m5AuditRows(h, w.org.id);
    for (const [label, s] of [["DRAFT_READY", ready], ["APPROVED", approved], ["NEEDS_RESOLUTION", stuck]] as const) {
      expect(await stateOf(s.draftId!), `${label} draft`).toBe("VOIDED");
      expect(rowsFor(audit, "DRAFT_VOIDED", s.draftId!).length, `DRAFT_VOIDED for the ${label} draft`).toBe(1);
      const view = await getDraft(w.reviewer, s.draftId!);
      expect(view.state).toBe("VOIDED");
      expect(Object.values(view.can).some(Boolean), "nothing can be done with a voided draft").toBe(false);
    }
    expect(countAction(audit, "DRAFT_VOIDED"), "exactly the three voidable drafts").toBe(3);
  });

  it("M5-AC66: an EXPORTED draft and a REJECTED draft are left as they are (they already left, or were never to be used)", async () => {
    expect(await stateOf(exported.draftId!)).toBe("EXPORTED");
    expect(await stateOf(rejected.draftId!)).toBe("REJECTED");
    const audit = await m5AuditRows(h, w.org.id);
    expect(rowsFor(audit, "DRAFT_VOIDED", exported.draftId!)).toEqual([]);
    expect(rowsFor(audit, "DRAFT_VOIDED", rejected.draftId!)).toEqual([]);
  });

  it("M5-AC66: a company that is not on the list, and the same domain in another organization, are not touched", async () => {
    expect(await stateOf(control.draftId!)).toBe("DRAFT_READY");
    expect((await dbDraftById(h, other.org.id, twin.draftId!)).state, "the other organization's draft").toBe("DRAFT_READY");
    expect(rowsFor(await m5AuditRows(h, other.org.id), "DRAFT_VOIDED")).toEqual([]);
  });

  it("M5-AC66: voided drafts leave the approval queue; the control draft stays", async () => {
    const ids = (await getQueue(w.reviewer)).items.map((i) => i.id);
    for (const s of [ready, approved, stuck]) expect(ids, `${s.name} is not waiting for anybody`).not.toContain(s.draftId);
    expect(ids).toContain(control.draftId);
  });

  it("M5-AC66: a voided draft cannot be approved, rejected, edited, copied, exported or revoked (409), and nothing changes", async () => {
    for (const s of [ready, approved]) {
      const id = s.draftId!;
      expectPlainError(await approveRaw(w.reviewer, id), 409, "CONFLICT");
      expectPlainError(await rejectRaw(w.reviewer, id), 409, "CONFLICT");
      expectPlainError(await revokeRaw(w.reviewer, id), 409, "CONFLICT");
      expectPlainError(await copyRaw(w.reviewer, id, "email"), 409, "CONFLICT");
      expectPlainError(await exportRaw(w.reviewer, [id]), 409, "CONFLICT");
      expectPlainError(await editDraftRaw(w.reviewer, id, { subject: s.subject, segments: s.segments }), 409, "CONFLICT");
      expect(await stateOf(id)).toBe("VOIDED");
    }
    expect(countAction(await m5AuditRows(h, w.org.id), "DRAFT_EXPORTED"), "no export row appeared").toBe(0);
  });

  it("M5-AC66: a new draft for a suppressed company is refused (409): the company is SUPPRESSED", async () => {
    expectPlainError(await generateDraftRaw(w.researcher, ready.companyId), 409, "CONFLICT");
    expect(await dbDraftCount(h, w.org.id)).toBe(countBefore);
  });

  it("M5-AC66: removing the suppression entry does not bring a voided draft back", async () => {
    const entry = (await readList(w.admin, "suppression")).find((e) => e.value === ready.domain)!;
    expect(entry, "the entry exists").toBeTruthy();
    const res = await w.admin.app("DELETE", `/api/lists/suppression/${entry.id}`);
    expect(res.status).toBe(204);
    expect(await stateOf(ready.draftId!), "the void is final").toBe("VOIDED");
    expect(await stateOf(approved.draftId!)).toBe("VOIDED");
    expectPlainError(await approveRaw(w.reviewer, ready.draftId!), 409, "CONFLICT");
    expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_VOIDED", ready.draftId!).length, "still one row, no second void").toBe(1);
  });
});

/**
 * The same void on the existing-client list path (coordinator ruling 18(d), FR-SUP-3 and the block rule: an existing client must never receive a
 * draft). Adding a company's domain to the existing-client list (POST /api/lists/clients) voids its un-exported drafts, APPROVED ones included.
 * NOT asserted, because the kickoff does not say (open question in the test matrix): whether the company status moves to BLOCKED_EXISTING_CLIENT, and
 * whether a new draft for that company is refused. Only the drafts are checked here.
 */
describe.skipIf(!!skip)("M5-AC66 existing clients: adding a domain to the existing-client list voids its un-exported drafts", () => {
  let h: Harness;
  let w: M5World;
  let ready: Scenario; // DRAFT_READY
  let approved: Scenario; // APPROVED (through the route)
  let exported: Scenario; // EXPORTED (through the first copy)
  let control: Scenario; // not on the list
  const stateOf = async (id: string) => (await dbDraftById(h, w.org.id, id)).state;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac66c");
    ready = await seedScenario(w, { draft: {} });
    approved = await seedScenario(w, { draft: {} });
    exported = await seedScenario(w, { draft: {} });
    control = await seedScenario(w, { draft: {} });
    expect((await approve(w.reviewer, approved.draftId!)).state).toBe("APPROVED");
    expect((await approve(w.reviewer, exported.draftId!)).state).toBe("APPROVED");
    expect((await copyDraft(w.reviewer, exported.draftId!, "email")).draft.state).toBe("EXPORTED");
    const up = await uploadList(w.admin, "clients", [ready, approved, exported].map((s) => s.domain));
    expect(up.added, "the three domains are on the client list").toBe(3);
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC66 existing clients: a DRAFT_READY draft is VOIDED, with one DRAFT_VOIDED row and no draft text in it", async () => {
    expect(await stateOf(ready.draftId!)).toBe("VOIDED");
    const rows = rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_VOIDED", ready.draftId!);
    expect(rows).toHaveLength(1);
    expect(textLeaks(JSON.stringify(rows[0]), draftTexts(ready.subject!, ready.segments!)), "the audit row holds ids, never the draft text").toEqual([]);
  });

  it("M5-AC66 existing clients: an APPROVED draft is VOIDED too (approval does not protect a draft once the company is an existing client)", async () => {
    expect(await stateOf(approved.draftId!)).toBe("VOIDED");
    expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_VOIDED", approved.draftId!)).toHaveLength(1);
    const view = await getDraft(w.reviewer, approved.draftId!);
    expect(view.state).toBe("VOIDED");
    expect(Object.values(view.can).some(Boolean), "nothing can be done with it").toBe(false);
  });

  it("M5-AC66 existing clients: an EXPORTED draft and a company that is not on the list are left as they are", async () => {
    expect(await stateOf(exported.draftId!)).toBe("EXPORTED");
    expect(await stateOf(control.draftId!)).toBe("DRAFT_READY");
    const audit = await m5AuditRows(h, w.org.id);
    expect(rowsFor(audit, "DRAFT_VOIDED", exported.draftId!)).toEqual([]);
    expect(rowsFor(audit, "DRAFT_VOIDED", control.draftId!)).toEqual([]);
    expect(countAction(audit, "DRAFT_VOIDED"), "exactly the two voidable drafts").toBe(2);
  });

  it("M5-AC66 existing clients: the voided drafts leave the queue and can no longer be approved or exported (409)", async () => {
    const ids = (await getQueue(w.reviewer)).items.map((i) => i.id);
    expect(ids).not.toContain(ready.draftId);
    expect(ids).not.toContain(approved.draftId);
    expect(ids).toContain(control.draftId);
    expectPlainError(await approveRaw(w.reviewer, ready.draftId!), 409, "CONFLICT");
    expectPlainError(await exportRaw(w.reviewer, [approved.draftId]), 409, "CONFLICT");
    expectPlainError(await copyRaw(w.reviewer, approved.draftId!, "email"), 409, "CONFLICT");
    expect(await stateOf(approved.draftId!)).toBe("VOIDED");
  });
});
