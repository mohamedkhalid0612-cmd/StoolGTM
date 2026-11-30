import { describe, expect, it } from "vitest";
import { Candidate, ConfirmShortlistInput, DISCOVERY_RUNS_PER_DAY, DiscoveryState, SHORTLIST_SIZE, SetCandidateRemovedInput, StartDiscoveryInput, discoverySourceOfRecord } from "./discovery";

const candidate = {
  id: "c1", run_id: "r1", rank: 1, name: "Bright Dental", domain: "brightdental.example", country: "GB",
  source_url: "https://brightdental.example/about", quote: "Family dental clinic in Leeds, UK",
  fit: [{ criterion: "industry", value: "dental", matched: true }, { criterion: "country", value: "GB", matched: true }],
  fit_score: 1, matched_count: 2, checked_count: 2, removed: false, gate_result: null, company_id: null, research_started: false,
};

describe("discovery contract (CR-006, D-16, D-17)", () => {
  it("a candidate needs a source page and a quote", () => {
    expect(Candidate.safeParse(candidate).success).toBe(true);
    expect(Candidate.safeParse({ ...candidate, quote: "" }).success).toBe(false);
    expect(Candidate.safeParse({ ...candidate, source_url: "" }).success).toBe(false);
  });
  it("the shortlist is capped and the daily allowance is fixed", () => {
    expect(SHORTLIST_SIZE).toBe(25);
    expect(DISCOVERY_RUNS_PER_DAY).toBe(10);
    expect(Candidate.safeParse({ ...candidate, rank: 26 }).success).toBe(false);
    expect(DiscoveryState.safeParse({ run: null, candidates: [], runs_today: 0, runs_per_day: 4, stale: false }).success).toBe(false);
  });
  it("starting takes no body and confirming needs confirm: true", () => {
    expect(StartDiscoveryInput.safeParse({}).success).toBe(true);
    expect(StartDiscoveryInput.safeParse({ signals: ["hiring", "expansion"] }).success).toBe(true);
    expect(StartDiscoveryInput.safeParse({ signals: ["funding"] }).success).toBe(false);
    expect(StartDiscoveryInput.safeParse({ query: "x" }).success).toBe(false);
    expect(ConfirmShortlistInput.safeParse({ confirm: true }).success).toBe(true);
    expect(ConfirmShortlistInput.safeParse({}).success).toBe(false);
    expect(ConfirmShortlistInput.safeParse({ confirm: false }).success).toBe(false);
    expect(SetCandidateRemovedInput.safeParse({ removed: true }).success).toBe(true);
  });
  it("the source of record names the public page and fits the limit", () => {
    expect(discoverySourceOfRecord("https://x.example/a")).toBe("discovery: https://x.example/a");
    expect(discoverySourceOfRecord("https://x.example/" + "a".repeat(400)).length).toBe(300);
  });
});
