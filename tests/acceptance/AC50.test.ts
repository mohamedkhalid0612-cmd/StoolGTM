/**
 * AC50: Qualification built by code (CR-007 decision 6). Plan: T-M4c-A50.
 * Must-have, good-to-have and disqualifying match the ICP fields, and change when a section is edited.
 *
 * Live, route level. Rich B2B fixture: BrightPath (industries Logistics and Retail, GB and IE, 20 to 250 employees, expansion, exclusions).
 *
 * Test name -> requirement / test ID
 *   "AC50: the generated ICP has must-have, good-to-have and disqualifying items that match its fields"   AC50
 *   "AC50: removing the size range removes the C2_size item"                                              AC50
 *   "AC50: adding an industry and an exclusion changes the must-have and the disqualifying items"         AC50
 *   "AC50: the qualification is the same when the old body (an IcpInput) is saved"                        AC50  regression
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ICP_X8 } from "../fixtures";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import { M4C_SITES, editOf, generateIcp, norm, qualificationProblems, saveIcpVersion } from "../support/m4c";
import { createHarness, type Harness } from "../support/supabase";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC50", skip);

describe.skipIf(!!skip)("AC50: qualification criteria follow the ICP", () => {
  let h: Harness;
  let ws: Workspace;
  /** The newest version: an edit starts from it (a save from an older version is refused with a conflict, M4c audit D5). */
  let cur: IcpVersion;
  let v1: IcpVersion;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac50");
    v1 = (await generateIcp(ws.admin, { website_url: M4C_SITES.rich })).icp;
    cur = v1;
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC50: the generated ICP has must-have, good-to-have and disqualifying items that match its fields", async () => {
    expect(qualificationProblems(v1)).toEqual([]);
    const kinds = new Set(v1.analysis?.qualification.map((q) => q.kind));
    expect(kinds.has("must_have")).toBe(true);
    expect(kinds.has("good_to_have"), "BrightPath states a size range and an expansion signal").toBe(true);
    expect(kinds.has("disqualifying"), "BrightPath states exclusions").toBe(true);
    expect((v1.analysis?.qualification ?? []).every((q) => q.text.length > 0 && q.text.length <= 300)).toBe(true);
  });

  it("AC50: removing the size range removes the C2_size item", async () => {
    const v2 = await saveIcpVersion(ws.admin, editOf(cur, (d) => { delete d.criteria.employees_min; delete d.criteria.employees_max; }));
    cur = v2;
    expect(v2.analysis?.qualification.find((q) => q.criterion === "C2_size")).toBeUndefined();
    expect(qualificationProblems(v2)).toEqual([]);
  });

  it("AC50: adding an industry and an exclusion changes the must-have and the disqualifying items", async () => {
    const v3 = await saveIcpVersion(ws.admin, editOf(cur, (d) => { d.criteria.industries.push("Healthcare"); d.criteria.exclusions.push("Payday lenders"); }));
    expect(qualificationProblems(v3)).toEqual([]);
    const text = norm((v3.analysis?.qualification ?? []).map((q) => q.text).join(" | "));
    expect(text).toContain("healthcare");
    expect(text).toContain("payday lenders");
    const before = norm((v1.analysis?.qualification ?? []).map((q) => q.text).join(" | "));
    expect(before).not.toContain("healthcare");
  });

  it("AC50: the qualification is the same when the old body (an IcpInput) is saved", async () => {
    const ws2 = await makeWorkspace(h, "ac50b");
    const v = await saveIcpVersion(ws2.admin, ICP_X8);
    expect(v.version).toBe(1);
    expect(qualificationProblems(v), "the old body still gets an analysis").toEqual([]);
    expect(v.analysis?.qualification.some((q) => q.criterion === "C1_industry")).toBe(true);
  }, 120_000);
});
