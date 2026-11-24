/**
 * AC31: Cross-organization import (US14). PRD v2.2 §13.10.   Plan: T-M2-A12.   Requirements: NFR-SEC-2, FR-ORG.
 * Given X6: Org A holds Northwind (suppressed, with findings and a suppression list), U_B (Org B) uploads a CSV containing
 * northwind.example: a NEW Org B record is created; Org A's record, findings and suppression list are neither visible
 * nor affected.   Log event: IMPORT_COMPLETED (Org B only).
 *
 * Test name -> requirement / test ID
 *   "AC31: Org B's import creates a NEW Org B company (not suppressed, not Org A's)"      AC31  T-M2-A12
 *   "AC31: Org B sees only its own company and an empty suppression list"                  AC31  NFR-SEC-2  T-M2-A12
 *   "AC31: Org A's company, id, status, findings and suppression list are unchanged"       AC31  T-M2-A12
 *   "AC31: Org A's ids answer 404 for Org B (company, import), same as a non-existent id"  AC31  NFR-SEC-2  T-M2-A12
 *   "AC31: Org B's Data API reads return none of Org A's rows"                             AC31  NFR-SEC-2  T-M2-A12
 *   "AC31: Org B's own suppression does not touch Org A"                                   AC31  FR-SUP-3  T-M2-A12
 *   "AC31: IMPORT_COMPLETED is audited for Org B only"                                     AC31  T-M2-A12
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticLeads } from "../fixtures";
import { toCsv } from "../support/csv";
import { bodyLeaks, expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import {
  NO_SUCH_ID,
  allCompanies,
  dbCompanies,
  getCompany,
  importAndLoad,
  makeWorkspace,
  readList,
  rowAt,
  uploadList,
  type Workspace,
} from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import type { ImportDetail } from "../../lib/contracts/company";

const skip = skipReason(true);
announceSkip("AC31", skip);

describe.skipIf(!!skip)("AC31: Org B imports a domain Org A already holds and suppresses", () => {
  let h: Harness;
  let a: Workspace;
  let b: Workspace;
  let aDetail: ImportDetail;
  let bDetail: ImportDetail;
  let aCompanyId: string;
  let bCompanyId: string;
  let aImportId: string;
  let aBefore: { status: string; name: string; domain: string };
  let aAuditCompletedBefore: number;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    a = await makeWorkspace(h, "ac31a");
    b = await makeWorkspace(h, "ac31b");
    const s01 = syntheticLeads().find((r) => r.record_id === "S01")!;

    // Org A: Northwind imported, then suppressed, with a research run and a finding of its own.
    ({ detail: aDetail } = await importAndLoad(a.admin, toCsv([s01])));
    aImportId = aDetail.id;
    aCompanyId = rowAt(aDetail, 1).company_id!;
    await uploadList(a.admin, "suppression", ["northwind.example"], { reason: "opted out" });
    const run = await h.seed<{ id: string }>("research_runs", { org_id: a.org.id, company_id: aCompanyId, status: "RESEARCHED", pages_fetched: 2 });
    await h.seed("findings", { org_id: a.org.id, company_id: aCompanyId, run_id: run.id, claim: "Northwind opened a second depot (org A only)", label: "USER_SUPPLIED" });
    const c = await getCompany(a.admin, aCompanyId);
    aBefore = { status: c.status, name: c.name, domain: c.domain };
    aAuditCompletedBefore = (await h.auditEvents(a.org.id, "IMPORT_COMPLETED")).length;

    // Org B: the same domain arrives in B's own file.
    ({ detail: bDetail } = await importAndLoad(b.admin, toCsv([s01]), { fileName: "org-b.csv" }));
    bCompanyId = rowAt(bDetail, 1).company_id!;
  }, 240_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC31: Org B's import creates a NEW Org B company (not suppressed, not Org A's)", async () => {
    expect(aBefore.status).toBe("SUPPRESSED");
    expect(rowAt(bDetail, 1).result).toBe("ACCEPTED");
    expect(bCompanyId).toBeTruthy();
    expect(bCompanyId).not.toBe(aCompanyId);
    const c = await getCompany(b.admin, bCompanyId);
    expect(c.status).toBe("IMPORTED");
    const dbRows = await dbCompanies(h, b.org.id);
    expect(dbRows.map((r) => r.id)).toEqual([bCompanyId]);
  });

  it("AC31: Org B sees only its own company and an empty suppression list", async () => {
    const list = await allCompanies(b.admin);
    expect(list.map((x) => x.id)).toEqual([bCompanyId]);
    expect(await readList(b.admin, "suppression")).toEqual([]);
  });

  it("AC31: Org A's company, id, status, findings and suppression list are unchanged", async () => {
    const c = await getCompany(a.admin, aCompanyId);
    expect({ status: c.status, name: c.name, domain: c.domain }).toEqual(aBefore);
    expect((await allCompanies(a.admin)).map((x) => x.id)).toEqual([aCompanyId]);
    const findings = await h.readAdmin("findings", `select=id,claim&org_id=eq.${a.org.id}`);
    expect(findings).toHaveLength(1);
    expect((await readList(a.admin, "suppression")).map((e) => e.value)).toEqual(["northwind.example"]);
    expect(await h.readAdmin("findings", `select=id&org_id=eq.${b.org.id}`)).toEqual([]);
  });

  it("AC31: Org A's ids answer 404 for Org B (company, import), same as a non-existent id", async () => {
    const baselineCompany = await b.admin.app("GET", `/api/companies/${NO_SUCH_ID}`);
    expectCrossOrgDenied(await b.admin.app("GET", `/api/companies/${aCompanyId}`), baselineCompany);
    const baselineImport = await b.admin.app("GET", `/api/imports/${NO_SUCH_ID}`);
    expectCrossOrgDenied(await b.admin.app("GET", `/api/imports/${aImportId}`), baselineImport);
    const holdAttempt = await b.admin.app("POST", `/api/companies/${aCompanyId}/hold`, { note: "x" });
    expectCrossOrgDenied(holdAttempt);
    expect((await getCompany(a.admin, aCompanyId)).status, "a failed hold attempt changed nothing").toBe("SUPPRESSED");
  });

  it("AC31: Org B's Data API reads return none of Org A's rows", async () => {
    for (const table of ["companies", "findings", "suppression_entries", "import_jobs", "import_rows", "research_runs"]) {
      const res = await b.admin.rest("GET", `/${table}?select=*&org_id=eq.${a.org.id}`);
      expect(res.status === 200 || res.status === 401 || res.status === 403, `${table}: HTTP ${res.status}`).toBe(true);
      if (res.status === 200) expect(res.json, table).toEqual([]);
      expect(bodyLeaks(res, [aCompanyId, "second depot", a.org.id])).toEqual([]);
    }
  });

  it("AC31: Org B's own suppression does not touch Org A", async () => {
    const r = await uploadList(b.admin, "suppression", ["northwind.example"], { reason: "B's own list" });
    expect(r.companies_suppressed, "B's own company is suppressed").toBe(1);
    expect((await getCompany(b.admin, bCompanyId)).status).toBe("SUPPRESSED");
    expect((await readList(a.admin, "suppression")).map((e) => e.value)).toEqual(["northwind.example"]);
    expect((await getCompany(a.admin, aCompanyId)).status).toBe("SUPPRESSED");
    expect(await h.readAdmin("findings", `select=id&org_id=eq.${a.org.id}`)).toHaveLength(1);
  });

  it("AC31: IMPORT_COMPLETED is audited for Org B only", async () => {
    expect((await h.auditEvents(b.org.id, "IMPORT_COMPLETED")).length).toBe(1);
    expect((await h.auditEvents(a.org.id, "IMPORT_COMPLETED")).length, "Org A gained no import event").toBe(aAuditCompletedBefore);
  });
});
