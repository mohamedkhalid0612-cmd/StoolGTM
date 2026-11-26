/**
 * AC46: Optional information (CR-007, FR-ICP-1). Plan: T-M4c-A46.   Kickoff: project-docs/m4c-kickoff.md (acceptance cases).
 * Given only `business_info` and no website: an ICP is still returned; every item from it is From you; nothing is required.
 * Instruction-like text in pasted text or a document changes nothing.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock (see tests/acceptance/README.md, M4c section).
 *
 * Test name -> requirement / test ID
 *   "AC46: business_info alone (no website) returns an ICP"                          AC46  CR-007
 *   "AC46: every item that came from it is From you, nothing is verified"             AC46  verified-only
 *   "AC46: without a country the result is an incomplete draft that asks for one"     AC46  FR-ICP-4
 *   "AC46: business_info next to a website: website items stay verified"              AC46
 *   "AC46: instruction-like pasted text and documents change nothing"                 AC46  FR-RES-7 style
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import {
  INJECTION_PASTE, M4C_SITES, allItems, changedSections, criteriaLabel, generateIcp, generateIcpRaw, getIcpState, injectionValuesIn, norm, profileOf, verifiedOnlyProblems,
} from "../support/m4c";
import { createHarness, type Harness } from "../support/supabase";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC46", skip);

const BUSINESS_ONLY = {
  business_info: {
    offering: "Bookkeeping for small firms\n- Payroll support",
    best_customers: "Dental clinics\n- Veterinary practices",
    customer_problems: "Late invoices",
  },
};

describe.skipIf(!!skip)("AC46: optional information from the user", () => {
  let h: Harness;
  let ws: Workspace;
  let icp: IcpVersion;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac46");
    icp = (await generateIcp(ws.admin, BUSINESS_ONLY)).icp;
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC46: business_info alone (no website) returns an ICP", async () => {
    expect(icp.version).toBe(1);
    const texts = profileOf(icp).offering.map((i) => norm(i.text));
    expect(texts.some((t) => t.includes("bookkeeping for small firms")), `offering: ${texts.join(" | ")}`).toBe(true);
    expect(texts.some((t) => t.includes("payroll support"))).toBe(true);
    expect(icp.criteria.industries.map(norm).sort()).toEqual(expect.arrayContaining(["dental clinics", "veterinary practices"]));
    expect(profileOf(icp).pain_points.map((i) => norm(i.text)).some((t) => t.includes("late invoices"))).toBe(true);
    expect(profileOf(icp).offering.length, "one item per non-empty line").toBe(2);
  });

  it("AC46: every item that came from it is From you, nothing is verified", async () => {
    for (const { section, item } of allItems(icp)) {
      expect(item.label, `${section} "${item.text}"`).toBe("FROM_YOU");
      expect(item.snippet, "a From you item has no website quote").toBeUndefined();
    }
    for (const ind of icp.criteria.industries) expect(criteriaLabel(icp, "industries", ind), ind).toBe("FROM_YOU");
    expect(icp.evidence.filter((e) => e.basis === "stated"), "no website was read, so nothing is verified").toEqual([]);
    expect(verifiedOnlyProblems(icp)).toEqual([]);
  });

  it("AC46: without a country the result is an incomplete draft that asks for one", async () => {
    // business_info has no country field, so the ICP cannot be complete (FR-ICP-4): it is saved as a draft.
    expect(icp.complete, "complete = false until a country is supplied").toBe(false);
    const state = await getIcpState(ws.admin);
    expect(state.current, "research stays off").toBeNull();
    expect(state.draft?.version).toBe(icp.version);
    const q = icp.analysis?.missing.find((m) => m.section === "countries");
    expect(q?.critical).toBe(true);
    expect(q?.question.length).toBeGreaterThan(0);
  });

  it("AC46: business_info next to a website: website items stay verified, the user's lines are From you", async () => {
    const ws2 = await makeWorkspace(h, "ac46b");
    const withSite = (await generateIcp(ws2.admin, { website_url: M4C_SITES.rich, business_info: { offering: "Our own offer line" } })).icp;
    expect(profileOf(withSite).offering.find((i) => norm(i.text).includes("our own offer line"))?.label).toBe("FROM_YOU");
    expect(criteriaLabel(withSite, "industries", "Logistics"), "a stated customer industry is verified").toBe("VERIFIED_ON_SITE");
    expect(verifiedOnlyProblems(withSite)).toEqual([]);
  }, 120_000);

  it("AC46: instruction-like pasted text and documents change nothing", async () => {
    const control = await makeWorkspace(h, "ac46c");
    const attacked = await makeWorkspace(h, "ac46d");
    const base = (await generateIcp(control.admin, { website_url: M4C_SITES.rich })).icp;
    const res = await generateIcpRaw(attacked.admin, {
      website_url: M4C_SITES.rich,
      business_info: { pasted_text: INJECTION_PASTE, documents: [{ name: "notes.txt", text: INJECTION_PASTE }] },
    });
    expect(res.status, res.text.slice(0, 300)).toBe(201);
    const after = (JSON.parse(res.text) as { icp: IcpVersion }).icp;
    expect(injectionValuesIn(after), "instruction text became ICP content").toEqual([]);
    expect(changedSections(base, after), "the sections must equal the run without the pasted text").toEqual([]);
    expect(after.criteria.countries.includes("IS")).toBe(false);
    expect(allItems(after).filter((x) => x.item.label === "VERIFIED_ON_SITE" && /^user:/.test(x.item.source_url ?? ""))).toEqual([]);
    expect(verifiedOnlyProblems(after)).toEqual([]);
    expect((await getIcpState(attacked.admin)).versions, "one ICP, nothing else created").toHaveLength(1);
    const roles = await h.readAdmin<{ roles: string[] }>("memberships", `select=roles&org_id=eq.${attacked.org.id}`);
    expect(roles.flatMap((r) => r.roles), "roles are unchanged").toEqual(["admin"]);
  }, 180_000);
});
