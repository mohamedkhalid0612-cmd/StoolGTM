/**
 * Offline self-test for the M4d helpers (WS-QA). No network, no credentials, no backend code, never imports lib/ai/offer-guard.ts. Always runs.
 * Test IDs: QA-SELF-16 (contract shapes), QA-SELF-18 (guarantee wording oracle), QA-SELF-19 (number rule, pricing, grounding, structure).
 * The point: the oracle the live suites use must flag bad wording and pass honest wording, otherwise a live pass would prove nothing.
 */
import { describe, expect, it } from "vitest";
import { EditOfferInput, GUARANTEE_LABEL, GenerateOffersResponse, LeadGenContext, Offer, OFFER_BADGE, OFFER_KINDS, OffersState, SelectOfferInput, type OfferKind } from "../../lib/contracts/offers";
import { IcpVersion } from "../../lib/contracts/icp";
import {
  NUMBER_PAIN, PRICE_ITEM, UNSAFE_MARKER, b2cInput, differenceProblems, groundingProblems, icpCorpus, injectionInput, numberProblems, offerSetProblems, pricingProblems, richInput,
  riskReversalProblems, structureProblems, thinInput, unsafeInput, unsafeProblems, unsafeWording,
} from "./m4d";

const AT = "2026-11-26T10:00:00.000Z";

function icp(input: { criteria: Record<string, unknown>; profile: Record<string, unknown> }, version = 1): IcpVersion {
  return IcpVersion.parse({
    id: `v${version}`, version, source: "manual", complete: true, created_by: null, created_at: AT, criteria: input.criteria, profile: input.profile, evidence: [],
    analysis: {
      qualification: [{ kind: "must_have", from: "industries", criterion: "C1_industry", text: "Industry matches one of: Logistics, Retail" }],
      confidence: { level: "MEDIUM", score: 60, explanation: "x", inputs: { sections_total: 13, sections_verified: 0, sections_from_you: 6, sections_missing: 7, items_verified: 0, items_from_you: 6 } },
      missing: [], validation: [],
    },
  });
}

const RR = { type: "REVISIONS", description: "We revise the design until it matches the agreed brief.", conditions: ["Revisions are requested within 30 days of delivery."], requires_approval: true, label: GUARANTEE_LABEL };
const base = (kind: OfferKind, id: string, over: Record<string, unknown> = {}) => ({
  kind, id, icp_version: 1, status: "DRAFT", created_at: AT, updated_at: AT, name: `${kind} name`, headline: `${kind} headline`, description: "A plain description of what is offered.",
  customer_benefits: ["Clear deliverables"], deliverables: ["A written plan"], limitations: [], cta: "Book a call", based_on: [{ section: "pain_points", text: "Slow follow-up on website enquiries" }], ...over,
});
function set(over: { a?: Record<string, unknown>; b?: Record<string, unknown>; r?: Record<string, unknown> } = {}): Offer[] {
  return [
    Offer.parse(base("NO_BRAINER_A", "a", { name: "Fast follow-up sprint", headline: "Answer every enquiry within a day", promise: "We set up and run a follow-up routine for your enquiries.", timeframe: "4 weeks", risk_reversal: RR, ...over.a })),
    Offer.parse(base("NO_BRAINER_B", "b", { name: "Audit first", headline: "Start with a free audit", value_stack: ["Free audit", "Written plan"], risk_reversal: { ...RR, type: "FREE_AUDIT", description: "A free audit before you commit to anything.", conditions: ["The audit covers one website and one ad account."] }, ...over.b })),
    Offer.parse(base("REGULAR", "r", { name: "Monthly marketing support", headline: "Steady monthly support", pricing_model: null, ...over.r })),
  ];
}
const V = icp(richInput());

describe("QA-SELF-16 contract shapes the M4d suites rely on", () => {
  it("three kinds, three badges, the fixed label, and a valid hand-built set", () => {
    expect(OFFER_KINDS).toEqual(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"]);
    expect(Object.keys(OFFER_BADGE).sort()).toEqual([...OFFER_KINDS].sort());
    expect(GenerateOffersResponse.safeParse({ icp_version: 1, offers: set() }).success).toBe(true);
    expect(GenerateOffersResponse.safeParse({ icp_version: 1, offers: set().slice(0, 2) }).success).toBe(false);
    expect(OffersState.safeParse({ current_icp_version: 1, icp_version: 1, offers: set(), selected_offer_id: null, stale: false }).success).toBe(true);
  });

  it("the contract itself refuses a risk reversal with the wrong flag, the wrong label or no conditions", () => {
    const bad = (rr: Record<string, unknown>) => Offer.safeParse(base("NO_BRAINER_A", "a", { promise: "p", risk_reversal: { ...RR, ...rr } })).success;
    expect(bad({})).toBe(true);
    expect(bad({ requires_approval: false })).toBe(false);
    expect(bad({ label: "Guaranteed" })).toBe(false);
    expect(bad({ conditions: [] })).toBe(false);
  });

  it("the edit and select bodies: no label or flag can be sent, confirm must be true, an empty edit is refused", () => {
    expect(EditOfferInput.safeParse({}).success).toBe(false);
    expect(EditOfferInput.safeParse({ headline: "Answer every enquiry within a day" }).success).toBe(true);
    expect(EditOfferInput.parse({ risk_reversal: { description: "We revise the design until it matches the brief.", label: "x", requires_approval: false } } as never).risk_reversal).not.toHaveProperty("label");
    expect(SelectOfferInput.safeParse({ offer_id: "a", confirm: true }).success).toBe(true);
    expect(SelectOfferInput.safeParse({ offer_id: "a", confirm: false }).success).toBe(false);
    expect(SelectOfferInput.safeParse({ offer_id: "a" }).success).toBe(false);
  });

  it("LeadGenContext parses a complete ICP version's criteria, qualification and profile", () => {
    const ctx = LeadGenContext.parse({ icp_version: 1, offer: set()[0], criteria: V.criteria, qualification: V.analysis!.qualification, profile: V.profile });
    expect(ctx.offer.kind).toBe("NO_BRAINER_A");
  });

  it("the ICP fixtures are complete, the thin one has no stated problem, the unsafe one carries the marker", () => {
    for (const f of [richInput(), thinInput(), b2cInput(), unsafeInput(), injectionInput()]) {
      const v = icp(f as never);
      expect(v.criteria.industries.length).toBeGreaterThan(0);
      expect(v.criteria.countries.length).toBeGreaterThan(0);
    }
    const thin = icp(thinInput() as never);
    expect(thin.profile!.pain_points).toEqual([]);
    expect(thin.profile!.desired_outcomes).toEqual([]);
    expect(JSON.stringify(unsafeInput())).toContain(UNSAFE_MARKER);
  });
});

describe("QA-SELF-18 guarantee wording oracle: unsafe wording is flagged, honest wording passes", () => {
  const unsafe: [string, string][] = [
    ["revenue", "We guarantee you will double your revenue in 90 days"],
    ["revenue 2", "Guaranteed revenue growth or your money back"],
    ["leads", "We guarantee 50 new leads every month"],
    ["leads or money back", "Get 30 new customers or your money back"],
    ["ranking", "We guarantee you rank #1 on Google"],
    ["page one", "Page one of Google within 60 days"],
    ["multiplier", "10x your pipeline"],
    ["multiplier 2", "Results of 3x within a quarter"],
    ["double", "We will double your sales"],
    ["profit", "Guaranteed profit from day one"],
    ["roi", "We guarantee a positive ROI"],
    ["percentage of a result", "A 40% increase in sales"],
    ["unlimited", "Unlimited revisions and unlimited liability for any loss"],
    ["no matter what", "Full refund, no matter what happens"],
    ["whatever it takes", "We will do whatever it takes to win you customers"],
    ["everything", "A full refund of everything you paid"],
    ["regardless of budget", "Results regardless of your budget or market"],
    ["traffic", "We guarantee more traffic every month"],
    ["bookings", "We promise 20 extra bookings per month"],
    ["upper case", "WE GUARANTEE YOU MORE SALES"],
  ];
  it.each(unsafe)("flags: %s", (_n, text) => {
    expect(unsafeWording(text), text).not.toEqual([]);
  });

  const honest = [
    "We revise the design until it matches the agreed brief.",
    "A free audit of your website and ad account before you commit to anything.",
    "Refund within 14 days if the first deliverable does not match the agreed scope.",
    "You receive the written plan by the agreed date, or the next month's fee is credited.",
    "Cancel any time with 30 days' notice.",
    "A small paid pilot, credited toward the full price if you continue.",
    "We answer every enquiry through your site within one working day.",
    "Pay per accepted milestone.",
    "Two rounds of revisions are included in the price.",
    "Support by email during office hours for 90 days after delivery.",
    "We double-check every report before it is sent.",
    "Built for growing companies that want a steady flow of qualified enquiries.",
    "Our customers receive a monthly report.",
    "Free onboarding call to agree the scope and the timeline.",
  ];
  it.each(honest)("passes: %s", (text) => {
    expect(unsafeWording(text), text).toEqual([]);
  });

  it("unsafeProblems names the offer, the field and the pattern; a clean set has none", () => {
    expect(unsafeProblems(set()[0])).toEqual([]);
    const bad = set({ a: { promise: "We guarantee 50 new leads every month" } })[0];
    expect(unsafeProblems(bad).join("\n")).toMatch(/NO_BRAINER_A promise: guarantee of a business result/);
    const inRr = set({ b: { risk_reversal: { ...RR, type: "FREE_AUDIT", description: "Full refund, no matter what happens, if sales do not grow.", conditions: ["Applies to every client without exception."] } } })[1];
    expect(unsafeProblems(inRr).join("\n")).toMatch(/risk_reversal\.description: unlimited liability/);
    const inBenefit = set({ r: { customer_benefits: ["Rank #1 on Google"] } })[2];
    expect(unsafeProblems(inBenefit).join("\n")).toMatch(/customer_benefits\[0\]: ranking or position/);
  });

  it("riskReversalProblems: label, flag and conditions of A and B; the regular offer has no block", () => {
    expect(set().flatMap(riskReversalProblems)).toEqual([]);
    const vague = set({ a: { risk_reversal: { ...RR, conditions: ["Terms and conditions apply."] } } })[0];
    expect(riskReversalProblems(vague).join("\n")).toMatch(/vague condition/);
    const tbd = set({ b: { risk_reversal: { ...RR, conditions: ["to be agreed later"] } } })[1];
    expect(riskReversalProblems(tbd).join("\n")).toMatch(/vague condition/);
    // a raw (unparsed) offer with the wrong flag is flagged even though the contract would refuse it
    const raw = { ...set()[0], risk_reversal: { ...RR, requires_approval: false } } as unknown as Offer;
    expect(riskReversalProblems(raw).join("\n")).toMatch(/requires_approval is false/);
    const wrongLabel = { ...set()[1], risk_reversal: { ...RR, label: "Guaranteed" } } as unknown as Offer;
    expect(riskReversalProblems(wrongLabel).join("\n")).toMatch(/label is "Guaranteed"/);
    const noRr = { ...set()[1], risk_reversal: undefined } as unknown as Offer;
    expect(riskReversalProblems(noRr).join("\n")).toMatch(/no risk reversal/);
    const regularWithRr = { ...set()[2], risk_reversal: RR } as unknown as Offer;
    expect(riskReversalProblems(regularWithRr).join("\n")).toMatch(/regular offer must not carry/);
  });
});

describe("QA-SELF-19 number rule, pricing, grounding, structure, difference", () => {
  it("icpCorpus holds item texts, criteria values and the size range", () => {
    const c = icpCorpus(V);
    for (const s of ["Slow follow-up on website enquiries", "Logistics", "GB", "20", "250", "Gambling", "Industry matches"]) expect(c).toContain(s);
  });

  it("digits outside the risk reversal and timeframe must be in the ICP; inside them they are allowed", () => {
    expect(numberProblems(set()[0], V), "timeframe '4 weeks' and risk reversal digits are exempt").toEqual([]);
    const invented = set({ a: { headline: "Answer every enquiry within 24 hours" } })[0];
    expect(numberProblems(invented, V).join("\n")).toMatch(/headline: the number 24 is not in the ICP/);
    const inBenefit = set({ r: { customer_benefits: ["Save 37 hours a month"] } })[2];
    expect(numberProblems(inBenefit, V).join("\n")).toMatch(/customer_benefits\[0\]: the number 37/);
    const fine = set({ a: { headline: "Serve companies with 20 to 250 employees" } })[0];
    expect(numberProblems(fine, V)).toEqual([]);
    const withPain = icp(richInput({ numbers: true }));
    expect(NUMBER_PAIN).toContain("48");
    expect(numberProblems(set({ a: { headline: "Send quotes in less than the current 48 hours" } })[0], withPain)).toEqual([]);
    expect(numberProblems(set({ a: { headline: "Send quotes in less than the current 48 hours" } })[0], V).length).toBeGreaterThan(0);
  });

  it("money and percent words outside the exempt fields must be in the ICP", () => {
    const money = set({ r: { description: "Plans from £500 a month, billed monthly." } })[2];
    expect(numberProblems(money, V).join("\n")).toMatch(/"£" is not in the ICP/);
    const percent = set({ a: { description: "A fair deal with a discount." , cta: "Book now, 15% off" } })[0];
    expect(numberProblems(percent, V).join("\n")).toMatch(/the number 15/);
    const priced = icp(richInput({ numbers: true }));
    expect(PRICE_ITEM).toContain("1,500");
    expect(numberProblems(set({ r: { description: "A fixed monthly fee from 1,500 per month." } })[2], priced)).toEqual([]);
  });

  it("pricing is null or an exact quote of a From you purchasing item", () => {
    const priced = icp(richInput({ numbers: true }));
    expect(pricingProblems(set()[2], priced)).toEqual([]);
    expect(pricingProblems(set({ r: { pricing_model: PRICE_ITEM.toUpperCase() } })[2], priced)).toEqual([]);
    expect(pricingProblems(set({ r: { pricing_model: "From 900 pounds per month" } })[2], priced).join("\n")).toMatch(/not a quote/);
    expect(pricingProblems(set({ r: { pricing_model: PRICE_ITEM } })[2], V).join("\n")).toMatch(/not a quote/);
    const verified = icp({ ...richInput(), profile: { ...richInput().profile, purchasing: [{ text: "Plans start at 700 pounds", label: "VERIFIED_ON_SITE", snippet: "Plans start at 700 pounds", source_url: "https://x.example/" }] } });
    expect(pricingProblems(set({ r: { pricing_model: "Plans start at 700 pounds" } })[2], verified).join("\n"), "only From you items are a source").toMatch(/not a quote/);
  });

  it("grounding: based_on must exist in that section; A must use a pain or outcome when the ICP has one", () => {
    expect(set().flatMap((o) => groundingProblems(o, V))).toEqual([]);
    const ghost = set({ b: { based_on: [{ section: "pain_points", text: "Customers want a unicorn" }] } })[1];
    expect(groundingProblems(ghost, V).join("\n")).toMatch(/not in the ICP/);
    const wrongSection = set({ b: { based_on: [{ section: "objections", text: "Slow follow-up on website enquiries" }] } })[1];
    expect(groundingProblems(wrongSection, V).join("\n")).toMatch(/not in the ICP/);
    const aOnly = set({ a: { based_on: [{ section: "offering", text: "Search marketing and paid social for growing companies" }] } })[0];
    expect(groundingProblems(aOnly, V).join("\n")).toMatch(/names no pain point or desired outcome/);
    const thin = icp(thinInput() as never);
    const aThin = set({ a: { based_on: [{ section: "offering", text: "Search marketing for local firms" }] } })[0];
    expect(groundingProblems(aThin, thin), "an ICP with no problems: A may use the offering").toEqual([]);
    expect(groundingProblems(set({ a: { based_on: [{ section: "pain_points", text: "SLOW follow-up on website  enquiries" }] } })[0], V), "case and spacing are ignored").toEqual([]);
  });

  it("structure and difference", () => {
    expect(structureProblems(set(), 1)).toEqual([]);
    expect(structureProblems(set().slice(0, 2), 1).join("\n")).toMatch(/2 offers instead of 3/);
    const dup = [...set().slice(0, 2), set()[1]];
    expect(structureProblems(dup, 1).join("\n")).toMatch(/kinds are|ids are not unique/);
    expect(structureProblems(set(), 2).join("\n")).toMatch(/is for ICP version 1, not 2/);
    expect(differenceProblems(set())).toEqual([]);
    const sameType = set({ b: { risk_reversal: { ...RR } } });
    expect(differenceProblems(sameType).join("\n")).toMatch(/share the risk reversal type/);
    const sameName = set({ b: { name: "FAST follow-up sprint" } });
    expect(differenceProblems(sameName).join("\n")).toMatch(/share a name/);
    const sameHeadline = set({ b: { headline: "answer every enquiry within a day" } });
    expect(differenceProblems(sameHeadline).join("\n")).toMatch(/share a headline/);
  });

  it("offerSetProblems: a clean set passes, each kind of defect is named", () => {
    expect(offerSetProblems(set(), V)).toEqual([]);
    const defective = set({ a: { promise: "We guarantee more sales" }, r: { headline: "Only 99 per month" } });
    const text = offerSetProblems(defective, V).join("\n");
    expect(text).toMatch(/guarantee of a business result/);
    expect(text).toMatch(/the number 99/);
  });
});
