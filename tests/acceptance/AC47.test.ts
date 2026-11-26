/**
 * AC47: Customer type (CR-007, kickoff decision 5). Plan: T-M4c-A47.
 * A B2C site gives customer_type = B2C, asks no size question and lists no company roles.
 * A B2B site asks about size only as a non-critical question.
 *
 * Live, route level. Needs the B2C mock fixture from WS-AI (domain `M4C_SITES.b2c`, override with M4C_B2C_DOMAIN).
 *
 * Test name -> requirement / test ID
 *   "AC47: the B2C site is typed B2C with a verified quote"                          AC47
 *   "AC47: B2C: no size question, no size rule, no company roles"                     AC47
 *   "AC47: the B2B site is typed B2B"                                                 AC47
 *   "AC47: B2B without a size: the size question exists and is not critical"          AC47
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import { M4C_SITES, editOf, generateIcp, profileOf, saveIcpVersion, verifiedOnlyProblems } from "../support/m4c";
import { createHarness, type Harness } from "../support/supabase";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC47", skip);

describe.skipIf(!!skip)("AC47: the customer type adapts the questions", () => {
  let h: Harness;
  let b2c: Workspace;
  let b2b: Workspace;
  let consumer: IcpVersion;
  let business: IcpVersion;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    b2c = await makeWorkspace(h, "ac47c");
    b2b = await makeWorkspace(h, "ac47b");
    consumer = (await generateIcp(b2c.admin, { website_url: M4C_SITES.b2c })).icp;
    business = (await generateIcp(b2b.admin, { website_url: M4C_SITES.rich })).icp;
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC47: the B2C site is typed B2C with a verified quote", async () => {
    const t = profileOf(consumer).customer_type;
    expect(t?.value).toBe("B2C");
    expect(t?.label).toBe("VERIFIED_ON_SITE");
    expect(t?.snippet && t?.source_url, "a verified type has its quote and page").toBeTruthy();
    expect(verifiedOnlyProblems(consumer)).toEqual([]);
  });

  it("AC47: B2C: no size question, no size rule, no company roles", async () => {
    const missing = consumer.analysis?.missing ?? [];
    expect(missing.find((m) => m.section === "employees"), "no company-size question for a consumer business").toBeUndefined();
    expect(missing.find((m) => m.section === "decision_roles"), "no company-roles question for a consumer business").toBeUndefined();
    expect(profileOf(consumer).decision_roles, "no company roles listed").toEqual([]);
    expect(consumer.criteria.employees_min).toBeUndefined();
    expect(consumer.analysis?.qualification.find((q) => q.criterion === "C2_size")).toBeUndefined();
  });

  it("AC47: the B2B site is typed B2B", async () => {
    expect(profileOf(business).customer_type?.value).toBe("B2B");
  });

  it("AC47: B2B without a size: the size question exists and is not critical", async () => {
    // BrightPath states a size range, so remove it by an edit (the user clears the section); the analysis is recomputed on save.
    const edited = await saveIcpVersion(b2b.admin, editOf(business, (d) => { delete d.criteria.employees_min; delete d.criteria.employees_max; }));
    expect(edited.criteria.employees_min).toBeUndefined();
    const q = edited.analysis?.missing.find((m) => m.section === "employees");
    expect(q, "the size question is asked").toBeDefined();
    expect(q?.critical, "size is optional for B2B (CR-005)").toBe(false);
    expect(q?.question.length).toBeGreaterThan(0);
    expect(profileOf(edited).customer_type?.value, "the type survives an edit").toBe("B2B");
  });
});
