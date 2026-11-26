/**
 * AC52: Edit and regenerate one section; draft versus complete (CR-007 decisions 4, 9, 10; FR-ICP-3, FR-ICP-4). Plan: T-M4c-A52.
 * The other sections stay as they were (including From you edits); a new version is saved and old versions are kept; an incomplete
 * draft becomes complete when the user supplies a customer industry and a country; research is refused until a complete version exists.
 *
 * Live, route level. Needs the thin mock fixture (domain `M4C_SITES.thin`) and BrightPath.
 *
 * Test name -> requirement / test ID
 *   "AC52: a thin site is saved as an incomplete draft and research is refused"                 AC52  FR-ICP-4
 *   "AC52: answering the questions makes the draft complete and research is allowed"            AC52  FR-ICP-4
 *   "AC52: an edit saves a new version and keeps the old ones"                                  AC52  FR-ICP-3
 *   "AC52: regenerating one section leaves every other section as it was"                       AC52  decision 9
 *   "AC52: a different organization cannot regenerate or save on this ICP (404)"                AC52  NFR-SEC-2
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { addUser, makeWorkspace, type Workspace } from "../support/m2";
import { addCompanyWithDomain, startResearch } from "../support/m3";
import { M4_DOMAINS } from "../support/m4";
import { M4C_SITES, changedSections, editOf, generateIcp, generateIcpRaw, getIcpState, norm, profileOf, saveIcpRaw, saveIcpVersion, verifiedOnlyProblems } from "../support/m4c";
import { createHarness, type Harness } from "../support/supabase";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC52", skip);

describe.skipIf(!!skip)("AC52: draft, edit and regenerate one section", () => {
  let h: Harness;

  beforeAll(() => { h = createHarness(live!, { appBase }); });
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC52: a thin site is saved as an incomplete draft and research is refused", async () => {
    const ws = await makeWorkspace(h, "ac52t");
    const draft = (await generateIcp(ws.admin, { website_url: M4C_SITES.thin })).icp;
    expect(draft.complete, "nothing stated about customers or countries: incomplete").toBe(false);
    const state = await getIcpState(ws.admin);
    expect(state.current, "no complete version, so research stays off").toBeNull();
    expect(state.draft?.version).toBe(draft.version);
    expect(state.versions.map((v) => v.version)).toContain(draft.version);
    const companyId = await addCompanyWithDomain(ws.admin, M4_DOMAINS.northwind, "Northwind Logistics Ltd");
    const res = await startResearch(ws.admin, companyId);
    expectApiError(res, 409, "CONFLICT");
    expect(res.text).toMatch(/Finish your ICP first|Set up an ICP first/); // a draft exists: the server says what is missing
    expect(verifiedOnlyProblems(draft)).toEqual([]);
  }, 180_000);

  it("AC52: answering the questions makes the draft complete and research is allowed", async () => {
    const ws = await makeWorkspace(h, "ac52c");
    const draft = (await generateIcp(ws.admin, { website_url: M4C_SITES.thin })).icp;
    expect(draft.complete).toBe(false);
    const done = await saveIcpVersion(ws.admin, editOf(draft, (d) => { d.criteria.industries = ["Logistics"]; d.criteria.countries = ["GB"]; }));
    expect(done.version).toBe(draft.version + 1);
    expect(done.complete, "an industry and a country were supplied").toBe(true);
    expect(done.analysis?.missing.some((m) => m.section === "industries" || m.section === "countries"), "the answered questions are gone").toBe(false);
    const state = await getIcpState(ws.admin);
    expect(state.current?.version).toBe(done.version);
    expect(state.draft ?? null, "no newer draft").toBeNull();
    expect(state.versions.map((v) => v.version).sort()).toEqual([draft.version, done.version]);
    const companyId = await addCompanyWithDomain(ws.admin, M4_DOMAINS.northwind, "Northwind Logistics Ltd");
    const start = await startResearch(ws.admin, companyId);
    expect([200, 202], `research starts (HTTP ${start.status}: ${start.text.slice(0, 200)})`).toContain(start.status);
  }, 180_000);

  describe("on the rich site", () => {
    let ws: Workspace;
    let v1: IcpVersion;
    let v2: IcpVersion;

    beforeAll(async () => {
      ws = await makeWorkspace(h, "ac52r");
      v1 = (await generateIcp(ws.admin, { website_url: M4C_SITES.rich })).icp;
      // The user's own edits: a From you objection and an extra exclusion.
      v2 = await saveIcpVersion(ws.admin, editOf(v1, (d) => {
        d.profile.objections = [{ text: "We already have an agency", label: "FROM_YOU" }];
        d.criteria.exclusions.push("Payday lenders");
      }));
    }, 180_000);

    it("AC52: an edit saves a new version and keeps the old ones", async () => {
      expect(v2.version).toBe(v1.version + 1);
      const state = await getIcpState(ws.admin);
      expect(state.versions.map((v) => v.version).sort()).toEqual([v1.version, v2.version]);
      const old = state.versions.find((v) => v.version === v1.version)!;
      expect(old.criteria.exclusions, "the old version is unchanged").toEqual(v1.criteria.exclusions);
      expect(profileOf(old).objections).toEqual(profileOf(v1).objections);
      expect(changedSections(v1, v2).sort()).toEqual(["exclusions", "objections"]);
      expect(v2.source, "no new reading of the website: a manual version").toBe("manual");
    });

    it("AC52: regenerating one section leaves every other section as it was", async () => {
      const body = { sections: ["industries"], base_version: v2.version };
      const v3 = (await generateIcp(ws.admin, body)).icp;
      expect(v3.version).toBe(v2.version + 1);
      expect(changedSections(v2, v3).filter((s) => s !== "industries"), "only the requested section may differ").toEqual([]);
      expect(profileOf(v3).objections.map((i) => norm(i.text)), "the From you edit survives").toContain("we already have an agency");
      expect(v3.criteria.exclusions, "the user's exclusion survives").toContain("Payday lenders");
      expect(v3.criteria.industries.map(norm), "industries are read from the site again").toEqual(expect.arrayContaining(["logistics", "retail"]));
      expect(verifiedOnlyProblems(v3)).toEqual([]);
      const state = await getIcpState(ws.admin);
      expect(state.versions).toHaveLength(3);
      expect(state.current?.version).toBe(v3.version);
    }, 120_000);

    it("AC52: a different organization cannot regenerate or save on this ICP (404)", async () => {
      const other = await makeWorkspace(h, "ac52o");
      const outsider = other.admin;
      // The base version belongs to another organization: it does not exist for this one.
      const regen = await generateIcpRaw(outsider, { website_url: M4C_SITES.rich, sections: ["industries"], base_version: 2 });
      expectCrossOrgDenied(regen);
      const save = await saveIcpRaw(outsider, { ...editOf(v2, () => {}), base_version: 2 });
      expectCrossOrgDenied(save);
      expect((await getIcpState(outsider)).versions, "the other organization has no ICP").toEqual([]);
      expect((await getIcpState(ws.admin)).current?.criteria.exclusions).toContain("Payday lenders");
      const rr = await addUser(h, ws.org, ["researcher"]);
      expectApiError(await generateIcpRaw(rr, { sections: ["industries"], base_version: 2 }), 403, "FORBIDDEN");
    }, 180_000);
  });
});
