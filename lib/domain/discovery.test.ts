import { describe, expect, it } from "vitest";
import type { Candidate, DiscoveryRun } from "@/lib/contracts";
import { acceptOutcome, buildDiscoveryState, candidateToRawRow, createdCompany, dedupeSignals, emptyDiscoveryCounts, isStale, tallyResults, toConfirm } from "./discovery";

const fit = [{ criterion: "industry", value: "dental", matched: true, via: "snippet" }, { criterion: "country", value: "GB", matched: true }, { criterion: "niche", value: "dental clinics", matched: true, via: "homepage" }];
const base = { name: "Acme Dental", domain: "acme-dental.example", country: "GB", source_url: "https://acme-dental.example/about", quote: "Acme is a dental clinic in Leeds", fit, fit_score: 1, matched_count: 3, checked_count: 3 };
const run = (over: Partial<DiscoveryRun> = {}): DiscoveryRun => ({ id: "r1", icp_version: 2, offer_id: "o1", status: "SHORTLISTED", queries: [], counts: emptyDiscoveryCounts(), message: null, created_at: "2026-12-01T00:00:00Z", confirmed_at: null, ...over });
const cand = (rank: number, over: Partial<Candidate> = {}): Candidate => ({ ...base, id: `c${rank}`, run_id: "r1", rank, domain: `firm${rank}.example`, removed: false, gate_result: null, company_id: null, research_started: false, ...over }) as Candidate;

describe("isStale", () => {
  it("is fresh only when the ICP version and the offer both match", () => {
    expect(isStale(run(), { icp_version: 2, offer_id: "o1" })).toBe(false);
    expect(isStale(run(), { icp_version: 3, offer_id: "o1" })).toBe(true);
    expect(isStale(run(), { icp_version: 2, offer_id: "o2" })).toBe(true);
    expect(isStale(run(), null)).toBe(true);
  });
});

describe("buildDiscoveryState", () => {
  it("sorts by rank, clamps runs_today to the allowance and is never stale without a run", () => {
    const s = buildDiscoveryState({ run: run(), candidates: [cand(3), cand(1), cand(2)], runsToday: 99, current: { icp_version: 2, offer_id: "o1" } });
    expect(s.candidates.map((c) => c.rank)).toEqual([1, 2, 3]);
    expect(s.runs_today).toBe(10);
    expect(s.stale).toBe(false);
    const none = buildDiscoveryState({ run: null, candidates: [cand(1)], runsToday: 0, current: null });
    expect(none).toMatchObject({ run: null, candidates: [], stale: false });
  });
});

describe("acceptOutcome", () => {
  const ok = { queries: [{ text: "dental companies in United Kingdom", industry: "Dental", country: "GB" }], counts: emptyDiscoveryCounts() };
  it("keeps a valid candidate, lower-cases the domain, renumbers ranks and sets shortlisted", () => {
    const out = acceptOutcome({ ...ok, candidates: [{ ...base, domain: "ACME-Dental.example", rank: 7, extra: "x" }] });
    expect(out?.candidates).toHaveLength(1);
    expect(out?.candidates[0]).toMatchObject({ rank: 1, domain: "acme-dental.example" });
    expect(out?.candidates[0]).not.toHaveProperty("extra");
    expect(out?.counts.shortlisted).toBe(1);
  });
  it("drops candidates without a quote, a source or a domain, and repeated domains", () => {
    const out = acceptOutcome({ ...ok, candidates: [{ ...base, quote: "" }, { ...base, source_url: "" }, { ...base, domain: "" }, base, { ...base, rank: 2 }] });
    expect(out?.candidates).toHaveLength(1);
  });
  it("keeps at most 25 and rejects a bad shape", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ...base, domain: `firm${i}.example`, rank: i + 1 }));
    expect(acceptOutcome({ ...ok, candidates: many })?.candidates).toHaveLength(25);
    expect(acceptOutcome({ queries: "x", candidates: [], counts: {} })).toBeNull();
    expect(acceptOutcome({ ...ok, candidates: [], counts: { raw: -1 } })).toBeNull();
    expect(acceptOutcome({ ...ok, queries: Array.from({ length: 5 }, () => ok.queries[0]), candidates: [] })).toBeNull();
  });
});

describe("confirm planning", () => {
  it("candidateToRawRow records the public page as the source and carries no contact or attestation", () => {
    const row = candidateToRawRow(cand(1), "2026-12-01");
    expect(row).toEqual({ company_name: "Acme Dental", domain: "firm1.example", country: "GB", source_of_record: "discovery: https://acme-dental.example/about", collected_on: "2026-12-01" });
    expect(candidateToRawRow(cand(1, { country: null }), "2026-12-01").country).toBe("");
  });
  it("toConfirm skips removed and already decided candidates, in rank order", () => {
    const list = [cand(3), cand(1, { removed: true }), cand(2, { gate_result: "ACCEPTED" }), cand(4)];
    expect(toConfirm(list).map((c) => c.rank)).toEqual([3, 4]);
  });
  it("tallyResults ignores removed candidates and zero counts", () => {
    const t = tallyResults([cand(1, { gate_result: "ACCEPTED", research_started: true }), cand(2, { gate_result: "DUPLICATE" }), cand(3, { removed: true }), cand(4, { gate_result: "ACCEPTED" })]);
    expect(t).toEqual({ results: { ACCEPTED: 2, DUPLICATE: 1 }, research_started: 1 });
  });
  it("createdCompany is false for invalid rows and duplicates only", () => {
    expect(["ACCEPTED", "ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT"].every((r) => createdCompany(r as never))).toBe(true);
    expect(createdCompany("DUPLICATE")).toBe(false);
    expect(createdCompany("REJECTED_INVALID")).toBe(false);
  });
});

describe("signals and staleness", () => {
  it("dedupeSignals keeps each word once, in order", () => {
    expect(dedupeSignals(["hiring", "expansion", "hiring"])).toEqual(["hiring", "expansion"]);
    expect(dedupeSignals([])).toEqual([]);
  });
  it("a run with signals is stale by the ICP version and the offer only", () => {
    const r = { ...run(), signals: ["hiring" as const] };
    expect(isStale(r, { icp_version: 2, offer_id: "o1" })).toBe(false);
    expect(isStale(r, { icp_version: 3, offer_id: "o1" })).toBe(true);
  });
});
