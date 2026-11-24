/**
 * AC05: Missing data (US03). PRD v2.2 §13.10.   Plan: T-M2-A03.   Requirements: FR-IMP-1/3.
 * Given X1 (S18 Nodomain Ltd, no domain): the row is REJECTED_INVALID ("domain missing"); the other rows import.
 * Log event: IMPORT_ROW_REJECTED (not an M2 audit action; not asserted here).
 *
 * Test name -> requirement / test ID
 *   "AC05: X1 is REJECTED_INVALID with 'domain missing' and the other rows import"   AC05  T-M2-A03
 *   "AC05: the rejected row creates no company"                                       AC05  T-M2-A03
 *   "AC05: the summary counts one invalid row"                                        AC05  T-M2-A03
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXTURE_X, extraRows, syntheticLeads } from "../fixtures";
import { toCsv } from "../support/csv";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { dbCompanies, importAndLoad, makeWorkspace, rowAt, type Workspace } from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import type { ImportDetail, ImportSummary } from "../../lib/contracts/company";

const skip = skipReason(true);
announceSkip("AC05", skip);

describe.skipIf(!!skip)("AC05: missing domain", () => {
  let h: Harness;
  let ws: Workspace;
  let summary: ImportSummary;
  let detail: ImportDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac05");
    const x1 = extraRows()[FIXTURE_X.X1];
    const good = syntheticLeads().filter((r) => ["S08", "S09"].includes(r.record_id));
    ({ summary, detail } = await importAndLoad(ws.admin, toCsv([good[0], x1, good[1]])));
  }, 120_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC05: X1 is REJECTED_INVALID with 'domain missing' and the other rows import", () => {
    expect(rowAt(detail, 2).result).toBe("REJECTED_INVALID");
    expect(rowAt(detail, 2).reason).toMatch(/domain missing/i);
    expect(rowAt(detail, 1).result).toBe("ACCEPTED");
    expect(rowAt(detail, 3).result).toBe("ACCEPTED");
  });

  it("AC05: the rejected row creates no company", async () => {
    const names = (await dbCompanies(h, ws.org.id)).map((c) => c.name).sort();
    expect(names).toEqual(["Ironclad Storage LLC", "Quietpine Traders Ltd"]);
    expect(rowAt(detail, 2).company_id).toBeUndefined();
  });

  it("AC05: the summary counts one invalid row", () => {
    expect(summary.counts).toMatchObject({ total: 3, accepted: 2, rejected_invalid: 1, duplicate: 0 });
  });
});
