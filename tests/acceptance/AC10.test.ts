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
 *   "AC10 queued: a QUEUED run is CANCELLED when its company is suppressed"       FR-SUP-3  T-M2-A08  (M3)
 *   "AC10 queued: a start is refused after the suppression, with 0 pages"          FR-SUP-2/3  (M3)
 *   "AC10 queued: a finished run is not changed by a later suppression"            FR-SUP-3  (M3)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticLeads } from "../fixtures";
import { toCsv } from "../support/csv";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { dbRuns, pollUntilEnded, saveIcp, startAndGetRunId, startResearch } from "../support/m3";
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
});

describe.skipIf(!!skip)("AC10 queued: suppression cancels queued runs (FR-SUP-3)", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string;
  let queuedRunId: string;
  let finishedRunId: string;
  let finishedCompanyId: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac10q");
    await saveIcp(ws.admin);
    const s01 = syntheticLeads().find((r) => r.record_id === "S01")!;
    const { detail } = await importAndLoad(ws.admin, toCsv([s01]));
    companyId = rowAt(detail, 1).company_id!;
    // A run that stays QUEUED (the executor is fast, so the queued state is seeded directly with the secret key; nothing dispatches it).
    const seeded = await h.seed<{ id: string }>("research_runs", { org_id: ws.org.id, company_id: companyId, status: "QUEUED" });
    queuedRunId = seeded.id;
    // A company whose run already finished before the suppression (the other company is on a different domain).
    const other = { ...s01, record_id: "S01b", company_name: "Blocked Finished Ltd", domain: "blocked.example" };
    const o = await importAndLoad(ws.admin, toCsv([other]));
    finishedCompanyId = rowAt(o.detail, 1).company_id!;
    finishedRunId = await startAndGetRunId(ws.admin, finishedCompanyId);
    await pollUntilEnded(ws.admin, finishedRunId);
    await uploadList(ws.admin, "suppression", ["northwind.example", "blocked.example"], { reason: "opted out" });
  }, 240_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC10 queued: a QUEUED run is CANCELLED when its company is suppressed", async () => {
    const runs = await dbRuns(h, ws.org.id, companyId);
    expect(runs.map((r) => r.id)).toEqual([queuedRunId]);
    expect(runs[0].status).toBe("CANCELLED");
    expect(runs[0].pages_fetched).toBe(0);
    expect((await getCompany(ws.admin, companyId)).status).toBe("SUPPRESSED");
  });

  it("AC10 queued: a start is refused after the suppression, with 0 pages", async () => {
    expectApiError(await startResearch(ws.admin, companyId), 409, "CONFLICT");
    expect(await dbRuns(h, ws.org.id, companyId), "still only the cancelled run").toHaveLength(1);
  });

  it("AC10 queued: a finished run is not changed by a later suppression", async () => {
    const runs = await dbRuns(h, ws.org.id, finishedCompanyId);
    expect(runs.find((r) => r.id === finishedRunId)?.status, "RESTRICTED stays RESTRICTED (history is not rewritten)").toBe("RESTRICTED");
    expect((await getCompany(ws.admin, finishedCompanyId)).status).toBe("SUPPRESSED");
  });
});
