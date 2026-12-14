/**
 * M5-AC26: A Reviewer approves a draft and exports it (US12, US13). PRD v2.2 §13.10.   Plan: T-M5-A04.   Requirements: FR-APR-1, FR-APR-5, FR-APR-6, FR-LOG-1.
 * Given a researched company with a clean draft, a Reviewer approves it: the draft is APPROVED and DRAFT_APPROVED is audited. The export is a CSV of
 * the chosen approved drafts of THIS organization only, with DRAFT_EXPORTED rows. A second approval is refused, and a company on hold cannot be approved.
 * Log: DRAFT_APPROVED, DRAFT_EXPORTED.
 *
 * Live, route level, mock draft AI and mock research (northwind.example). Skipped until M5_READY=1. The screen steps of the PRD flow (buttons,
 * confirmation, keyboard hints) are WS-FE's screenshots; this suite proves the same steps against the API.
 *
 * Test name -> requirement / test ID
 *   "M5-AC26: the draft of a researched company ..."    AC26  (end to end: research, draft)
 *   "M5-AC26: a reviewer approves ..."                  AC26  FR-APR-1  DRAFT_APPROVED
 *   "M5-AC26: approving twice ..."                      AC26  (409, one audit row)
 *   "M5-AC26: two approvals at the same moment ..."     AC26  FORECAST T-M5-06 (one wins, one DRAFT_APPROVED row)
 *   "M5-AC26: the export is a CSV ..."                  AC26  FR-APR-6  DRAFT_EXPORTED, this organization only
 *   "M5-AC26: a company on hold ..."                    AC26  (COMPANY_ON_HOLD, 409)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { dbCompanyStatus } from "../support/m3";
import { M4_DOMAINS, NORTHWIND_FILE_EMPLOYEES, researchFixture } from "../support/m4";
import { createHarness, type Harness } from "../support/supabase";
import {
  approve, approveRaw, countAction, csvOf, csvTable, dbDraftById, ensureResearched, exportRaw, expectPlainError, generateDraft, getDraft, getQueue, m5AuditRows, m5SkipReason, makeM5World,
  rowsFor, seedHold, seedScenario, type M5World, type Scenario,
} from "../support/m5";
import { DRAFT_CSV_COLUMNS, DRAFT_FOOTER_REMINDER, type DraftView } from "../../lib/contracts/draft";

const skip = m5SkipReason(true);
announceSkip("M5-AC26", skip);

describe.skipIf(!!skip)("M5-AC26: research, draft, approve, export", () => {
  let h: Harness;
  let w: M5World;
  let other: M5World;
  let companyId = "";
  let draft: DraftView;
  let bScenario: Scenario;
  let waiting: Scenario;
  const stateOf = async (id: string) => (await dbDraftById(h, w.org.id, id)).state;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac26");
    other = await makeM5World(h, "m5ac26b", { offer: false });
    ({ companyId } = await researchFixture(w.admin, M4_DOMAINS.northwind, { name: "Northwind Logistics Ltd", employees: NORTHWIND_FILE_EMPLOYEES }));
    await ensureResearched(w, companyId);
    draft = await generateDraft(w.researcher, companyId);
    // A name of its own: the default name is the one this organization's company has, so "nothing of the other organization" could never hold.
    bScenario = await seedScenario(other, { draft: {}, name: "Other Organization Haulage Ltd" });
    await approve(other.admin, bScenario.draftId!);
    waiting = await seedScenario(w, { draft: {} }); // an un-approved draft of this organization
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC26: the draft of a researched company is ready for review: DRAFT_READY, in the queue, with the footer and the evidence", async () => {
    expect(await dbCompanyStatus(h, w.org.id, companyId)).toBe("RESEARCHED");
    expect(draft.state).toBe("DRAFT_READY");
    expect(draft.validation?.passed).toBe(true);
    expect(draft.footer).toBe(DRAFT_FOOTER_REMINDER);
    expect(draft.segments.some((s) => s.evidence.length > 0), "sentences about the company show their evidence").toBe(true);
    expect((await getQueue(w.reviewer)).items.map((i) => i.id)).toContain(draft.id);
  });

  it("M5-AC26: a reviewer approves it: APPROVED, the approval time is set and DRAFT_APPROVED is audited with the reviewer as actor", async () => {
    const view = await approve(w.reviewer, draft.id);
    expect(view.state).toBe("APPROVED");
    expect(view.approved_at).not.toBeNull();
    const rows = rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED", draft.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].actor).toBe(w.reviewer.user.id);
    expect((await getQueue(w.reviewer)).items.map((i) => i.id), "an approved draft is no longer waiting").not.toContain(draft.id);
  });

  it("M5-AC26: approving twice is refused (409) and writes no second DRAFT_APPROVED row", async () => {
    expectPlainError(await approveRaw(w.reviewer, draft.id), 409, "CONFLICT");
    expectPlainError(await approveRaw(w.admin, draft.id), 409, "CONFLICT");
    expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED", draft.id)).toHaveLength(1);
    expect(await stateOf(draft.id)).toBe("APPROVED");
  });

  it("M5-AC26: two approvals at the same moment (FORECAST T-M5-06): one wins, the other is refused, one DRAFT_APPROVED row", async () => {
    const racing = await seedScenario(w, { draft: {} });
    const [a, b] = await Promise.all([approveRaw(w.reviewer, racing.draftId!), approveRaw(w.admin, racing.draftId!)]);
    expect([a.status, b.status].sort(), `HTTP ${a.status} ${a.text.slice(0, 100)} / ${b.status} ${b.text.slice(0, 100)}`).toEqual([200, 409]);
    expect(await stateOf(racing.draftId!)).toBe("APPROVED");
    expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED", racing.draftId!), "no duplicate approval").toHaveLength(1);
  });

  it("M5-AC26: the export is a CSV with the fixed columns and only the chosen approved draft of this organization, and DRAFT_EXPORTED is audited", async () => {
    const res = await exportRaw(w.reviewer, [draft.id]);
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    const csv = csvOf(res);
    const table = csvTable(csv);
    expect(table.header).toEqual([...DRAFT_CSV_COLUMNS]);
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0].company).toBe("Northwind Logistics Ltd");
    expect(table.rows[0].domain).toBe("northwind.example");
    expect(table.rows[0].footer_reminder).toBe(DRAFT_FOOTER_REMINDER);
    expect(csv, "nothing of the other organization: not its company name").not.toContain(bScenario.name);
    expect(csv, "nothing of the other organization: not its domain").not.toContain(bScenario.domain);
    expect(csv, "nothing of the other organization: not its draft id").not.toContain(bScenario.draftId!);
    expect(csv, "the un-approved draft of this organization is not in it").not.toContain(waiting.draftId!);
    const audit = await m5AuditRows(h, w.org.id);
    expect(rowsFor(audit, "DRAFT_EXPORTED", draft.id)).toHaveLength(1);
    expect(rowsFor(audit, "DRAFT_EXPORTED", waiting.draftId!)).toEqual([]);
    expect(await stateOf(draft.id)).toBe("EXPORTED");
    expect(await stateOf(waiting.draftId!)).toBe("DRAFT_READY");
  });

  it("M5-AC26: another organization's approved draft is not reachable from here: 404 and nothing exported", async () => {
    const res = await exportRaw(w.reviewer, [draft.id, bScenario.draftId]);
    expect(res.status).toBe(404);
    expect((await dbDraftById(h, other.org.id, bScenario.draftId!)).state).toBe("APPROVED");
  });

  it("M5-AC26: a company on hold cannot be approved: the view warns COMPANY_ON_HOLD, approve is 409, the state is unchanged", async () => {
    const held = await seedScenario(w, { draft: {} });
    await seedHold(w, held.companyId);
    const view = await getDraft(w.reviewer, held.draftId!);
    expect(view.warnings).toContain("COMPANY_ON_HOLD");
    expectPlainError(await approveRaw(w.reviewer, held.draftId!), 409, "CONFLICT");
    expect(await stateOf(held.draftId!)).toBe("DRAFT_READY");
    expect(rowsFor(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED", held.draftId!)).toEqual([]);
    expect(countAction(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED"), "only the real approval and the winner of the race above").toBe(2);
  });
});
