/**
 * AC03: Import (US02). PRD v2.2 §13.10.   Plan: T-M2-A01.   Requirements: FR-IMP-1/3/4, FR-DUP-1, FR-SUP-1/2, FR-REC.
 * Given the 17-row synthetic file S01..S17 (first-party lists: suppression marigold.example, client crescent.example,
 * Harbor Supply already in the workspace, free-mail list with freemail.example), attestation ticked:
 * 11 accepted (incl. S03), 1 invalid (S02), 2 duplicates (S05, S06), 1 suppressed (S11), 1 existing client (S07), 1 held (S13).
 * Log event: IMPORT_COMPLETED with counts.
 *
 * Test name -> requirement / test ID
 *   "AC03: S01..S17 import gives 11 / 1 / 2 / 1 / 1 / 1"             AC03  T-M2-A01
 *   "AC03: every row carries the expected result (per record)"        AC03  T-M2-A01
 *   "AC03: the companies list shows the gate statuses"                AC03  T-M2-A01
 *   "AC03: IMPORT_ATTESTED and IMPORT_COMPLETED are audited"          AC03  FR-IMP-4  T-M2-A01
 *   "AC03: the import appears in GET /api/imports"                    AC03  T-M2-A01
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ImportList } from "../../lib/contracts/company";
import { AC03_COUNTS, AC03_EXPECTED, SYNTHETIC_RECORD_IDS, syntheticLeadsCsv } from "../fixtures";
import { expectOk } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import {
  addHarborSupply,
  allCompanies,
  detailsMention,
  ensureFreemailDomain,
  importAndLoad,
  loadFirstPartyLists,
  makeWorkspace,
  rowOfRecord,
  type Workspace,
} from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import type { ImportDetail, ImportSummary } from "../../lib/contracts/company";

const skip = skipReason(true);
announceSkip("AC03", skip);

describe.skipIf(!!skip)("AC03: import S01..S17", () => {
  let h: Harness;
  let ws: Workspace;
  let summary: ImportSummary;
  let detail: ImportDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac03");
    await ensureFreemailDomain(h);
    await loadFirstPartyLists(ws.admin);
    await addHarborSupply(ws.admin);
    ({ summary, detail } = await importAndLoad(ws.admin, syntheticLeadsCsv(), { fileName: "synthetic-leads.csv" }));
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC03: S01..S17 import gives 11 / 1 / 2 / 1 / 1 / 1", () => {
    expect(summary.status).toBe("completed");
    expect(summary.counts).toEqual(AC03_COUNTS);
    expect(summary.counts.accepted + summary.counts.rejected_invalid + summary.counts.duplicate + summary.counts.suppressed + summary.counts.blocked_existing_client + summary.counts.on_hold).toBe(summary.counts.total);
  });

  it("AC03: every row carries the expected result (per record)", () => {
    expect(detail.rows).toHaveLength(17);
    const expected: Record<string, string> = {};
    for (const id of AC03_EXPECTED.accepted) expected[id] = "ACCEPTED";
    for (const id of AC03_EXPECTED.rejected_invalid) expected[id] = "REJECTED_INVALID";
    for (const id of AC03_EXPECTED.duplicate) expected[id] = "DUPLICATE";
    for (const id of AC03_EXPECTED.suppressed) expected[id] = "SUPPRESSED";
    for (const id of AC03_EXPECTED.existing_client) expected[id] = "BLOCKED_EXISTING_CLIENT";
    for (const id of AC03_EXPECTED.on_hold) expected[id] = "ON_HOLD";
    for (const id of SYNTHETIC_RECORD_IDS) expect(rowOfRecord(detail, id).result, `${id}`).toBe(expected[id]);
    // Plain-English reasons for every non-accepted row (FR-IMP-3).
    for (const id of SYNTHETIC_RECORD_IDS) {
      const row = rowOfRecord(detail, id);
      if (row.result !== "ACCEPTED") expect(row.reason, `${id} needs a reason`).toBeTruthy();
    }
    expect(rowOfRecord(detail, "S02").reason).toMatch(/domain/i);
    expect(rowOfRecord(detail, "S06").reason).toMatch(/harborsupply\.example/i);
  });

  it("AC03: the companies list shows the gate statuses", async () => {
    const companies = await allCompanies(ws.admin);
    const by = (domain: string) => companies.find((c) => c.domain === domain);
    expect(by("marigold.example") ?? by("shop.marigold.example"), "S11 is stored (and blocked)").toBeTruthy();
    const s11 = by("shop.marigold.example") ?? by("marigold.example");
    expect(s11?.status).toBe("SUPPRESSED");
    expect(by("crescent.example")?.status).toBe("BLOCKED_EXISTING_CLIENT");
    expect(by("sampatel.example")?.status).toBe("ON_HOLD");
    expect(by("sampatel.example")?.hold_reason).toBe("PERSONAL_DATA_RISK");
    for (const d of ["northwind.example", "ghostworks.invalid", "bluefin.example", "ironclad.example", "pinecrest.example", "oakridge.example", "lumen.example", "falke.example", "vantage.example"]) {
      expect(by(d)?.status, d).toBe("IMPORTED");
    }
    // S02 (invalid) creates no company; S05 and S06 create no second company for the same domain.
    expect(companies.filter((c) => c.domain === "bluefin.example")).toHaveLength(1);
    expect(companies.filter((c) => c.domain === "harborsupply.example")).toHaveLength(1);
    expect(companies.some((c) => c.domain.includes("acme"))).toBe(false);
  });

  it("AC03: IMPORT_ATTESTED and IMPORT_COMPLETED are audited", async () => {
    const attested = await h.auditEvents(ws.org.id, "IMPORT_ATTESTED");
    expect(attested.length).toBeGreaterThanOrEqual(1);
    const completed = await h.auditEvents(ws.org.id, "IMPORT_COMPLETED");
    const mine = completed.find((e) => e.target_id === summary.id) ?? completed[completed.length - 1];
    expect(mine, "IMPORT_COMPLETED exists").toBeTruthy();
    expect(detailsMention(mine!.details, "accepted", 11)).toBe(true);
    expect(detailsMention(mine!.details, "total", 17)).toBe(true);
  });

  it("AC03: the import appears in GET /api/imports", async () => {
    const res = await ws.admin.app("GET", "/api/imports");
    expectOk(res);
    const list = ImportList.parse(res.json);
    expect(list.imports.some((i) => i.id === summary.id)).toBe(true);
  });
});
