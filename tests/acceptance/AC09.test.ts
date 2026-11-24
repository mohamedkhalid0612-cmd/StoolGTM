/**
 * AC09: Suppressed domain (US05). PRD v2.2 §13.10.   Plan: T-M2-A07.   Requirements: FR-SUP-1/2.
 * Given S11 shop.marigold.example and suppression entry marigold.example (subdomains match): SUPPRESSED at the gate,
 * 0 pages fetched, Draft and Export hidden, API attempts answer 409.   Log event: SUPPRESSED_BLOCKED.
 *
 * Gate half (live now): SUPPRESSED at import, subdomain match, no false match on a look-alike domain, email entries.
 * Research half: live since M3 (POST /api/companies/[id]/research). Draft / export half: BLOCKED (M5). Written, skipped, never passed.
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
 *   "AC09 BLOCKED: needs M3 or M5 - draft and export attempts answer 409"                    FR-SUP-2
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticLeads } from "../fixtures";
import { toCsv, generatedRow } from "../support/csv";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { dbRuns, pollUntilEnded, saveIcp, startAndGetRunId, startResearch } from "../support/m3";
import { expectApiError } from "../support/assertions";
import {
  BLOCKED_M3_M5,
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

describe("AC09: draft and export refusals (BLOCKED)", () => {
  // M5 suite owner: draft and export routes answer 409 for a SUPPRESSED company and the UI hides the Draft and Export buttons.
  it.skip(`AC09 ${BLOCKED_M3_M5} - draft and export attempts answer 409`, () => {
    expect.fail("not implemented until the draft and export routes exist");
  });
});
