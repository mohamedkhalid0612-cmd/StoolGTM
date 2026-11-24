/**
 * AC19: Free-mail sole trader (US10). PRD v2.2 §13.10.   Plan: T-M2-A09.   Requirements: FR-REC (personal-data risk hold), FR-SUP-4.
 * Given S13 (Sam Patel Trading, free-mail contact, "Sole trader"): ON_HOLD with reason PERSONAL_DATA_RISK;
 * no research until released.   Log event: PERSONAL_DATA_FLAG.
 *
 * Also covers the other holds of M2 (manual hold and release, unknown region). Research-blocked-while-held: BLOCKED (M3).
 *
 * Test name -> requirement / test ID
 *   "AC19: S13 is ON_HOLD (PERSONAL_DATA_RISK) with a free-mail flag"              AC19  T-M2-A09
 *   "AC19: the company detail shows the hold reason"                                AC19  T-M2-A09
 *   "AC19: a hold is not a rejection (the company and the contact are kept)"        AC19  T-M2-A09
 *   "AC19: an admin can place and release a manual hold; both are audited"          FR-SUP-4  T-M2-A09
 *   "AC19: a researcher cannot place a hold (403)"                                  FR-ORG-2  T-M2-A09
 *   "AC19: an unknown region is held with REGION_RULES_UNKNOWN"                     FR-REC  (assumes JP is not a known region in M2)
 *   "AC19 BLOCKED: needs M3 or M5 - no research starts for a held company until it is released"   AC19
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticLeads } from "../fixtures";
import { toCsv } from "../support/csv";
import { expectApiError, expectOk } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import {
  BLOCKED_M3_M5,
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
});

describe("AC19: research while held (BLOCKED)", () => {
  // M3 suite owner: start research for the held S13 company -> refused; after DELETE /hold it can start.
  it.skip(`AC19 ${BLOCKED_M3_M5} - no research starts for a held company until it is released`, () => {
    expect.fail("not implemented until the research-start route exists");
  });
});
