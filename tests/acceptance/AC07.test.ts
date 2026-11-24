/**
 * AC07: Duplicate against the workspace (US04). PRD v2.2 §13.10.   Plan: T-M2-A05.   Requirements: FR-DUP-1/2.
 * Given S06 (https://www.harborsupply.example/) and Harbor Supply already in the workspace: the domain normalizes to
 * harborsupply.example and the row is DUPLICATE.   Log event: DUPLICATE_DETECTED (not an M2 audit action; not asserted).
 *
 * Test name -> requirement / test ID
 *   "AC07: S06 normalizes to harborsupply.example and is DUPLICATE"        AC07  T-M2-A05
 *   "AC07: the workspace keeps exactly one Harbor Supply company"           AC07  FR-DUP-1  T-M2-A05
 *   "AC07: the existing company is unchanged (name, status)"                AC07  T-M2-A05
 *   "AC07: manual entry of the same domain is a DUPLICATE too (FR-IMP-2)"   AC07  FR-IMP-2  T-M2-A05
 *   "T-M2-02: HTTPS://WWW.Northwind.Example/about/ is stored as northwind.example"   FR-DUP-1  T-M2-02
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticLeads } from "../fixtures";
import { toCsv } from "../support/csv";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { addHarborSupply, addManualCompany, dbCompanies, getCompany, importAndLoad, makeWorkspace, rowAt, type Workspace } from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import type { ImportDetail } from "../../lib/contracts/company";

const skip = skipReason(true);
announceSkip("AC07", skip);

describe.skipIf(!!skip)("AC07: duplicate of a company already in the workspace", () => {
  let h: Harness;
  let ws: Workspace;
  let existingId: string;
  let detail: ImportDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac07");
    existingId = await addHarborSupply(ws.admin);
    const s06 = syntheticLeads().find((r) => r.record_id === "S06")!;
    ({ detail } = await importAndLoad(ws.admin, toCsv([s06])));
  }, 120_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC07: S06 normalizes to harborsupply.example and is DUPLICATE", () => {
    const row = rowAt(detail, 1);
    expect(row.result).toBe("DUPLICATE");
    expect(row.reason).toMatch(/harborsupply\.example/i);
  });

  it("AC07: the workspace keeps exactly one Harbor Supply company", async () => {
    const rows = await dbCompanies(h, ws.org.id);
    expect(rows.filter((c) => c.domain_normalized === "harborsupply.example")).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });

  it("AC07: the existing company is unchanged (name, status)", async () => {
    const c = await getCompany(ws.admin, existingId);
    expect(c.name).toBe("Harbor Supply Co");
    expect(c.domain).toBe("harborsupply.example");
    expect(c.status).toBe("IMPORTED");
  });

  it("AC07: manual entry of the same domain is a DUPLICATE too (FR-IMP-2)", async () => {
    const { result } = await addManualCompany(ws.admin, { company_name: "Harbor Supply Again", domain: "WWW.HarborSupply.Example" });
    expect(result.result).toBe("DUPLICATE");
  });

  it("T-M2-02: HTTPS://WWW.Northwind.Example/about/ is stored as northwind.example", async () => {
    const { result } = await addManualCompany(ws.admin, { company_name: "Northwind Logistics Ltd", domain: "HTTPS://WWW.Northwind.Example/about/", country: "GB" });
    expect(result.result).toBe("ACCEPTED");
    const c = await getCompany(ws.admin, result.company_id!);
    expect(c.domain).toBe("northwind.example");
  });
});
