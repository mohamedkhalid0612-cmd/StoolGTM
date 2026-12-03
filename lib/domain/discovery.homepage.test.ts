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

  it("drops a candidate with no matched criterion (re-counted from the fit) and counts it in weak_match; a partial match (1 or 2) stays", () => {
    const noneFit = fit.map((f) => ({ ...f, matched: false }));
    const partialFit = fit.map((f, i) => (i === 2 ? { ...f, matched: false } : f));
    const out = acceptOutcome({
      ...ok,
      counts: { ...ok.counts, weak_match: 1 },
      candidates: [base, { ...base, domain: "none.example", fit: noneFit, matched_count: 3 }, { ...base, domain: "none2.example", matched_count: 0 }, { ...base, domain: "partial.example", fit: partialFit, matched_count: 2 }],
    });
    expect(out?.candidates.map((c) => c.domain)).toEqual(["acme-dental.example", "partial.example"]);
    expect(out?.counts.weak_match).toBe(3); // 1 from the logic plus 2 dropped here
    expect(out?.counts.shortlisted).toBe(2);
  });

  it("the weak count appears only when something was dropped or the logic reported one", () => {
    expect(acceptOutcome({ ...ok, candidates: [{ ...base, matched_count: 0 }] })?.counts.weak_match).toBe(1);
  });
});
