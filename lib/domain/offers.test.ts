import { describe, expect, it } from "vitest";
import { GUARANTEE_LABEL, type IcpProfile, type IcpVersion, type Offer } from "@/lib/contracts";
import { buildLeadGenContext, canRegenerate, currentSelection, currentSelectionSet, groundBasedOn, icpToOfferInput, kindsToMake, offersState, sanitizePricing, selectionBlock, stampRiskReversal, toOffer, contentOf, type OfferRow, type OfferSelectionRow } from "./offers";

const NOW = "2026-11-26T10:00:00.000Z";
const item = (text: string, label: "FROM_YOU" | "VERIFIED_ON_SITE" = "FROM_YOU") => (label === "FROM_YOU" ? { text, label } : { text, label, snippet: text, source_url: "https://x.example/a" });
const profile = (over: Partial<IcpProfile> = {}): IcpProfile => ({ offering: [], customer_type: null, pain_points: [], desired_outcomes: [], buying_triggers: [], decision_roles: [], objections: [], purchasing: [], ...over });
const icp = (version: number, over: Partial<IcpVersion> = {}): IcpVersion => ({
  id: `i${version}`,
  version,
  criteria: { industries: ["Dental clinics"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 },
  source: "manual",
  evidence: [],
  complete: true,
  created_by: null,
  created_at: NOW,
  ...over,
});
const row = (kind: OfferRow["kind"], version: number, id = `${kind}-${version}`): OfferRow => ({
  id,
  icp_version: version,
  kind,
  content: { kind, name: "N", headline: "H", description: "D", customer_benefits: [], deliverables: [], limitations: [], cta: "Call", based_on: [], ...(kind === "REGULAR" ? { pricing_model: null } : kind === "NO_BRAINER_A" ? { promise: "P", risk_reversal: rr() } : { value_stack: ["V"], risk_reversal: rr() }) },
  status: "DRAFT",
  created_by: null,
  created_at: NOW,
  updated_at: NOW,
});
const rr = () => ({ type: "REVISIONS", description: "We revise until it matches the brief.", conditions: ["Within 30 days of delivery."], requires_approval: true, label: GUARANTEE_LABEL });
const all = (v: number) => [row("NO_BRAINER_A", v), row("NO_BRAINER_B", v), row("REGULAR", v)];

describe("icpToOfferInput", () => {
  it("refuses an incomplete ICP and flags missing problems", () => {
    expect(icpToOfferInput(icp(1, { complete: false }))).toBeNull();
    const none = icpToOfferInput(icp(1, { profile: profile() }))!;
    expect(none.hasProblems).toBe(false);
    expect(icpToOfferInput(icp(1, { profile: profile({ desired_outcomes: [item("Faster close")] }) }))!.hasProblems).toBe(true);
  });
  it("an older version without a profile gets an empty one", () => {
    expect(icpToOfferInput(icp(1))!.profile.pain_points).toEqual([]);
  });
});

describe("grounding and pricing", () => {
  const p = profile({ pain_points: [item("Late accounts")], purchasing: [item("From 300 per month"), item("Annual contracts", "VERIFIED_ON_SITE")] });
  it("keeps only based_on items that exist (case-insensitive) and uses the ICP's own spelling", () => {
    expect(groundBasedOn([{ section: "pain_points", text: "late ACCOUNTS" }, { section: "pain_points", text: "invented" }, { section: "objections", text: "Late accounts" }], p)).toEqual([{ section: "pain_points", text: "Late accounts" }]);
  });
  it("pricing comes only from a From-you purchasing item", () => {
    expect(sanitizePricing("from 300 per month", p)).toBe("From 300 per month");
    expect(sanitizePricing("Annual contracts", p)).toBeNull(); // verified from the site, not the user's own price
    expect(sanitizePricing("99 a month", p)).toBeNull();
    expect(sanitizePricing(null, p)).toBeNull();
  });
});

describe("stampRiskReversal", () => {
  it("overrides the flag and label; leaves offers without a risk reversal alone", () => {
    const out = stampRiskReversal({ risk_reversal: { requires_approval: false, label: "x", type: "REVISIONS" } }) as { risk_reversal: Record<string, unknown> };
    expect(out.risk_reversal).toMatchObject({ requires_approval: true, label: GUARANTEE_LABEL });
    expect(stampRiskReversal({ a: 1 })).toEqual({ a: 1 });
  });
});

describe("stale rule", () => {
  it("shows the current version's offers; an older set only when none exist for the current one, marked stale", () => {
    expect(offersState({ currentVersion: 2, rows: [...all(1), ...all(2)], selectedOfferIds: [] })).toMatchObject({ icp_version: 2, stale: false });
    const stale = offersState({ currentVersion: 2, rows: all(1), selectedOfferIds: ["NO_BRAINER_A-1"] });
    expect(stale).toMatchObject({ icp_version: 1, stale: true, selected_offer_id: null });
    expect(stale.offers.map((o) => o.kind)).toEqual(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"]);
  });
  it("an offer that cannot be read is counted, not silently dropped", () => {
    const bad = { ...row("REGULAR", 1), content: { kind: "REGULAR" } } as OfferRow;
    const st = offersState({ currentVersion: 1, rows: [row("NO_BRAINER_A", 1), row("NO_BRAINER_B", 1), bad], selectedOfferIds: [] });
    expect(st.offers).toHaveLength(2);
    expect(st.unreadable).toBe(1);
    expect(offersState({ currentVersion: 1, rows: all(1), selectedOfferIds: [] }).unreadable).toBe(0);
  });
  it("no ICP: nothing shown; a selection that is not among the shown offers is ignored", () => {
    expect(offersState({ currentVersion: null, rows: [], selectedOfferIds: [] })).toMatchObject({ icp_version: null, offers: [], stale: false });
    expect(offersState({ currentVersion: 1, rows: all(1), selectedOfferIds: ["gone"] }).selected_offer_id).toBeNull();
    expect(offersState({ currentVersion: 1, rows: all(1), selectedOfferIds: ["REGULAR-1"] }).selected_offer_id).toBe("REGULAR-1");
  });
});

describe("kinds and selection rules", () => {
  it("kindsToMake: none or empty is all three, in fixed order, without duplicates", () => {
    expect(kindsToMake(undefined)).toHaveLength(3);
    expect(kindsToMake([])).toHaveLength(3);
    expect(kindsToMake(["REGULAR", "NO_BRAINER_A", "REGULAR"])).toEqual(["NO_BRAINER_A", "REGULAR"]);
  });
  it("canRegenerate needs the other kinds to exist for that version", () => {
    expect(canRegenerate(["NO_BRAINER_B"], all(1), 1)).toBe(true);
    expect(canRegenerate(["NO_BRAINER_B"], all(1), 2)).toBe(false);
    expect(canRegenerate(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"], [], 2)).toBe(true);
  });
  it("currentSelection is the newest row of that version only", () => {
    const s = (id: string, v: number, at: string): OfferSelectionRow => ({ id, icp_version: v, offer_id: id, offer_kind: "REGULAR", selected_by: null, selected_at: at });
    const rows = [s("a", 1, "2026-01-01T00:00:00Z"), s("b", 1, "2026-01-02T00:00:00Z"), s("c", 2, "2026-01-03T00:00:00Z")];
    expect(currentSelection(rows, 1)!.offer_id).toBe("b");
    expect(currentSelection(rows, 3)).toBeNull();
  });
  it("selectionBlock: only an offer of the current version can be chosen", () => {
    expect(selectionBlock({ icp_version: 2 }, 2)).toBeNull();
    expect(selectionBlock({ icp_version: 1 }, 2)).toMatch(/earlier version/);
    expect(selectionBlock({ icp_version: 1 }, null)).toMatch(/Finish your ICP/);
  });
});

describe("toOffer and the hand-off", () => {
  it("round-trips an offer through its stored content, and drops a row that no longer fits the contract", () => {
    const o = toOffer(row("NO_BRAINER_A", 1))!;
    expect(o.kind).toBe("NO_BRAINER_A");
    expect(toOffer({ ...row("REGULAR", 1), content: { kind: "REGULAR" } })).toBeNull();
    const back = contentOf(o);
    expect(back).not.toHaveProperty("id");
    expect(back).not.toHaveProperty("status");
  });
  it("LeadGenContext carries the offer, criteria, qualification and profile; qualification is rebuilt for older versions", () => {
    const o = toOffer(row("REGULAR", 1)) as Offer;
    const ctx = buildLeadGenContext(icp(1, { profile: profile({ pain_points: [item("Late accounts")] }) }), o)!;
    expect(ctx.offer.id).toBe(o.id);
    expect(ctx.qualification.map((q) => q.from)).toEqual(["industries", "countries"]);
    expect(ctx.profile.pain_points[0]!.text).toBe("Late accounts");
    expect(buildLeadGenContext(icp(1, { complete: false }), o)).toBeNull();
  });
});

describe("the selection set (one or two offers written together)", () => {
  const sel = (id: string, at: string, version = 1) => ({ id: `s-${id}-${at}`, icp_version: version, offer_id: id, offer_kind: "REGULAR" as const, selected_by: null, selected_at: at });
  it("is every row with the newest time; older rows are history", () => {
    const rows = [sel("a", "2026-11-30T10:00:00.000Z"), sel("b", "2026-11-30T11:00:00.000Z"), sel("c", "2026-11-30T11:00:00.000Z")];
    expect(currentSelectionSet(rows, 1).map((r) => r.offer_id).sort()).toEqual(["b", "c"]);
    expect(currentSelectionSet(rows, 2)).toEqual([]);
  });
  it("offersState lists the selected offers in the order of the kinds, and none when stale", () => {
    const st = offersState({ currentVersion: 1, rows: all(1), selectedOfferIds: ["REGULAR-1", "NO_BRAINER_A-1"] });
    expect(st.selected_offer_ids).toEqual(["NO_BRAINER_A-1", "REGULAR-1"]);
    expect(st.selected_offer_id).toBe("NO_BRAINER_A-1");
    expect(offersState({ currentVersion: 2, rows: all(1), selectedOfferIds: ["REGULAR-1"] }).selected_offer_ids).toEqual([]);
  });
});
