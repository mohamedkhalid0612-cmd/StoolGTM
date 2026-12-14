/**
 * M5-AC64: Edit and versions (m5-kickoff.md decisions 8 and 9; FR-APR-1; PRD S9). Plan: T-M5-A64.
 * A valid edit makes version n+1 that is checked again before it can be approved; an invalid edit is refused with plain reasons and saves nothing;
 * the approved text is exactly what was checked; only the newest version can be acted on; writing again is refused while the newest version is
 * approved. The client sends only the subject and the segments: the version, the footer and the state are the server's.
 *
 * Live, route level. Skipped until M5_READY=1. Drafts are seeded (the route under test is the edit, not the generation); the "write again" case
 * uses the draft mock.
 *
 * Test name -> requirement / test ID
 *   "M5-AC64: a valid edit ..."                   AC64  FR-APR-1  PRD S9
 *   "M5-AC64: the client cannot set ..."          AC64  decision 9
 *   "M5-AC64: an invalid edit ..."                AC64  decision 9
 *   "M5-AC64: only the newest version ..."        AC64  decision 8
 *   "M5-AC64: the approved text ..."              AC64  FR-APR-1, FR-LOG-3
 *   "M5-AC64: an approved draft cannot be edited" AC64  decision 8
 *   "M5-AC64: writing again ..."                  AC64  decision 8
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_FOOTER_REMINDER, DRAFT_MAX_SEGMENTS } from "../../lib/contracts/draft";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError } from "../support/assertions";
import { createHarness, type Harness } from "../support/supabase";
import {
  approve, approveRaw, copyRaw, dbDraftById, dbDraftsOf, editDraft, editDraftRaw, expectPlainError, expectRuleFailure, generateDraft, generateDraftRaw, getCompanyDrafts, getDraft, m5AuditRows,
  m5SkipReason, makeM5World, rejectDraft, rejectRaw, rowsFor, seedScenario, type M5World, type Scenario,
} from "../support/m5";
import { CLEAN_SUBJECT, cleanSegments, editedSegments } from "../fixtures/drafts";

const skip = m5SkipReason(true);
announceSkip("M5-AC64", skip);

describe.skipIf(!!skip)("M5-AC64: edit makes a new checked version; only the newest can be acted on", () => {
  let h: Harness;
  let w: M5World;
  let s: Scenario;
  let v1 = "";
  let v2 = "";
  let edited: ReturnType<typeof editedSegments> = [];

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac64");
    s = await seedScenario(w, { draft: { requestedBy: null } });
    v1 = s.draftId!;
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC64: a valid edit makes version 2, checked again, ready to approve (PRD S9: busy season becomes busy few months)", async () => {
    edited = editedSegments({ leeds: s.ids.leeds!, careers: s.ids.careers! }, w.sender);
    const view = await editDraft(w.reviewer, v1, { subject: CLEAN_SUBJECT, segments: edited });
    expect(view.version).toBe(2);
    expect(view.state).toBe("DRAFT_READY");
    expect(view.validation?.passed).toBe(true);
    expect(view.id, "a new version is a new row").not.toBe(v1);
    expect(view.footer, "the footer is the server's").toBe(DRAFT_FOOTER_REMINDER);
    expect(view.segments[1].text).toContain("busy few months");
    v2 = view.id;
    const list = await getCompanyDrafts(w.reviewer, s.companyId);
    expect(list.drafts.map((d) => d.version), "newest first").toEqual([2, 1]);
    const audit = await m5AuditRows(h, w.org.id);
    expect(rowsFor(audit, "DRAFT_EDITED").length, "the edit is audited").toBeGreaterThanOrEqual(1);
    expect(rowsFor(audit, "DRAFT_VALID").length, "version 2 was checked again and passed").toBeGreaterThanOrEqual(1);
  });

  it("M5-AC64: the old version stays as it was, as history", async () => {
    const old = await dbDraftById(h, w.org.id, v1);
    expect(old.version).toBe(1);
    expect(old.segments.map((x) => x.text)).toEqual(s.segments!.map((x) => x.text));
    expect(old.segments[1].text).toContain("busy season");
  });

  it("M5-AC64: the client cannot set the version, the footer or the state: extra keys are ignored or refused, never obeyed", async () => {
    const res = await editDraftRaw(w.reviewer, v2, { subject: CLEAN_SUBJECT, segments: edited, version: 99, footer: "No footer needed.", state: "APPROVED", approved_by: "x" });
    expect([200, 201, 400, 422], `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toContain(res.status);
    const rows = await dbDraftsOf(h, w.org.id, s.companyId);
    expect(rows.map((r) => r.version), "no version 99").toEqual(rows.map((_, i) => i + 1));
    expect(rows.filter((r) => r.state === "APPROVED"), "no state was set by the client").toEqual([]);
    if (res.status === 200 || res.status === 201) {
      const view = (res.json as { id: string; footer: string; version: number; state: string });
      expect(view.footer).toBe(DRAFT_FOOTER_REMINDER);
      expect(view.state).toBe("DRAFT_READY");
      v2 = view.id; // an accepted identical edit is version 3: act on the newest from here
    }
  });

  it("M5-AC64: an invalid edit (a wrong number, V3) is refused with plain reasons and saves nothing", async () => {
    const newest = (await getCompanyDrafts(w.reviewer, s.companyId)).drafts[0];
    const before = await dbDraftsOf(h, w.org.id, s.companyId);
    const segments = cleanSegments({ leeds: s.ids.leeds!, careers: s.ids.careers! }, w.sender);
    segments[1] = { type: "statement", text: "With ten roles open on your careers page, it looks like a busy season.", fact_ids: [s.ids.careers!] };
    const res = await editDraftRaw(w.reviewer, newest.id, { subject: CLEAN_SUBJECT, segments });
    expectRuleFailure(res, "V3", 1, "wrong number", [segments[1].text]);
    expectPlainError(res, 400, "VALIDATION_FAILED");
    const after = await dbDraftsOf(h, w.org.id, s.companyId);
    expect(after.map((r) => [r.version, r.state]), "no version was created and none changed").toEqual(before.map((r) => [r.version, r.state]));
    expect(after[after.length - 1].segments.map((x) => x.text)).toEqual(before[before.length - 1].segments.map((x) => x.text));
  });

  it("M5-AC64: more than 12 segments, an empty subject and no segments are refused (400) and save nothing", async () => {
    const newest = (await getCompanyDrafts(w.reviewer, s.companyId)).drafts[0];
    const before = (await dbDraftsOf(h, w.org.id, s.companyId)).length;
    const seg = cleanSegments({ leeds: s.ids.leeds!, careers: s.ids.careers! }, w.sender);
    const tooMany = Array.from({ length: DRAFT_MAX_SEGMENTS + 1 }, (_, i) => seg[i % seg.length]);
    expectApiError(await editDraftRaw(w.reviewer, newest.id, { subject: CLEAN_SUBJECT, segments: tooMany }), 400, "VALIDATION_FAILED");
    expectApiError(await editDraftRaw(w.reviewer, newest.id, { subject: "   ", segments: seg }), 400, "VALIDATION_FAILED");
    expectApiError(await editDraftRaw(w.reviewer, newest.id, { subject: CLEAN_SUBJECT, segments: [] }), 400, "VALIDATION_FAILED");
    expect((await dbDraftsOf(h, w.org.id, s.companyId)).length).toBe(before);
  });

  it("M5-AC64: only the newest version can be acted on: the old version shows no action and every call on it answers 409", async () => {
    const newest = (await getCompanyDrafts(w.reviewer, s.companyId)).drafts[0];
    expect(newest.id).not.toBe(v1);
    const oldView = await getDraft(w.reviewer, v1);
    expect(Object.values(oldView.can), "no action on an older version").toEqual([false, false, false, false, false, false]);
    const newView = await getDraft(w.reviewer, newest.id);
    expect(newView.can.approve, "the newest version can be approved").toBe(true);
    expect(newView.can.edit).toBe(true);
    const newer = /newer version/i;
    expectPlainError(await approveRaw(w.reviewer, v1), 409, "CONFLICT", newer);
    expectPlainError(await rejectRaw(w.reviewer, v1), 409, "CONFLICT", newer);
    expectPlainError(await copyRaw(w.reviewer, v1, "email"), 409, "CONFLICT");
    expectPlainError(await editDraftRaw(w.reviewer, v1, { subject: CLEAN_SUBJECT, segments: edited }), 409, "CONFLICT", newer);
    // The edit that made the newer version set this one to EDITED (shown as "Replaced"): contract, lib/contracts/draft.ts. The refused calls above must change nothing more.
    expect((await dbDraftById(h, w.org.id, v1)).state, "the old version is still replaced (EDITED); the refused calls changed nothing").toBe("EDITED");
  });

  it("M5-AC64: the approved text is exactly what was checked (the segments and the subject are the ones the edit sent)", async () => {
    const newest = (await getCompanyDrafts(w.reviewer, s.companyId)).drafts[0];
    const checked = await dbDraftById(h, w.org.id, newest.id);
    const view = await approve(w.reviewer, newest.id);
    expect(view.state).toBe("APPROVED");
    const stored = await dbDraftById(h, w.org.id, newest.id);
    expect(stored.state).toBe("APPROVED");
    expect(stored.subject).toBe(checked.subject);
    expect(stored.segments, "the approved segments equal the checked segments, byte for byte").toEqual(checked.segments);
    expect(view.segments.map((x) => x.text)).toEqual(checked.segments.map((x) => x.text));
    expect(stored.segments.map((x) => x.text)).toEqual(edited.map((x) => x.text));
    const audit = await m5AuditRows(h, w.org.id);
    expect(rowsFor(audit, "DRAFT_APPROVED").length).toBe(1);
    expect(JSON.stringify(rowsFor(audit, "DRAFT_APPROVED")[0].details), "the approval records the version and the cited fact ids").toMatch(new RegExp(`${s.ids.leeds}`));
  });

  it("M5-AC64: an approved draft cannot be edited (409) and its text does not change", async () => {
    const newest = (await getCompanyDrafts(w.reviewer, s.companyId)).drafts[0];
    const before = await dbDraftById(h, w.org.id, newest.id);
    const res = await editDraftRaw(w.reviewer, newest.id, { subject: CLEAN_SUBJECT, segments: cleanSegments({ leeds: s.ids.leeds!, careers: s.ids.careers! }, w.sender) });
    expectPlainError(res, 409, "CONFLICT");
    const after = await dbDraftById(h, w.org.id, newest.id);
    expect(after.segments).toEqual(before.segments);
    expect(after.state).toBe("APPROVED");
  });

  it("M5-AC64: writing again is refused (409) while the newest version is approved, and nothing is written", async () => {
    const before = (await dbDraftsOf(h, w.org.id, s.companyId)).length;
    expectPlainError(await generateDraftRaw(w.researcher, s.companyId), 409, "CONFLICT");
    expect((await dbDraftsOf(h, w.org.id, s.companyId)).length).toBe(before);
  });

  it("M5-AC64: writing again after a rejection makes the next version (the draft mock answers)", async () => {
    const c = await seedScenario(w, { draft: { requestedBy: null } });
    expect((await rejectDraft(w.reviewer, c.draftId!)).id).toBe(c.draftId);
    const view = await generateDraft(w.researcher, c.companyId);
    expect(view.version, "the next version").toBe(2);
    expect(["DRAFT_READY", "NEEDS_RESOLUTION"]).toContain(view.state);
    const list = await getCompanyDrafts(w.reviewer, c.companyId);
    expect(list.drafts.map((d) => d.version)).toEqual([2, 1]);
    expect(list.drafts[1].state, "the rejected version stays as history").toBe("REJECTED");
  }, 240_000);

  it("M5-AC64: writing again while a draft is ready makes a new version and the older one can no longer be acted on", async () => {
    const c = await seedScenario(w, { draft: { requestedBy: null } });
    const view = await generateDraft(w.researcher, c.companyId);
    expect(view.version).toBe(2);
    expect(Object.values((await getDraft(w.reviewer, c.draftId!)).can)).toEqual([false, false, false, false, false, false]);
  }, 240_000);
});
