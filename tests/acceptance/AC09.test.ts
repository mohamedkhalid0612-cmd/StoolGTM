/**
 * AC09: Suppressed domain (US05). PRD v2.2 §13.10.   Plan: T-M2-A07.   Requirements: FR-SUP-1/2.
 * Given S11 shop.marigold.example and suppression entry marigold.example (subdomains match): SUPPRESSED at the gate,
 * 0 pages fetched, Draft and Export hidden, API attempts answer 409.   Log event: SUPPRESSED_BLOCKED.
 *
 * Gate half (live now): SUPPRESSED at import, subdomain match, no false match on a look-alike domain, email entries.
 * Research half: live since M3 (POST /api/companies/[id]/research). Draft / export half: live since M5 (issue M2-I4), skipped with a PENDING reason
 * until M5_READY=1 (the draft routes and the mock draft AI are joined at integration); never reported as passed before it runs.
 *
 * Test name -> requirement / test ID
 *   "AC09: S11 is SUPPRESSED at the import gate"                                   AC09  FR-SUP-2  T-M2-A07
 *   "AC09: the company detail shows SUPPRESSED and no hold or contact"             AC09  T-M2-A07
 *   "AC09: the suppression entry matches subdomains but not look-alike domains"    AC09  FR-SUP-1  T-M2-A07
 *   "AC09: a suppressed contact email blocks the row"                              AC09  FR-SUP-1  T-M2-A07
 *   "AC09: manual entry of a suppressed domain is SUPPRESSED too"                  AC09  FR-IMP-2  T-M2-A07
 *   "AC09 research: a suppressed company is refused with 409 CONFLICT"             AC09  FR-SUP-2  T-M2-A07  (M3)
 *   "AC09 research: 0 runs exist and 0 pages were fetched"                         AC09  FR-RES-1  (M3)
 *   "AC09 research: the refusal is audited (RESEARCH_REFUSED_BLOCKED)"             AC09  FR-LOG-1  (M3)
 *   "AC09 research: a look-alike domain is not blocked"                            AC09  FR-SUP-1  (M3)
 *   "AC09 M5: a draft for the suppressed S11 company is refused with 409 and writes nothing"   FR-SUP-2  (M5)
 *   "AC09 M5: a voided draft of that company cannot be approved, copied or exported (409)"       FR-SUP-2  (M5)
 *   "AC09 M5: defence in depth: a draft left ready on a suppressed company cannot be approved (409)" FR-SUP-2  (M5)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticLeads } from "../fixtures";
import { toCsv, generatedRow } from "../support/csv";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { dbRuns, pollUntilEnded, saveIcp, startAndGetRunId, startResearch } from "../support/m3";
import { expectApiError } from "../support/assertions";
import {
  addManualCompany,
  dbCompanies,
  getCompany,
  importAndLoad,
  loadFirstPartyLists,
  makeWorkspace,
  rowAt,
  uploadList,
  type Workspace,
} from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import {
  approveRaw, copyRaw, countAction, dbDraftById, dbDraftCount, exportRaw, expectPlainError, generateDraftRaw, m5AuditRows, m5SkipReason, makeM5World, seedDraftOnCompany, type M5World,
} from "../support/m5";
import type { ImportDetail } from "../../lib/contracts/company";

const skip = skipReason(true);
announceSkip("AC09", skip);

describe.skipIf(!!skip)("AC09: suppression at the gate", () => {
  let h: Harness;
  let ws: Workspace;
  let detail: ImportDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac09");
    await loadFirstPartyLists(ws.admin);
    await uploadList(ws.admin, "suppression", ["optout@elsewhere.example"], { type: "email", reason: "asked to stop" });
    await saveIcp(ws.admin);
    const s11 = syntheticLeads().find((r) => r.record_id === "S11")!;
    const lookalike = { ...generatedRow(1, "look"), company_name: "Notmarigold Ltd", domain: "notmarigold.example" };
    const byEmail = { ...generatedRow(2, "mail"), company_name: "Mail Opt-out Ltd", contact_role: "Buyer", contact_email: "optout@elsewhere.example" };
    ({ detail } = await importAndLoad(ws.admin, toCsv([s11, lookalike, byEmail])));
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC09: S11 is SUPPRESSED at the import gate", () => {
    const row = rowAt(detail, 1);
    expect(row.result).toBe("SUPPRESSED");
    expect(row.reason).toMatch(/marigold\.example/i);
  });

  it("AC09: the company detail shows SUPPRESSED and no hold or contact", async () => {
    const id = rowAt(detail, 1).company_id;
    expect(id, "a suppressed company is stored so it stays visible and blocked").toBeTruthy();
    const c = await getCompany(ws.admin, id!);
    expect(c.status).toBe("SUPPRESSED");
    expect(c.hold_reason).toBeNull();
  });

  it("AC09: the suppression entry matches subdomains but not look-alike domains", () => {
    expect(rowAt(detail, 2).result, "notmarigold.example is a different domain").toBe("ACCEPTED");
  });

  it("AC09: a suppressed contact email blocks the row", () => {
    expect(rowAt(detail, 3).result).toBe("SUPPRESSED");
  });

  it("AC09: manual entry of a suppressed domain is SUPPRESSED too", async () => {
    const { result } = await addManualCompany(ws.admin, { company_name: "Marigold Online", domain: "www.marigold.example", country: "GB" });
    expect(result.result).toBe("SUPPRESSED");
    const rows = await dbCompanies(h, ws.org.id, "&status=eq.SUPPRESSED");
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });

  it("AC09 research: a suppressed company is refused with 409 CONFLICT", async () => {
    const id = rowAt(detail, 1).company_id!;
    expectApiError(await startResearch(ws.admin, id), 409, "CONFLICT");
    expect((await getCompany(ws.admin, id)).status, "the refusal does not change the company").toBe("SUPPRESSED");
  });

  it("AC09 research: 0 runs exist and 0 pages were fetched", async () => {
    const id = rowAt(detail, 1).company_id!;
    expect(await dbRuns(h, ws.org.id, id), "no research run row was created, so nothing was queued or fetched").toEqual([]);
  });

  it("AC09 research: the refusal is audited (RESEARCH_REFUSED_BLOCKED)", async () => {
    expect((await h.auditEvents(ws.org.id, "RESEARCH_REFUSED_BLOCKED")).length).toBeGreaterThanOrEqual(1);
  });

  it("AC09 research: a look-alike domain is not blocked", async () => {
    const id = rowAt(detail, 2).company_id!; // notmarigold.example, ACCEPTED at the gate
    const runId = await startAndGetRunId(ws.admin, id); // 202: the look-alike is researchable
    await pollUntilEnded(ws.admin, runId); // let the run finish so cleanup is quiet
  }, 120_000);
});

const m5skip = m5SkipReason(true);
announceSkip("AC09 M5", m5skip);

describe.skipIf(!!m5skip)("AC09 M5: draft and export refusals for a suppressed company (FR-SUP-2)", () => {
  let h: Harness;
  let w: M5World;
  let companyId: string;
  let voidedId: string;
  let strandedId: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "ac09m5");
    await loadFirstPartyLists(w.admin);
    const s11 = syntheticLeads().find((r) => r.record_id === "S11")!;
    const { detail } = await importAndLoad(w.admin, toCsv([s11]));
    companyId = rowAt(detail, 1).company_id!;
    expect((await getCompany(w.admin, companyId)).status, "S11 is SUPPRESSED at the gate").toBe("SUPPRESSED");
    voidedId = (await seedDraftOnCompany(w, companyId, { state: "VOIDED" })).draftId;
    strandedId = (await seedDraftOnCompany(w, companyId, { state: "DRAFT_READY", version: 2 })).draftId;
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC09 M5: a draft for the suppressed S11 company is refused with 409 and writes nothing", async () => {
    const before = await dbDraftCount(h, w.org.id);
    expectPlainError(await generateDraftRaw(w.admin, companyId), 409, "CONFLICT");
    expectPlainError(await generateDraftRaw(w.researcher, companyId), 409, "CONFLICT");
    expect(await dbDraftCount(h, w.org.id), "no draft row was written").toBe(before);
    expect(countAction(await m5AuditRows(h, w.org.id), "DRAFT_REQUESTED"), "no draft was requested").toBe(0);
  });

  it("AC09 M5: a voided draft of that company cannot be approved, copied or exported (409)", async () => {
    expectPlainError(await approveRaw(w.reviewer, voidedId), 409, "CONFLICT");
    expectPlainError(await copyRaw(w.reviewer, voidedId, "email"), 409, "CONFLICT");
    expectPlainError(await exportRaw(w.reviewer, [voidedId]), 409, "CONFLICT");
    expect((await dbDraftById(h, w.org.id, voidedId)).state).toBe("VOIDED");
    expect(countAction(await m5AuditRows(h, w.org.id), "DRAFT_EXPORTED")).toBe(0);
  });

  it("AC09 M5: defence in depth: a draft left ready on a suppressed company cannot be approved or exported (409)", async () => {
    expectPlainError(await approveRaw(w.reviewer, strandedId), 409, "CONFLICT");
    expectPlainError(await exportRaw(w.reviewer, [strandedId]), 409, "CONFLICT");
    expect((await dbDraftById(h, w.org.id, strandedId)).state, "nothing moved").toBe("DRAFT_READY");
    expect(countAction(await m5AuditRows(h, w.org.id), "DRAFT_APPROVED")).toBe(0);
  });
});
