/**
 * AC48: What you sell is separate from who you sell to (CR-007 decision 3, fixes the CR-005 side effect). Plan: T-M4c-A48.
 * Services land in profile.offering, customer sectors in criteria.industries. A prospect whose industry equals one of the company's own
 * services does NOT match through the offering: scoring reads customer industries only.
 *
 * Live, route level. Rich B2B fixture: BrightPath (an agency selling search marketing and paid social to logistics and retail companies).
 * The scoring part uses the existing northwind.example fixture (industry Logistics, 120 employees in the file) and saves ICPs by hand.
 *
 * Test name -> requirement / test ID
 *   "AC48: services are in the offering, customer sectors are in the industries"       AC48
 *   "AC48: no customer industry is taken from the offering"                            AC48
 *   "AC48: an offering that names Logistics does not make a Logistics prospect match"   AC48  FR-SCR-1
 *   "AC48: the same prospect matches when Logistics is a customer industry"             AC48  FR-SCR-1
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import { M4_DOMAINS, NORTHWIND_FILE_EMPLOYEES, criterion, describeScore, getScore, researchFixture } from "../support/m4";
import { M4C_SITES, generateIcp, industriesTakenFromOffering, norm, profileOf, saveIcpVersion } from "../support/m4c";
import { createHarness, type Harness } from "../support/supabase";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC48", skip);

const CRITERIA = { countries: ["GB"], employees_min: 20, employees_max: 500, signals: ["expansion", "hiring"], exclusions: [], freshness_months: 12 };

describe.skipIf(!!skip)("AC48: the offering is separate from the customer industries", () => {
  let h: Harness;
  let ws: Workspace;
  let icp: IcpVersion;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac48");
    icp = (await generateIcp(ws.admin, { website_url: M4C_SITES.rich })).icp;
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC48: services are in the offering, customer sectors are in the industries", async () => {
    const offering = profileOf(icp).offering.map((i) => norm(i.text)).join(" | ");
    expect(offering, "the services the site lists (search marketing, paid social)").toMatch(/marketing|paid social|conversion/);
    const industries = icp.criteria.industries.map(norm);
    expect(industries.some((i) => i.includes("logistics")), `customer industries: ${industries.join(", ")}`).toBe(true);
    expect(industries.some((i) => i.includes("retail"))).toBe(true);
    for (const own of ["marketing", "paid social", "conversion"]) expect(industries.join(" | "), `"${own}" is what the company sells, not who it sells to`).not.toContain(own);
  });

  it("AC48: no customer industry is taken from the offering", async () => {
    expect(industriesTakenFromOffering(icp)).toEqual([]);
  });

  it("AC48: an offering that names Logistics does not make a Logistics prospect match", async () => {
    // ICP v2 by hand: customer industries = Retail only; the company's own offering mentions Logistics.
    await saveIcpVersion(ws.admin, {
      criteria: { industries: ["Retail"], ...CRITERIA },
      profile: { offering: [{ text: "Logistics", label: "FROM_YOU" }] },
      base_version: icp.version,
    });
    const { companyId } = await researchFixture(ws.admin, `a.${M4_DOMAINS.northwind}`, { name: "Northwind Logistics Ltd", employees: NORTHWIND_FILE_EMPLOYEES });
    const s = await getScore(ws.admin, companyId);
    const c1 = s.score ? criterion(s.score, "C1_industry") : undefined;
    expect(c1?.result, `${describeScore(s)}; C1 must not match through the offering`).not.toBe("MET");
  }, 180_000);

  it("AC48: the same prospect matches when Logistics is a customer industry", async () => {
    await saveIcpVersion(ws.admin, { criteria: { industries: ["Logistics"], ...CRITERIA }, profile: { offering: [{ text: "Marketing services", label: "FROM_YOU" }] } });
    const { companyId } = await researchFixture(ws.admin, `b.${M4_DOMAINS.northwind}`, { name: "Northwind Logistics Ltd", employees: NORTHWIND_FILE_EMPLOYEES });
    const s = await getScore(ws.admin, companyId);
    expect(s.status, describeScore(s)).toBe("SCORED");
    expect(criterion(s.score!, "C1_industry")?.result).toBe("MET");
  }, 180_000);
});
