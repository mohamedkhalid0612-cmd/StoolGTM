// CR-007 (M4d) contract rules: three kinds, guarantees that need approval and conditions, no outcome-guarantee type, fixed label.
import { describe, expect, it } from "vitest";
import { EditOfferInput, GUARANTEE_LABEL, GenerateOffersInput, LeadGenContext, OFFER_BADGE, OFFER_KINDS, Offer, OffersState, RiskReversal, RiskReversalType, SelectOfferInput } from "./index";

const ts = "2026-11-26T10:00:00.000Z";
const meta = { id: "o1", icp_version: 2, status: "DRAFT" as const, created_at: ts, updated_at: ts };
const rr = { type: "REVISIONS" as const, description: "Free revisions until the agreed requirements are met.", conditions: ["Applies to the agreed scope only, within 30 days of delivery."], requires_approval: true as const, label: GUARANTEE_LABEL };
const base = { name: "Launch sprint", headline: "A site that books calls", description: "We build it.", cta: "Book a call" };

describe("three kinds", () => {
  it("there are exactly three kinds with a badge each", () => {
    expect(OFFER_KINDS).toEqual(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"]);
    expect(OFFER_BADGE.NO_BRAINER_A).toBe("Outcome-Focused");
    expect(OFFER_BADGE.NO_BRAINER_B).toBe("Reduced-Risk / Value-Stacked");
    expect(OFFER_BADGE.REGULAR).toBe("Standard Offer");
  });
  it("accepts each kind with its own fields", () => {
    expect(Offer.safeParse({ ...meta, ...base, kind: "NO_BRAINER_A", promise: "A working booking flow", risk_reversal: rr }).success).toBe(true);
    expect(Offer.safeParse({ ...meta, ...base, kind: "NO_BRAINER_B", value_stack: ["Audit", "Build", "Training"], risk_reversal: rr }).success).toBe(true);
    expect(Offer.safeParse({ ...meta, ...base, kind: "REGULAR" }).success).toBe(true);
  });
  it("a no-brainer needs a risk reversal and B needs a value stack", () => {
    expect(Offer.safeParse({ ...meta, ...base, kind: "NO_BRAINER_A", promise: "x" }).success).toBe(false);
    expect(Offer.safeParse({ ...meta, ...base, kind: "NO_BRAINER_B", value_stack: [], risk_reversal: rr }).success).toBe(false);
  });
});

describe("guarantee safety in the shape", () => {
  it("a risk reversal always requires approval and carries the fixed label", () => {
    expect(RiskReversal.safeParse(rr).success).toBe(true);
    expect(RiskReversal.safeParse({ ...rr, requires_approval: false }).success).toBe(false);
    expect(RiskReversal.safeParse({ ...rr, label: "Guaranteed" }).success).toBe(false);
  });
  it("conditions are required: a guarantee without them is refused", () => {
    expect(RiskReversal.safeParse({ ...rr, conditions: [] }).success).toBe(false);
    expect(RiskReversal.safeParse({ ...rr, conditions: ["short"] }).success).toBe(false);
  });
  it("there is no type for a result outcome (revenue, leads, rankings, sales, profit)", () => {
    for (const t of ["REVENUE_GUARANTEE", "LEADS_GUARANTEE", "RANKING_GUARANTEE", "SALES_GUARANTEE", "PROFIT_GUARANTEE", "RESULTS_GUARANTEE"]) {
      expect(RiskReversalType.safeParse(t).success, t).toBe(false);
    }
  });
});

describe("regular offer pricing", () => {
  it("pricing is null unless the user gave it", () => {
    const o = Offer.parse({ ...meta, ...base, kind: "REGULAR" });
    expect(o.kind === "REGULAR" && o.pricing_model).toBeNull();
  });
});

describe("requests and state", () => {
  it("regenerate one offer names real kinds only", () => {
    expect(GenerateOffersInput.safeParse({ kinds: ["NO_BRAINER_B"] }).success).toBe(true);
    expect(GenerateOffersInput.safeParse({ kinds: ["PREMIUM"] }).success).toBe(false);
  });
  it("an edit cannot set the label or the approval flag, and must change something", () => {
    expect(EditOfferInput.safeParse({}).success).toBe(false);
    expect(EditOfferInput.safeParse({ headline: "New" }).success).toBe(true);
    const parsed = EditOfferInput.parse({ risk_reversal: { description: "Free revisions for the agreed scope.", requires_approval: false, label: "x" } as never });
    expect(Object.keys(parsed.risk_reversal ?? {})).not.toContain("requires_approval");
    expect(Object.keys(parsed.risk_reversal ?? {})).not.toContain("label");
  });
  it("selecting needs a confirmation", () => {
    expect(SelectOfferInput.safeParse({ offer_id: "o1", confirm: true }).success).toBe(true);
    expect(SelectOfferInput.safeParse({ offer_id: "o1" }).success).toBe(false);
    expect(SelectOfferInput.safeParse({ offer_id: "o1", confirm: false }).success).toBe(false);
  });
  it("the state can be empty and the hand-off carries the offer with the ICP", () => {
    expect(OffersState.safeParse({ current_icp_version: null, icp_version: null, offers: [], selected_offer_id: null, stale: false }).success).toBe(true);
    const offer = Offer.parse({ ...meta, ...base, kind: "REGULAR" });
    const ctx = LeadGenContext.safeParse({ icp_version: 2, offer, criteria: { industries: ["Dental clinics"], countries: ["DE"], signals: [], exclusions: [] }, qualification: [], profile: {} });
    expect(ctx.success).toBe(true);
  });
});

describe("selecting one or two offers (owner request 2026-11-30)", () => {
  it("accepts one id, or one or two ids, and refuses none, three, or both forms", async () => {
    const { SelectOfferInput } = await import("./offers");
    expect(SelectOfferInput.safeParse({ offer_id: "a", confirm: true }).success).toBe(true);
    expect(SelectOfferInput.safeParse({ offer_ids: ["a"], confirm: true }).success).toBe(true);
    expect(SelectOfferInput.safeParse({ offer_ids: ["a", "b"], confirm: true }).success).toBe(true);
    expect(SelectOfferInput.safeParse({ offer_ids: [], confirm: true }).success).toBe(false);
    expect(SelectOfferInput.safeParse({ offer_ids: ["a", "b", "c"], confirm: true }).success).toBe(false);
    expect(SelectOfferInput.safeParse({ offer_id: "a", offer_ids: ["b"], confirm: true }).success).toBe(false);
    expect(SelectOfferInput.safeParse({ offer_ids: ["a"] }).success).toBe(false);
  });
});
