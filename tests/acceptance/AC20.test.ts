/**
 * AC20: Bad email syntax (US10). PRD v2.2 §13.10.   Plan: T-M2-A10.   Requirements: FR-REC-1/3, NFR-PRIV-1.
 * Given X2 (S12 Pinecrest Logistics, contact ops@@pinecrest.example): the email is INVALID_SYNTAX and is NOT stored as a
 * contact; the company still imports.   Log event: CONTACT_INVALID (not an M2 audit action; not asserted here).
 *
 * Test name -> requirement / test ID
 *   "AC20: the company imports and the row is flagged EMAIL_INVALID_SYNTAX"      AC20  T-M2-A10
 *   "AC20: the bad email is not stored as a contact (API view)"                  AC20  FR-REC-3  T-M2-A10
 *   "AC20: the bad email is not stored anywhere in the database"                 AC20  FR-REC-3  T-M2-A10
 *   "AC20: manual entry with a bad email behaves the same way"                   AC20  FR-IMP-2  T-M2-A10
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXTURE_X, extraRows } from "../fixtures";
import { toCsv } from "../support/csv";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { addManualCompany, dbContacts, getCompany, importAndLoad, makeWorkspace, rowAt, type Workspace } from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import type { ImportDetail } from "../../lib/contracts/company";

const skip = skipReason(true);
announceSkip("AC20", skip);

describe.skipIf(!!skip)("AC20: invalid email syntax", () => {
  let h: Harness;
  let ws: Workspace;
  let detail: ImportDetail;
  let companyId: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac20");
    const x2 = extraRows()[FIXTURE_X.X2];
    expect(x2.contact_email).toBe("ops@@pinecrest.example");
    ({ detail } = await importAndLoad(ws.admin, toCsv([x2])));
    companyId = rowAt(detail, 1).company_id!;
  }, 120_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC20: the company imports and the row is flagged EMAIL_INVALID_SYNTAX", () => {
    const row = rowAt(detail, 1);
    expect(row.result).toBe("ACCEPTED");
    expect(row.flags).toContain("EMAIL_INVALID_SYNTAX");
    expect(companyId).toBeTruthy();
  });

  it("AC20: the bad email is not stored as a contact (API view)", async () => {
    const c = await getCompany(ws.admin, companyId);
    expect(c.status).toBe("IMPORTED");
    expect(c.contacts.some((x) => x.email?.includes("@@"))).toBe(false);
    expect(JSON.stringify(c)).not.toContain("ops@@pinecrest.example");
  });

  it("AC20: the bad email is not stored anywhere in the database", async () => {
    const rows = await dbContacts(h, ws.org.id, companyId);
    expect(rows.filter((r) => r.email !== null)).toEqual([]);
  });

  it("AC20: manual entry with a bad email behaves the same way", async () => {
    const { result } = await addManualCompany(ws.admin, { company_name: "Manual Bad Mail Ltd", domain: "manualbadmail.example", country: "GB", contact_role: "Ops", contact_email: "not-an-email" });
    expect(result.result).toBe("ACCEPTED");
    expect(result.flags).toContain("EMAIL_INVALID_SYNTAX");
    expect((await dbContacts(h, ws.org.id, result.company_id!)).filter((r) => r.email !== null)).toEqual([]);
  });
});
