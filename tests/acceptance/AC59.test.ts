/**
 * AC59: The hand-off to lead discovery and drafting (CR-007 decision 11; FR-OFR-5). Plan: T-M4d-A59.
 * GET /api/offers/selected returns the selected offer with the ICP version's criteria, qualification and profile; Verified on your website
 * and From you items keep their labels, quotes and pages; an edit of the offer after the selection shows in the hand-off at once.
 *
 * Live, route level. The ICP is read from the BrightPath mock site (it has verified items), then extended with From you problems.
 *
 * Test name -> requirement / test ID
 *   "AC59: the hand-off holds the selected offer and the ICP version it was made from"       AC59  FR-OFR-5
 *   "AC59: criteria and qualification are those of that ICP version"                          AC59
 *   "AC59: the profile keeps its labels, quotes and pages"                                    AC59  verified-only
 *   "AC59: an edit of the selected offer shows in the hand-off"                               AC59
 *   "AC59: only the selected offer is handed on"                                              AC59
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import { M4C_SITES, editOf, generateIcp, saveIcpVersion } from "../support/m4c";
import { editOfferRaw, freshOffers, generateOffers, getSelected, kindOf, offerSetProblems, selectOfferRaw, snapshot } from "../support/m4d";
import { createHarness, type Harness } from "../support/supabase";
import { IcpInput, IcpProfile, type IcpVersion } from "../../lib/contracts/icp";
import type { Offer } from "../../lib/contracts/offers";

const skip = skipReason(true);
announceSkip("AC59", skip);

const EDITED = "Reply-in-a-day programme";

describe.skipIf(!!skip)("AC59: the hand-off", () => {
  let h: Harness;
  let ws: Workspace;
  let icp: IcpVersion;
  let selected: Offer;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac59");
    const site = (await generateIcp(ws.admin, { website_url: M4C_SITES.rich })).icp;
    // the user adds problems (From you) next to the verified items; the edit starts from the newest version
    icp = await saveIcpVersion(ws.admin, editOf(site, (d) => {
      d.criteria.niche = d.criteria.industries[0]; // offers need a niche (owner request 2026-11-30)
      d.criteria.employees_min = 10; // and a company size (owner request 2026-12-01)
      d.criteria.employees_max = 200;
      d.profile.pain_points = [{ text: "Slow follow-up on website enquiries", label: "FROM_YOU" }];
      d.profile.desired_outcomes = [{ text: "A steady flow of qualified enquiries", label: "FROM_YOU" }];
    }));
    await generateOffers(ws.admin);
    selected = kindOf(await freshOffers(ws.admin), "NO_BRAINER_A");
    const res = await selectOfferRaw(ws.admin, { offer_id: selected.id, confirm: true });
    expect([200, 201], `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toContain(res.status);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC59: the hand-off holds the selected offer and the ICP version it was made from", async () => {
    const ctx = await getSelected(ws.admin);
    expect(ctx.icp_version).toBe(icp.version);
    expect(ctx.offer.id).toBe(selected.id);
    expect(ctx.offer.kind).toBe("NO_BRAINER_A");
    expect(snapshot(ctx.offer), "the same offer the page shows").toBe(snapshot(kindOf(await freshOffers(ws.admin), "NO_BRAINER_A")));
    expect(offerSetProblems([ctx.offer, ...(await freshOffers(ws.admin)).filter((o) => o.kind !== "NO_BRAINER_A")], icp)).toEqual([]);
  });

  it("AC59: criteria and qualification are those of that ICP version", async () => {
    const ctx = await getSelected(ws.admin);
    expect(ctx.criteria).toEqual(IcpInput.parse(icp.criteria));
    expect(icp.analysis?.qualification.length, "the version has a qualification").toBeGreaterThan(0);
    expect(ctx.qualification).toEqual(icp.analysis!.qualification);
    expect(ctx.qualification.some((q) => q.kind === "must_have" && q.criterion === "C1_industry"), "must-have criteria travel with the offer").toBe(true);
  });

  it("AC59: the profile keeps its labels, quotes and pages", async () => {
    const ctx = await getSelected(ws.admin);
    expect(ctx.profile).toEqual(IcpProfile.parse(icp.profile));
    const items = [...ctx.profile.offering, ...ctx.profile.pain_points, ...ctx.profile.desired_outcomes];
    const verified = items.filter((i) => i.label === "VERIFIED_ON_SITE");
    const own = items.filter((i) => i.label === "FROM_YOU");
    expect(verified.length, "the site gave verified items").toBeGreaterThan(0);
    for (const v of verified) { expect(v.snippet, "a verified item keeps its quote").toBeTruthy(); expect(v.source_url, "and its page").toBeTruthy(); }
    expect(own.map((i) => i.text)).toEqual(expect.arrayContaining(["Slow follow-up on website enquiries", "A steady flow of qualified enquiries"]));
    for (const o of own) expect(o.snippet ?? null, "a From you item has no quote").toBeNull();
  });

  it("AC59: an edit of the selected offer shows in the hand-off", async () => {
    const before = await getSelected(ws.admin);
    const res = await editOfferRaw(ws.admin, selected.id, { name: EDITED, cta: "Book a short call" });
    expect(res.status, `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toBe(200);
    const after = await getSelected(ws.admin);
    expect(after.offer.id, "still the selected offer").toBe(selected.id);
    expect(after.offer.name).toBe(EDITED);
    expect(after.offer.cta).toBe("Book a short call");
    expect(after.offer.status).toBe("EDITED");
    expect(after.criteria).toEqual(before.criteria);
    expect(after.qualification).toEqual(before.qualification);
    expect(after.profile).toEqual(before.profile);
  });

  it("AC59: only the selected offer is handed on", async () => {
    const body = (await ws.admin.app("GET", "/api/offers/selected")).json as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["criteria", "icp_version", "offer", "offers", "profile", "qualification"]);
    const others = (await freshOffers(ws.admin)).filter((o) => o.id !== selected.id);
    const text = JSON.stringify(body);
    for (const o of others) expect(text, `${o.kind} is not part of the hand-off`).not.toContain(o.headline);
  });
});
