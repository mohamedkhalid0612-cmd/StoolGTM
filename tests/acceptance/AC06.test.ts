/**
 * AC06: Duplicate within one file (US04). PRD v2.2 §13.10.   Plan: T-M2-A04.   Requirements: FR-DUP-1/2.
 * Given S04 and S05 (same company, same domain) in one file: S05 is not created and is linked to S04.
 * Log event: DUPLICATE_DETECTED (not an M2 audit action; not asserted here).
 *
 * Test name -> requirement / test ID
 *   "AC06: S05 is DUPLICATE of S04 and S04 is accepted"       AC06  T-M2-A04
 *   "AC06: only one company exists for bluefin.example"        AC06  FR-DUP-1  T-M2-A04
 *   "AC06: S05 points at S04 (company id or reason)"           AC06  T-M2-A04
 *   "AC06: a same-domain row with different spelling is still a duplicate (www, scheme, case)"   FR-DUP-1  T-M2-A04
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticLeads } from "../fixtures";
import { toCsv } from "../support/csv";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { dbCompanies, importAndLoad, makeWorkspace, rowAt, type Workspace } from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import type { ImportDetail } from "../../lib/contracts/company";

const skip = skipReason(true);
announceSkip("AC06", skip);

describe.skipIf(!!skip)("AC06: duplicate inside one file", () => {
  let h: Harness;
  let ws: Workspace;
  let detail: ImportDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac06");
    const rows = syntheticLeads().filter((r) => ["S04", "S05"].includes(r.record_id));
    const spelled = { ...rows[1], record_id: "S05b", domain: "HTTPS://WWW.Bluefin.Example/about/" };
    ({ detail } = await importAndLoad(ws.admin, toCsv([rows[0], rows[1], spelled])));
  }, 120_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC06: S05 is DUPLICATE of S04 and S04 is accepted", () => {
    expect(rowAt(detail, 1).result).toBe("ACCEPTED");
    expect(rowAt(detail, 2).result).toBe("DUPLICATE");
  });

  it("AC06: only one company exists for bluefin.example", async () => {
    const rows = await dbCompanies(h, ws.org.id);
    expect(rows.filter((c) => c.domain_normalized === "bluefin.example")).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });

  it("AC06: S05 points at S04 (company id or reason)", () => {
    const s04 = rowAt(detail, 1);
    const s05 = rowAt(detail, 2);
    const linked = (s05.company_id !== undefined && s05.company_id === s04.company_id) || /bluefin\.example/i.test(s05.reason ?? "");
    expect(linked, `S05 row: ${JSON.stringify(s05)}`).toBe(true);
  });

  it("AC06: a same-domain row with different spelling is still a duplicate (www, scheme, case)", () => {
    expect(rowAt(detail, 3).result).toBe("DUPLICATE");
  });
});
