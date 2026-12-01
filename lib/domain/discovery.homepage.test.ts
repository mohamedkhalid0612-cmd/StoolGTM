import { describe, expect, it } from "vitest";
import { acceptOutcome, emptyDiscoveryCounts } from "./discovery";

const fit = [
  { criterion: "industry", value: "dental", matched: true, via: "snippet" },
  { criterion: "country", value: "GB", matched: true },
  { criterion: "niche", value: "dental clinics", matched: true, via: "homepage" },
];
const base = { name: "Acme Dental", domain: "acme-dental.example", country: "GB", source_url: "https://acme-dental.example/about", quote: "Acme is a dental clinic in Leeds", fit, fit_score: 1, matched_count: 3, checked_count: 3 };
const ok = { queries: [{ text: "dental companies in United Kingdom", industry: "Dental", country: "GB" }], counts: { ...emptyDiscoveryCounts(), pages_read: 12, pages_failed: 3 } };

describe("homepage checks: the minimum match and the counts", () => {
  it("keeps via on the fit items and the new counts", () => {
    const out = acceptOutcome({ ...ok, candidates: [base] });
    expect(out?.candidates[0]!.fit.map((f) => f.via)).toEqual(["snippet", undefined, "homepage"]);
    expect(out?.counts).toMatchObject({ pages_read: 12, pages_failed: 3, shortlisted: 1 });
    expect(out?.counts.weak_match).toBeUndefined();
  });

  it("drops a candidate with fewer than 3 matched criteria (re-counted from the fit) and counts it in weak_match", () => {
    const weakFit = fit.map((f, i) => (i === 2 ? { ...f, matched: false } : f));
    const out = acceptOutcome({
      ...ok,
      counts: { ...ok.counts, weak_match: 1 },
      candidates: [base, { ...base, domain: "weak.example", fit: weakFit, matched_count: 3 }, { ...base, domain: "weak2.example", matched_count: 2 }],
    });
    expect(out?.candidates.map((c) => c.domain)).toEqual(["acme-dental.example"]);
    expect(out?.counts.weak_match).toBe(3); // 1 from the logic plus 2 dropped here
    expect(out?.counts.shortlisted).toBe(1);
  });

  it("the weak count appears only when something was dropped or the logic reported one", () => {
    expect(acceptOutcome({ ...ok, candidates: [{ ...base, matched_count: 1 }] })?.counts.weak_match).toBe(1);
  });
});
