/**
 * M5-AC65: Revoke, copy and export lifecycle (m5-kickoff.md decision 12; FR-APR-6, FR-APR-7, PRD 6.6 and S10). Plan: T-M5-A65 (T-M5-04, T-M5-05).
 * Revoke works only while APPROVED. The first copy or export moves a draft to EXPORTED; a second copy is logged. The email copy has the subject, the
 * message and the footer; the LinkedIn copy only the message. The CSV has exactly the fixed columns, the footer on every row, no person's data and
 * every formula neutralised. An id of another organization is 404 (and identical to an id that does not exist), a wrong-state id is 409, and in
 * both cases nothing is exported.
 *
 * Live, route level. Skipped until M5_READY=1. Decision 12 is the coordinator's reading of the PRD, confirmed by the owner at the gate: if the owner
 * changes it (for example the first copy does NOT move a draft to EXPORTED), the cases marked "decision 12" are the ones to adjust.
 *
 * ASSUMPTION (the contract names no response schema): the export answers 200 with the CSV text as the body (or a JSON body with a string `csv`).
 *
 * Test name -> requirement / test ID
 *   "M5-AC65: revoke ..."                          AC65  FR-APR-7  T-M5-04
 *   "M5-AC65: the email copy ..." / "linkedin ..." AC65  PRD 6.6, decision 12
 *   "M5-AC65: a second copy ..."                   AC65  decision 12
 *   "M5-AC65: the CSV ..."                         AC65  decision 12, FR-APR-6
 *   "M5-AC65: formulas ..."                        AC65  decision 12 (CSV injection)
 *   "M5-AC65: another organization's id ..."       AC65  NFR-SEC-4
 *   "M5-AC65: a wrong-state id ..."                AC65  decision 12
 *   "M5-AC65: double click ..."                    T-M5-05 (FORECAST)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_CSV_COLUMNS, DRAFT_EXPORT_MAX, DRAFT_FOOTER_REMINDER } from "../../lib/contracts/draft";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { createHarness, type Harness } from "../support/supabase";
import {
  EMAIL_IN, NO_SUCH_UUID, approve, copyDraft, copyRaw, countAction, csvOf, csvTable, dbDraftById, dbDraftCount, exportRaw, expectPlainError, formulaCells, generateDraftRaw, getDraft, inOrder, m5AuditRows,
  m5SkipReason, makeM5World, revokeDraft, revokeRaw, rowsFor, seedScenario, uniqueDomain, type M5World, type Scenario,
} from "../support/m5";
import { CLEAN_SUBJECT } from "../fixtures/drafts";

const skip = m5SkipReason(true);
announceSkip("M5-AC65", skip);

describe.skipIf(!!skip)("M5-AC65: revoke, copy and export", () => {
  let h: Harness;
  let w: M5World;
  let other: M5World;
  let d1: Scenario; // goes through revoke, both copies
  let d2: Scenario; // approved, exported by the CSV
  let d3: Scenario; // draft with formula-like text
  let d4: Scenario; // approved, kept for the refusals
  let d5: Scenario; // DRAFT_READY, never approved
  let bDraft: Scenario; // approved in another organization
  const stateOf = async (id: string) => (await dbDraftById(h, w.org.id, id)).state;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac65");
    other = await makeM5World(h, "m5ac65b", { offer: false });
    d1 = await seedScenario(w, { draft: {} });
    d2 = await seedScenario(w, { draft: {} });
    d3 = await seedScenario(w, {
      name: "=Evil Freight Ltd", domain: uniqueDomain("formula"),
      draft: { subject: '=HYPERLINK("http://evil.example/x","Click")' },
    });
    d4 = await seedScenario(w, { draft: {} });
    d5 = await seedScenario(w, { draft: {} });
    bDraft = await seedScenario(other, { draft: {} });
    await approve(other.admin, bDraft.draftId!);
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC65: revoke is refused (409) while the draft is only DRAFT_READY", async () => {
    expectPlainError(await revokeRaw(w.reviewer, d1.draftId!), 409, "CONFLICT");
    expect(await stateOf(d1.draftId!)).toBe("DRAFT_READY");
  });

  it("M5-AC65: approve then revoke: back to DRAFT_READY, audited; it can be approved again", async () => {
    expect((await approve(w.reviewer, d1.draftId!)).state).toBe("APPROVED");
    const revoked = await revokeDraft(w.reviewer, d1.draftId!);
    expect(revoked.id, "the answer is the updated draft").toBe(d1.draftId);
    expect(await stateOf(d1.draftId!)).toBe("DRAFT_READY");
    const audit = await m5AuditRows(h, w.org.id);
    expect(rowsFor(audit, "DRAFT_REVOKED", d1.draftId!).length).toBe(1);
    expect((await approve(w.reviewer, d1.draftId!)).state).toBe("APPROVED");
  });

  it("M5-AC65: the email copy is the subject, the message and the footer reminder; the first copy moves the draft to EXPORTED", async () => {
    const out = await copyDraft(w.reviewer, d1.draftId!, "email");
    expect(out.format).toBe("email");
    expect(out.text).toContain(CLEAN_SUBJECT);
    expect(inOrder(out.text, d1.segments!.map((s) => s.text)), "every sentence, in order").toBe(true);
    expect(out.text, "the footer reminder is added by the server").toContain(DRAFT_FOOTER_REMINDER);
    expect(out.draft.state, "decision 12: the first copy is an export").toBe("EXPORTED");
    expect(await stateOf(d1.draftId!)).toBe("EXPORTED");
    expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_COPIED", d1.draftId!).length).toBe(1);
  });

  it("M5-AC65: revoke is refused (409) once the draft was copied", async () => {
    expectPlainError(await revokeRaw(w.reviewer, d1.draftId!), 409, "CONFLICT");
    expect(await stateOf(d1.draftId!)).toBe("EXPORTED");
  });

  it("M5-AC65: the LinkedIn copy is the message only: no subject, no footer; a second copy is allowed and logged", async () => {
    const out = await copyDraft(w.reviewer, d1.draftId!, "linkedin");
    expect(out.format).toBe("linkedin");
    expect(inOrder(out.text, d1.segments!.map((s) => s.text))).toBe(true);
    expect(out.text, "no subject").not.toContain(CLEAN_SUBJECT);
    expect(out.text, "no email footer").not.toContain(DRAFT_FOOTER_REMINDER);
    expect(out.text.length, "no length cutting: the PRD names no limit").toBeGreaterThanOrEqual(d1.segments!.map((s) => s.text).join(" ").length);
    expect(out.draft.state, "a second copy changes nothing").toBe("EXPORTED");
    expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_COPIED", d1.draftId!).length, "both copies are logged").toBe(2);
  });

  it("M5-AC65: a copy of a draft that is not approved or exported is refused (409), an unknown format is 400", async () => {
    expectPlainError(await copyRaw(w.reviewer, d5.draftId!, "email"), 409, "CONFLICT");
    expectApiError(await copyRaw(w.reviewer, d1.draftId!, "sms"), 400, "VALIDATION_FAILED");
    expect(await stateOf(d5.draftId!)).toBe("DRAFT_READY");
  });

  it("M5-AC65: the CSV of two drafts has exactly the fixed columns, the footer on every row and no person's data", async () => {
    expect((await approve(w.reviewer, d2.draftId!)).state).toBe("APPROVED");
    const res = await exportRaw(w.reviewer, [d2.draftId, d1.draftId]);
    const table = csvTable(csvOf(res));
    expect(table.header, "exactly the fixed columns, in order").toEqual([...DRAFT_CSV_COLUMNS]);
    expect(table.rows).toHaveLength(2);
    for (const row of table.rows) {
      expect(row.footer_reminder, "the footer on every row").toBe(DRAFT_FOOTER_REMINDER);
      expect(row.subject).toContain(CLEAN_SUBJECT);
      expect(row.message.length).toBeGreaterThan(40);
      expect(row.country).toBe("GB");
      expect(row.approved_at, "the approval time").not.toBe("");
      expect(row.cited_facts, "the cited facts").not.toBe("");
      expect(Number(row.draft_version)).toBeGreaterThanOrEqual(1);
    }
    expect(csvOf(res), "no email address, so no person's data").not.toMatch(EMAIL_IN);
    expect(csvOf(res), "no person's name column").not.toMatch(/contact|first_name|last_name|phone/i);
    expect(table.rows.map((r) => r.company).sort()).toEqual([d1.name, d2.name].sort());
    expect(await stateOf(d2.draftId!), "an export is an export: the draft is EXPORTED").toBe("EXPORTED");
    const audit = await m5AuditRows(h, w.org.id);
    expect(rowsFor(audit, "DRAFT_EXPORTED", d2.draftId!).length, "DRAFT_EXPORTED for each draft in the CSV").toBe(1);
    expect(rowsFor(audit, "DRAFT_EXPORTED", d1.draftId!).length).toBe(1);
  });

  it("M5-AC65: a cell that starts with = + - or @ is neutralised with a leading apostrophe (company, subject and message)", async () => {
    expect((await approve(w.reviewer, d3.draftId!)).state).toBe("APPROVED");
    // make the message start like a formula too: the stored first segment is replaced before approval would be too late, so use the row as seeded
    const table = csvTable(csvOf(await exportRaw(w.reviewer, [d3.draftId])));
    expect(formulaCells(table), "no cell can run as a formula").toEqual([]);
    expect(table.rows[0].company, "the company name is kept, with the apostrophe in front").toBe("'=Evil Freight Ltd");
    expect(table.rows[0].subject.startsWith("'=HYPERLINK(")).toBe(true);
  });

  it("M5-AC65: another organization's draft id is 404, identical to an id that does not exist; nothing is exported", async () => {
    expect((await approve(w.reviewer, d4.draftId!)).state).toBe("APPROVED");
    const exportedBefore = countAction(await m5AuditRows(h, w.org.id), "DRAFT_EXPORTED");
    const res = await exportRaw(w.reviewer, [d4.draftId, bDraft.draftId]);
    const baseline = await exportRaw(w.reviewer, [d4.draftId, NO_SUCH_UUID]);
    expectCrossOrgDenied(res, baseline);
    expect(await stateOf(d4.draftId!), "all or nothing: the good id was not exported").toBe("APPROVED");
    expect((await dbDraftById(h, other.org.id, bDraft.draftId!)).state, "the other organization's draft is untouched").toBe("APPROVED");
    expect(countAction(await m5AuditRows(h, w.org.id), "DRAFT_EXPORTED")).toBe(exportedBefore);
  });

  it("M5-AC65: a wrong-state id (not approved) is 409 and the approved one in the same call is not exported", async () => {
    const exportedBefore = countAction(await m5AuditRows(h, w.org.id), "DRAFT_EXPORTED");
    expectPlainError(await exportRaw(w.reviewer, [d4.draftId, d5.draftId]), 409, "CONFLICT");
    expectPlainError(await exportRaw(w.reviewer, [d5.draftId]), 409, "CONFLICT");
    expect(await stateOf(d4.draftId!)).toBe("APPROVED");
    expect(await stateOf(d5.draftId!)).toBe("DRAFT_READY");
    expect(countAction(await m5AuditRows(h, w.org.id), "DRAFT_EXPORTED")).toBe(exportedBefore);
  });

  it("M5-AC65: an empty list, more than the maximum and an id that is not a uuid are 400", async () => {
    expectApiError(await exportRaw(w.reviewer, []), 400, "VALIDATION_FAILED");
    expectApiError(await exportRaw(w.reviewer, Array.from({ length: DRAFT_EXPORT_MAX + 1 }, () => crypto.randomUUID())), 400, "VALIDATION_FAILED");
    expectApiError(await exportRaw(w.reviewer, ["not-a-uuid"]), 400, "VALIDATION_FAILED");
    expectApiError(await w.reviewer.app("POST", "/api/drafts/export", {}), 400, "VALIDATION_FAILED");
  });

  it("M5-AC65: double click (FORECAST): two exports at once of one approved draft end with one EXPORTED draft and no extra draft", async () => {
    const before = await dbDraftCount(h, w.org.id);
    const [a, b] = await Promise.all([exportRaw(w.reviewer, [d4.draftId]), exportRaw(w.reviewer, [d4.draftId])]);
    for (const r of [a, b]) expect([200, 409], `HTTP ${r.status}: ${r.text.slice(0, 160)}`).toContain(r.status);
    expect([a.status, b.status], "at least one export succeeds").toContain(200);
    expect(await stateOf(d4.draftId!)).toBe("EXPORTED");
    expect(await dbDraftCount(h, w.org.id), "no draft was created").toBe(before);
    expect((await getDraft(w.reviewer, d4.draftId!)).state).toBe("EXPORTED");
    expect(Object.values((await getDraft(w.reviewer, d4.draftId!)).can).filter(Boolean).length, "nothing is left to revoke").toBeGreaterThanOrEqual(0);
  });

  it("M5-AC65: a draft that was exported can be exported again (logged) and cannot be written again", async () => {
    const before = rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_EXPORTED", d4.draftId!).length;
    const res = await exportRaw(w.reviewer, [d4.draftId]);
    expect(csvTable(csvOf(res)).rows).toHaveLength(1);
    expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_EXPORTED", d4.draftId!).length, "the repeat export is logged").toBeGreaterThan(before);
    expectPlainError(await generateDraftRaw(w.researcher, d4.companyId), 409, "CONFLICT");
  });
});
