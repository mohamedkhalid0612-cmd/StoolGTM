/**
 * AC10: New suppression of a researched company (US05). PRD v2.2 §13.10.   Plan: T-M2-A08.   Requirements: FR-SUP-3.
 * Given S01 imported (with an un-exported draft in M5) and an admin who adds northwind.example to the suppression list:
 * the company moves to SUPPRESSED, the draft is voided and queued runs are cancelled.   Log: SUPPRESSION_ADDED, DRAFT_VOIDED.
 *
 * Gate half (live now): the company moves to SUPPRESSED, the count is reported, SUPPRESSION_ADDED is audited, only admins
 * may change the list, removal is audited. Draft voiding and run cancellation: BLOCKED (M5 / M3). Written, skipped, never passed.
 *
 * Test name -> requirement / test ID
 *   "AC10: adding northwind.example suppresses the S01 company and reports it"   AC10  FR-SUP-3  T-M2-A08
 *   "AC10: SUPPRESSION_ADDED is audited"                                          AC10  T-M2-A08
 *   "AC10: a researcher cannot change the suppression list (403)"                 AC10  FR-ORG-2  T-M2-A08
 *   "AC10: removing the entry is 204 and SUPPRESSION_REMOVED is audited"          AC10  T-M2-A08
 *   "AC10 BLOCKED: needs M3 or M5 - the un-exported draft is voided"              FR-SUP-3  T-M2-A08
 *   "AC10 BLOCKED: needs M3 or M5 - queued runs are cancelled"                    FR-SUP-3  T-M2-A08
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticLeads } from "../fixtures";
import { toCsv } from "../support/csv";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { BLOCKED_M3_M5, addUser, getCompany, importAndLoad, makeWorkspace, readList, rowAt, uploadList, type Workspace } from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import type { ListUploadResult } from "../../lib/contracts/company";
import type { TestClient } from "../support/supabase";

const skip = skipReason(true);
announceSkip("AC10", skip);

describe.skipIf(!!skip)("AC10: suppressing a company that is already in the workspace", () => {
  let h: Harness;
  let ws: Workspace;
  let researcher: TestClient;
  let companyId: string;
  let result: ListUploadResult;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac10");
    researcher = await addUser(h, ws.org, ["researcher"]);
    const s01 = syntheticLeads().find((r) => r.record_id === "S01")!;
    const { detail } = await importAndLoad(ws.admin, toCsv([s01]));
    companyId = rowAt(detail, 1).company_id!;
    result = await uploadList(ws.admin, "suppression", ["northwind.example"], { reason: "opted out" });
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC10: adding northwind.example suppresses the S01 company and reports it", async () => {
    expect(result.added).toBe(1);
    expect(result.companies_suppressed).toBe(1);
    expect((await getCompany(ws.admin, companyId)).status).toBe("SUPPRESSED");
  });

  it("AC10: SUPPRESSION_ADDED is audited", async () => {
    const events = await h.auditEvents(ws.org.id, "SUPPRESSION_ADDED");
    expect(events.length).toBeGreaterThanOrEqual(1);
  });

  it("AC10: a researcher cannot change the suppression list (403)", async () => {
    const res = await researcher.app("POST", "/api/lists/suppression", { values: ["other.example"] });
    expectApiError(res, 403, "FORBIDDEN");
    const entries = await readList(researcher, "suppression");
    expect(entries.map((e) => e.value)).toEqual(["northwind.example"]);
  });

  it("AC10: removing the entry is 204 and SUPPRESSION_REMOVED is audited", async () => {
    const entry = (await readList(ws.admin, "suppression")).find((e) => e.value === "northwind.example")!;
    const res = await ws.admin.app("DELETE", `/api/lists/suppression/${entry.id}`);
    expect(res.status).toBe(204);
    expect((await readList(ws.admin, "suppression")).some((e) => e.value === "northwind.example")).toBe(false);
    expect((await h.auditEvents(ws.org.id, "SUPPRESSION_REMOVED")).length).toBeGreaterThanOrEqual(1);
  });
});

describe("AC10: draft voiding and run cancellation (BLOCKED)", () => {
  // M5 suite owner: seed an un-exported draft for S01, add the suppression, expect draft state VOIDED and DRAFT_VOIDED audited.
  it.skip(`AC10 ${BLOCKED_M3_M5} - the un-exported draft is voided`, () => {
    expect.fail("not implemented until drafts exist (M5)");
  });
  // M3 suite owner: queue a run for S01, add the suppression, expect the run CANCELLED.
  it.skip(`AC10 ${BLOCKED_M3_M5} - queued runs are cancelled`, () => {
    expect.fail("not implemented until the run queue exists (M3)");
  });
});
