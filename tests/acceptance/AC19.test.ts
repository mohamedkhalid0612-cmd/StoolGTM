/**
 * AC19: Free-mail sole trader (US10). PRD v2.2 §13.10.   Plan: T-M2-A09.   Requirements: FR-REC (personal-data risk hold), FR-SUP-4.
 * Given S13 (Sam Patel Trading, free-mail contact, "Sole trader"): ON_HOLD with reason PERSONAL_DATA_RISK;
 * no research until released.   Log event: PERSONAL_DATA_FLAG.
 *
 * Also covers the other holds of M2 (manual hold and release, unknown region) and, since M3, research refused while held.
 *
 * Test name -> requirement / test ID
 *   "AC19: S13 is ON_HOLD (PERSONAL_DATA_RISK) with a free-mail flag"              AC19  T-M2-A09
 *   "AC19: the company detail shows the hold reason"                                AC19  T-M2-A09
 *   "AC19: a hold is not a rejection (the company and the contact are kept)"        AC19  T-M2-A09
 *   "AC19: an admin can place and release a manual hold; both are audited"          FR-SUP-4  T-M2-A09
 *   "AC19: a researcher cannot place a hold (403)"                                  FR-ORG-2  T-M2-A09
 *   "AC19: an unknown region is held with REGION_RULES_UNKNOWN"                     FR-REC  (assumes JP is not a known region in M2)
 *   "AC19 research: a held company (S13) is refused with 409 and 0 runs"            AC19  (M3)
 *   "AC19 research: the refusal is audited (RESEARCH_REFUSED_BLOCKED)"             AC19  (M3)
 *   "AC19 research: after the hold is released research starts and ends"           AC19  (M3)
 *   "AC19 research: placing a hold cancels a queued run"                           FR-SUP-3  (M3)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticLeads } from "../fixtures";
import { toCsv } from "../support/csv";
import { expectApiError, expectOk } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { addCompanyWithDomain, dbRuns, pollUntilEnded, saveIcp, startAndGetRunId, startResearch } from "../support/m3";
import {
  addManualCompany,
  addUser,
  ensureFreemailDomain,
  getCompany,
  importAndLoad,
  makeWorkspace,
  rowAt,
  type Workspace,
} from "../support/m2";
import { CompanyDetail, type ImportDetail } from "../../lib/contracts/company";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const skip = skipReason(true);
announceSkip("AC19", skip);

describe.skipIf(!!skip)("AC19: personal-data-risk hold and manual holds", () => {
  let h: Harness;
  let ws: Workspace;
  let researcher: TestClient;
  let reviewer: TestClient;
  let detail: ImportDetail;
  let s13Id: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac19");
    researcher = await addUser(h, ws.org, ["researcher"]);
    reviewer = await addUser(h, ws.org, ["reviewer"]);
    await ensureFreemailDomain(h);
    await saveIcp(ws.admin);
    const s13 = syntheticLeads().find((r) => r.record_id === "S13")!;
    ({ detail } = await importAndLoad(ws.admin, toCsv([s13])));
    s13Id = rowAt(detail, 1).company_id!;
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC19: S13 is ON_HOLD (PERSONAL_DATA_RISK) with a free-mail flag", () => {
    const row = rowAt(detail, 1);
    expect(row.result).toBe("ON_HOLD");
    expect(row.flags).toContain("EMAIL_FREEMAIL");
    expect(row.flags).toContain("SOLE_TRADER_NOTE");
  });

  it("AC19: the company detail shows the hold reason", async () => {
    const c = await getCompany(ws.admin, s13Id);
    expect(c.status).toBe("ON_HOLD");
    expect(c.hold_reason).toBe("PERSONAL_DATA_RISK");
  });

  it("AC19: a hold is not a rejection (the company and the contact are kept)", async () => {
    const c = await getCompany(ws.admin, s13Id);
    expect(c.name).toBe("Sam Patel Trading");
    expect(c.contacts.some((x) => x.email === "sam.patel@freemail.example" && x.email_status === "FREEMAIL")).toBe(true);
  });

  it("AC19: an admin can place and release a manual hold; both are audited", async () => {
    const { result } = await addManualCompany(ws.admin, { company_name: "Manual Hold Ltd", domain: "manualhold.example", country: "GB" });
    const id = result.company_id!;
    const placed = await reviewer.app("POST", `/api/companies/${id}/hold`, { note: "check with legal" });
    expectOk(placed);
    const held = CompanyDetail.parse(placed.json);
    expect(held.status).toBe("ON_HOLD");
    expect(held.hold_reason).toBe("MANUAL");
    const released = await ws.admin.app("DELETE", `/api/companies/${id}/hold`);
    expectOk(released);
    const after = CompanyDetail.parse(released.json);
    expect(after.status).not.toBe("ON_HOLD");
    expect(after.hold_reason).toBeNull();
    expect((await h.auditEvents(ws.org.id, "HOLD_PLACED")).length).toBeGreaterThanOrEqual(1);
    expect((await h.auditEvents(ws.org.id, "HOLD_RELEASED")).length).toBeGreaterThanOrEqual(1);
  });

  it("AC19: a researcher cannot place a hold (403)", async () => {
    const res = await researcher.app("POST", `/api/companies/${s13Id}/hold`, { note: "nope" });
    expectApiError(res, 403, "FORBIDDEN");
  });

  it("AC19: an unknown region is held with REGION_RULES_UNKNOWN", async () => {
    const { result } = await addManualCompany(ws.admin, { company_name: "Tokyo Trading KK", domain: "tokyotrading.example", country: "JP" });
    expect(result.result).toBe("ON_HOLD");
    const c = await getCompany(ws.admin, result.company_id!);
    expect(c.hold_reason).toBe("REGION_RULES_UNKNOWN");
  });
  it("AC19 research: a held company (S13) is refused with 409 and 0 runs", async () => {
    expectApiError(await startResearch(ws.admin, s13Id), 409, "CONFLICT");
    expect(await dbRuns(h, ws.org.id, s13Id), "nothing was queued, so no page can be fetched").toEqual([]);
    expect((await getCompany(ws.admin, s13Id)).status).toBe("ON_HOLD");
  });

  it("AC19 research: the refusal is audited (RESEARCH_REFUSED_BLOCKED)", async () => {
    expect((await h.auditEvents(ws.org.id, "RESEARCH_REFUSED_BLOCKED")).length).toBeGreaterThanOrEqual(1);
  });

  it("AC19 research: after the hold is released research starts and ends", async () => {
    const id = await addCompanyWithDomain(ws.admin, "northwind.example", "Held Then Released Ltd");
    expectOk(await ws.admin.app("POST", `/api/companies/${id}/hold`, { note: "check first" }));
    expectApiError(await startResearch(ws.admin, id), 409, "CONFLICT");
    expect(await dbRuns(h, ws.org.id, id)).toEqual([]);
    expectOk(await ws.admin.app("DELETE", `/api/companies/${id}/hold`));
    const run = await pollUntilEnded(ws.admin, await startAndGetRunId(ws.admin, id));
    expect(run.status).toBe("RESEARCHED");
  }, 120_000);

  it("AC19 research: placing a hold cancels a queued run", async () => {
    const id = await addCompanyWithDomain(ws.admin, "norobots.example", "Queued Then Held Ltd");
    const seeded = await h.seed<{ id: string }>("research_runs", { org_id: ws.org.id, company_id: id, status: "QUEUED" });
    expectOk(await ws.admin.app("POST", `/api/companies/${id}/hold`, { note: "legal asked to wait" }));
    const runs = await dbRuns(h, ws.org.id, id);
    expect(runs.find((r) => r.id === seeded.id)?.status).toBe("CANCELLED");
  });
});

