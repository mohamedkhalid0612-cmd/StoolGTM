/**
 * AC04: Import without attestation (US02). PRD v2.2 §13.10.   Plan: T-M2-A02.   Requirements: FR-IMP-4.
 * Given attestation not ticked: the API answers 400 and nothing is imported. (Upload disabled in the UI: WS-FE.)
 * Log event: IMPORT_REFUSED_NO_ATTESTATION.
 *
 * Test name -> requirement / test ID
 *   "AC04: POST /api/imports without `attested` is 400 and imports nothing"       AC04  FR-IMP-4  T-M2-A02
 *   "AC04: attested false, a string, 1 or null is refused with 400"               AC04  FR-IMP-4  T-M2-A02
 *   "AC04: POST /api/companies without attestation is 400 and creates nothing"    AC04  FR-IMP-4  T-M2-A02
 *   "AC04: refusals leave no import job, rows or companies in the database"       AC04  FR-IMP-4  T-M2-A02
 *   "AC04: with attestation the same file is accepted (control)"                  AC04  T-M2-A02
 *   "AC04 offline: the contract refuses a missing or non-true attestation"        AC04  FR-IMP-4  (always runs)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CreateImportInput } from "../../lib/contracts/company";
import { toCsv, generatedRows } from "../support/csv";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { dbCompanies, importCsv, makeWorkspace, parseSummary, type Workspace } from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";

const csv = toCsv(generatedRows(3, "ac04"));
const skip = skipReason(true);
announceSkip("AC04", skip);

describe("AC04 offline: attestation is part of the contract", () => {
  it("AC04 offline: the contract refuses a missing or non-true attestation", () => {
    expect(CreateImportInput.safeParse({ file_name: "a.csv", csv }).success).toBe(false);
    for (const attested of [false, "true", 1, null]) expect(CreateImportInput.safeParse({ file_name: "a.csv", csv, attested }).success, String(attested)).toBe(false);
    expect(CreateImportInput.safeParse({ file_name: "a.csv", csv, attested: true }).success).toBe(true);
  });
});

describe.skipIf(!!skip)("AC04: import without attestation", () => {
  let h: Harness;
  let ws: Workspace;
  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac04");
  }, 120_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC04: POST /api/imports without `attested` is 400 and imports nothing", async () => {
    const res = await importCsv(ws.admin, csv, { attested: null });
    expectApiError(res, 400, "VALIDATION_FAILED");
  });

  it("AC04: attested false, a string, 1 or null is refused with 400", async () => {
    for (const attested of [false, "true", 1]) {
      const res = await ws.admin.app("POST", "/api/imports", { file_name: "a.csv", csv, attested });
      expectApiError(res, 400, "VALIDATION_FAILED");
    }
    const res = await ws.admin.app("POST", "/api/imports", { file_name: "a.csv", csv, attested: null });
    expectApiError(res, 400, "VALIDATION_FAILED");
  });

  it("AC04: POST /api/companies without attestation is 400 and creates nothing", async () => {
    const res = await ws.admin.app("POST", "/api/companies", {
      company_name: "No Attest Ltd",
      domain: "noattest.example",
      country: "GB",
      source_of_record: "Manual research",
      collected_on: "2026-10-01",
    });
    expectApiError(res, 400, "VALIDATION_FAILED");
  });

  it("AC04: refusals leave no import job, rows or companies in the database", async () => {
    const jobs = await h.readAdmin("import_jobs", `select=id&org_id=eq.${ws.org.id}`);
    const rows = await h.readAdmin("import_rows", `select=row_number&org_id=eq.${ws.org.id}`);
    expect(jobs).toEqual([]);
    expect(rows).toEqual([]);
    expect(await dbCompanies(h, ws.org.id)).toEqual([]);
  });

  it("AC04: with attestation the same file is accepted (control)", async () => {
    const summary = parseSummary(await importCsv(ws.admin, csv));
    expect(summary.counts.accepted).toBe(3);
  });
});
