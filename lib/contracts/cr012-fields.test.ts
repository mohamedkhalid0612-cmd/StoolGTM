import { describe, expect, it } from "vitest";
import { CompanySummary } from "./company";
import { IcpState, IcpVersion } from "./icp";
import { OffersState } from "./offers";

/** CR-012 decision 15: four optional additions to existing responses. Today's responses must keep parsing unchanged. */
describe("CR-012 additions to existing routes", () => {
  const version = {
    id: "v1",
    version: 1,
    criteria: { industries: ["Logistics"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 },
    created_by: "0b0b0b0b-0000-4000-8000-000000000001",
    created_at: "2026-12-08T10:00:00.000Z",
  };

  it("an ICP version may carry the saver's email (ICP choice H1)", () => {
    expect(IcpVersion.safeParse(version).success).toBe(true);
    expect(IcpVersion.parse({ ...version, created_by_email: "asha@acme.example" }).created_by_email).toBe("asha@acme.example");
    expect(IcpVersion.parse({ ...version, created_by_email: null }).created_by_email).toBeNull();
    expect(IcpVersion.safeParse({ ...version, created_by_email: 5 }).success).toBe(false);
  });

  it("the ICP state may carry the website reads used in 24 hours (admins only)", () => {
    const state = { current: version, versions: [version] };
    expect(IcpState.safeParse(state).success).toBe(true);
    expect(IcpState.parse({ ...state, website_reads: { used: 2, limit: 5 } }).website_reads).toEqual({ used: 2, limit: 5 });
    expect(IcpState.safeParse({ ...state, website_reads: { used: -1, limit: 5 } }).success).toBe(false);
    expect(IcpState.safeParse({ ...state, website_reads: { used: 1, limit: 0 } }).success).toBe(false);
  });

  it("the offers state may carry the drafts used in 24 hours (Offers choice D1)", () => {
    const state = { current_icp_version: 1, icp_version: 1, offers: [], selected_offer_id: null, stale: false };
    expect(OffersState.safeParse(state).success).toBe(true);
    expect(OffersState.parse({ ...state, drafts: { used: 4, limit: 10 } }).drafts).toEqual({ used: 4, limit: 10 });
    expect(OffersState.safeParse({ ...state, drafts: { used: -1, limit: 10 } }).success).toBe(false);
  });

  it("a held company may say who placed the hold and when (Holds and Lists choice 2 A)", () => {
    const company = { id: "c1", name: "Acme", domain: "acme.example", country: "GB", employees: null, status: "ON_HOLD", hold_reason: "MANUAL", possible_duplicate_of: null, created_at: "2026-12-01T10:00:00.000Z" };
    expect(CompanySummary.safeParse(company).success).toBe(true);
    for (const placed_by of ["you", "teammate", "automatic"]) expect(CompanySummary.parse({ ...company, open_hold: { placed_by, placed_at: "2026-12-02T09:00:00.000Z" } }).open_hold?.placed_by).toBe(placed_by);
    expect(CompanySummary.safeParse({ ...company, open_hold: { placed_by: "asha@acme.example", placed_at: "2026-12-02T09:00:00.000Z" } }).success).toBe(false);
  });
});
