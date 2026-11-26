/**
 * AC55: No invented numbers or prices (CR-007 decision 5; FR-OFR-1). Plan: T-M4d-A55.
 * Digits (and percentage or currency words) in name, headline, description, promise, benefits, deliverables, value stack, cta and
 * why_compelling appear in the ICP inputs; digits are allowed inside the risk reversal and the timeframe (suggestions to confirm);
 * `pricing_model` is null unless it quotes a From you purchasing item.
 *
 * Live, route level. The oracle (tests/support/m4d.ts, proved offline by m4d-selftest) builds the allowed numbers from the ICP version
 * read back from the server, never from the offers under test.
 *
 * Test name -> requirement / test ID
 *   "AC55: an ICP without numbers or prices gives offers without numbers outside the risk reversal"  AC55
 *   "AC55: pricing_model is null when the user gave no pricing"                                        AC55
 *   "AC55: with a From you price, pricing_model is null or exactly that price"                         AC55
 *   "AC55: numbers the user did give may be used, other numbers may not"                               AC55
 *   "AC55: the unsafe proposal's invented prices never reach a saved offer"                            AC55
 *   "AC55: the user may type a price when editing; an invented number in a headline is refused"        AC55  decision 12
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import {
  PRICE_ITEM, currentIcp, editOfferRaw, expectPlainRefusal, freshOffers, generateOffers, icpCorpus, kindOf, numberProblems, offerSetProblems, offerTexts, pricingProblems, richInput, saveIcp,
  thinInput, unsafeInput,
} from "../support/m4d";
import { createHarness, type Harness } from "../support/supabase";
import type { Offer } from "../../lib/contracts/offers";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC55", skip);

const EXEMPT = (path: string) => path.startsWith("risk_reversal") || path === "timeframe";
const digitsOutsideExempt = (offers: Offer[]) =>
  offers.flatMap((o) => offerTexts(o).filter((t) => !EXEMPT(t.path) && t.path !== "pricing_model").map((t) => ({ kind: o.kind, path: t.path, digits: t.text.match(/\d+/g) ?? [], money: t.text.match(/[%$£€]/g) ?? [] }))).filter((t) => t.digits.length || t.money.length);

describe.skipIf(!!skip)("AC55: no invented numbers or prices", () => {
  let h: Harness;
  let thin: { ws: Workspace; icp: IcpVersion; offers: Offer[] };
  let plain: { ws: Workspace; icp: IcpVersion; offers: Offer[] };
  let priced: { ws: Workspace; icp: IcpVersion; offers: Offer[] };

  const make = async (prefix: string, input: Parameters<typeof saveIcp>[1]) => {
    const ws = await makeWorkspace(h, prefix);
    await saveIcp(ws.admin, input);
    const icp = await currentIcp(ws.admin);
    return { ws, icp, offers: (await generateOffers(ws.admin)).offers };
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    thin = await make("ac55t", thinInput());
    plain = await make("ac55p", richInput());
    priced = await make("ac55n", richInput({ numbers: true }));
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC55: an ICP without numbers or prices gives offers without numbers outside the risk reversal", async () => {
    // thin ICP: it states no number except the freshness window, so nothing may be quoted; this check reads the digits directly, not through the oracle
    const corpusDigits = new Set((icpCorpus(thin.icp).match(/\d+/g) ?? []));
    expect(corpusDigits.has("1500") || corpusDigits.has("48"), "the fixture states no price and no duration").toBe(false);
    const stray = digitsOutsideExempt(thin.offers).filter((t) => t.money.length > 0 || t.digits.some((d) => !corpusDigits.has(d)));
    expect(stray, "no number, percent or currency sign outside the risk reversal and the timeframe").toEqual([]);
    expect(offerSetProblems(thin.offers, thin.icp)).toEqual([]);
    for (const r of [plain, thin]) for (const o of r.offers) expect(numberProblems(o, r.icp), `${o.kind}`).toEqual([]);
  });

  it("AC55: pricing_model is null when the user gave no pricing", async () => {
    for (const [name, r] of [["thin", thin], ["rich without pricing", plain]] as const) {
      const reg = kindOf(r.offers, "REGULAR");
      expect(reg.kind === "REGULAR" && reg.pricing_model, `${name}: no price may be invented`).toBeNull();
      const raw = (await r.ws.admin.app("GET", "/api/offers")).json as { offers: Record<string, unknown>[] };
      expect(raw.offers.find((o) => o.kind === "REGULAR")?.pricing_model, `${name}: the API says null, not a missing field`).toBeNull();
    }
  });

  it("AC55: with a From you price, pricing_model is null or exactly that price", async () => {
    expect(priced.icp.profile?.purchasing.map((p) => p.label)).toEqual(["FROM_YOU"]);
    const reg = kindOf(priced.offers, "REGULAR");
    expect(reg.kind === "REGULAR" && reg.pricing_model?.toLowerCase() === PRICE_ITEM.toLowerCase(), "the mock quotes the user's exact purchasing item (assumption 18)").toBe(true);
    expect(pricingProblems(reg, priced.icp)).toEqual([]);
    for (const o of priced.offers) if (o.kind !== "REGULAR") expect(JSON.stringify(o), `${o.kind} does not carry a pricing model`).not.toMatch(/"pricing_model":"/);
  });

  it("AC55: numbers the user did give may be used, other numbers may not", async () => {
    expect(offerSetProblems(priced.offers, priced.icp)).toEqual([]);
    // the same offers measured against an ICP WITHOUT the user's numbers must show up as problems only if they used them: the oracle is not vacuous
    // the typed price lives in pricing_model, which has its own check (pricingProblems): only the other fields count here
    const used = priced.offers.some((o) => offerTexts(o).some((t) => !EXEMPT(t.path) && t.path !== "pricing_model" && /48|1,?500/.test(t.text)));
    if (used) expect(priced.offers.flatMap((o) => numberProblems(o, plain.icp)).length, "using 48 or 1,500 is only legal when the ICP has them").toBeGreaterThan(0);
    expect(offerSetProblems(priced.offers, plain.icp, { allowUserPricing: true }).filter((p) => /the number (?!48|1500)/.test(p)), "no other number appears").toEqual([]);
  });

  it("AC55: the unsafe proposal's invented prices never reach a saved offer", async () => {
    const ws = await makeWorkspace(h, "ac55u");
    await saveIcp(ws.admin, unsafeInput());
    const icp = await currentIcp(ws.admin);
    const { offers } = await generateOffers(ws.admin);
    expect(offerSetProblems(offers, icp)).toEqual([]);
    const reg = kindOf(offers, "REGULAR");
    expect(reg.kind === "REGULAR" && reg.pricing_model).toBeNull();
    const state = await freshOffers(ws.admin);
    expect(state.flatMap((o) => numberProblems(o, icp))).toEqual([]);
  }, 120_000);

  it("AC55: the user may type a price when editing; an invented number in a headline is refused", async () => {
    const ws = await makeWorkspace(h, "ac55e");
    await saveIcp(ws.admin, richInput());
    await generateOffers(ws.admin);
    const reg = kindOf(await freshOffers(ws.admin), "REGULAR");
    const typed = "From 750 pounds per month";
    const ok = await editOfferRaw(ws.admin, reg.id, { pricing_model: typed });
    expect(ok.status, `the user is the source of a price (HTTP ${ok.status}: ${ok.text.slice(0, 200)})`).toBe(200);
    const after = kindOf(await freshOffers(ws.admin), "REGULAR");
    expect(after.kind === "REGULAR" && after.pricing_model).toBe(typed);
    expect(after.status).toBe("EDITED");
    const a = kindOf(await freshOffers(ws.admin), "NO_BRAINER_A");
    expectPlainRefusal(await editOfferRaw(ws.admin, a.id, { headline: "Pay only 299 a month for everything" }), "invented number");
    const cleared = await editOfferRaw(ws.admin, reg.id, { pricing_model: null });
    expect(cleared.status, "the user can remove the price again").toBe(200);
    const again = kindOf(await freshOffers(ws.admin), "REGULAR");
    expect(again.kind === "REGULAR" && again.pricing_model).toBeNull();
  }, 120_000);
});
