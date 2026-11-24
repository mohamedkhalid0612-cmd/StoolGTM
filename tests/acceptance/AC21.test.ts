/**
 * AC21: Domain mismatch (US10). PRD v2.2 §13.10.   Plan: T-M2-A11.   Requirements: FR-REC-2, NFR-PRIV-1.
 * Given X3 (S01 Northwind, domain northwind.example, contact ceo@othercorp.example): the contact is flagged
 * DOMAIN_MISMATCH and is never labelled verified.   Log event: CONTACT_DOMAIN_MISMATCH (not an M2 audit action; not asserted).
 *
 * Test name -> requirement / test ID
 *   "AC21: the row is accepted and flagged DOMAIN_MISMATCH"                      AC21  T-M2-A11
 *   "AC21: the stored contact has email_status DOMAIN_MISMATCH"                  AC21  FR-REC-2  T-M2-A11
 *   "AC21: nothing is ever labelled verified (API and database)"                 AC21  NFR-PRIV-1  T-M2-A11
 *   "AC21: a matching email domain is not flagged (control)"                     AC21  T-M2-A11
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXTURE_X, extraRows } from "../fixtures";
import { generatedRow, toCsv } from "../support/csv";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { dbContacts, getCompany, importAndLoad, makeWorkspace, rowAt, type Workspace } from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import type { ImportDetail } from "../../lib/contracts/company";

const skip = skipReason(true);
announceSkip("AC21", skip);

describe.skipIf(!!skip)("AC21: contact email domain does not match the company", () => {
  let h: Harness;
  let ws: Workspace;
  let detail: ImportDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac21");
    const x3 = extraRows()[FIXTURE_X.X3];
    expect(x3.contact_email).toBe("ceo@othercorp.example");
    const control = { ...generatedRow(1, "match"), company_name: "Match Ltd", contact_role: "CEO", contact_email: "ceo@match1.example" };
    ({ detail } = await importAndLoad(ws.admin, toCsv([x3, control])));
  }, 120_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC21: the row is accepted and flagged DOMAIN_MISMATCH", () => {
    const row = rowAt(detail, 1);
    expect(row.result).toBe("ACCEPTED");
    expect(row.flags).toContain("DOMAIN_MISMATCH");
  });

  it("AC21: the stored contact has email_status DOMAIN_MISMATCH", async () => {
    const c = await getCompany(ws.admin, rowAt(detail, 1).company_id!);
    const contact = c.contacts.find((x) => x.email === "ceo@othercorp.example");
    expect(contact, "the user's own contact is kept").toBeTruthy();
    expect(contact!.email_status).toBe("DOMAIN_MISMATCH");
    expect(contact!.provenance).toBe("USER_SUPPLIED");
  });

  it("AC21: nothing is ever labelled verified (API and database)", async () => {
    const c = await getCompany(ws.admin, rowAt(detail, 1).company_id!);
    expect(JSON.stringify(c).toLowerCase()).not.toMatch(/verified/);
    const rows = await dbContacts(h, ws.org.id, rowAt(detail, 1).company_id!);
    expect(rows.every((r) => ["UNCHECKED", "INVALID_SYNTAX", "FREEMAIL", "DOMAIN_MISMATCH"].includes(r.email_status))).toBe(true);
  });

  it("AC21: a matching email domain is not flagged (control)", () => {
    const row = rowAt(detail, 2);
    expect(row.result).toBe("ACCEPTED");
    expect(row.flags).not.toContain("DOMAIN_MISMATCH");
  });
});
