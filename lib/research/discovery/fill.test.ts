import { describe, expect, it } from "vitest";
import { SHORTLIST_SIZE } from "../../contracts/discovery";
import { ctx } from "./test-helpers";
import { runDiscovery } from "./run";
import type { PageReader } from "./homepage";

/** Owner request 2026-12-03: the list shows up to 25 companies; strong ones first, the best of the others fill the rest, marked by their own rows. */
const NICHE = "cosmetic dentistry clinics";
const context = (extra: Record<string, unknown> = {}) => ctx({ industries: ["Dental clinics"], countries: ["GB"], niche: NICHE, employees_min: 10, employees_max: 100, ...extra });
const list = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `https://co-${i}.example/about`, title: `Co ${i}`, snippet: "Family run dental clinics in England." }));
const search = (l: ReturnType<typeof list>) => ({ search: async () => l });
const reader = (pages: Record<string, string>): PageReader => ({ read: async (u) => (u in pages ? { text: pages[u] } : { skipped: "ROBOTS" }) });

describe("fill the shortlist to 25", () => {
  it("strong companies come first; partial matches, no-contact and unreadable companies fill after them, with their own rows; a size outside the range never fills", async () => {
    const pages: Record<string, string> = {
      "https://co-0.example/": `${NICHE}. A team of 40 employees. Contact us.`, // strong: industry, niche, country, size + contact
      "https://co-1.example/": "Dental clinics. Contact us.", // partial: no niche on the page (2 criteria), contact route
      "https://co-2.example/": `${NICHE}. A team of 40 employees. Our story.`, // criteria ok, no contact route anywhere
      "https://co-2.example/contact": "Nothing.",
      "https://co-3.example/": `${NICHE}. We have 5,000 employees. Contact us.`, // size outside: never shown
      // co-4: robots, snippet shows industry + country only
    };
    const o = await runDiscovery(context(), search(list(5)), { pageReader: reader(pages) });
    const names = o.candidates.map((c) => c.domain);
    expect(names[0]).toBe("co-0.example");
    expect(names).not.toContain("co-3.example");
    expect(names.sort()).toEqual(["co-0.example", "co-1.example", "co-2.example", "co-4.example"]);
    const by = (d: string) => o.candidates.find((c) => c.domain === d)!;
    expect(by("co-2.example").fit.find((f) => f.criterion === "contact")).toMatchObject({ matched: false, value: "none found" });
    expect(by("co-4.example").fit.find((f) => f.criterion === "contact")).toMatchObject({ matched: false, value: "page could not be read" });
    expect(o.candidates.map((c) => c.rank)).toEqual([1, 2, 3, 4]);
    expect(o.counts.shortlisted).toBe(4);
    expect(o.counts.weak_match).toBe(1); // co-3
    const c = o.counts;
    expect(c.not_a_company + c.own_domain + c.excluded + c.no_quote + c.duplicates_in_run + (c.weak_match ?? 0) + c.shortlisted).toBe(c.raw);
  });

  it("never more than SHORTLIST_SIZE; the strong ones keep their place and the extra fillers are counted as weak", async () => {
    // three countries = three searches of 20 results each: a pool of 60 companies (the homepage reads are capped at 25, the rest are judged on their snippets)
    const many = { search: async (q: { country: string }) => Array.from({ length: 20 }, (_, i) => ({ url: `https://co-${q.country.toLowerCase()}-${i}.example/about`, title: `Co ${i}`, snippet: "Family run dental clinics in England." })) };
    const pages: Record<string, string> = {};
    for (const cc of ["gb", "de", "fr"]) for (let i = 0; i < 20; i++) pages[`https://co-${cc}-${i}.example/`] = cc === "gb" && i < 3 ? `${NICHE}. 40 employees. Contact us.` : "Dental clinics. Contact us.";
    const o = await runDiscovery(context({ countries: ["GB", "DE", "FR"] }), many, { pageReader: reader(pages) });
    expect(o.candidates).toHaveLength(SHORTLIST_SIZE);
    expect(o.candidates.slice(0, 3).map((c) => c.matched_count >= 3)).toEqual([true, true, true]);
    const c = o.counts;
    expect(c.not_a_company + c.own_domain + c.excluded + c.no_quote + c.duplicates_in_run + (c.weak_match ?? 0) + c.shortlisted).toBe(c.raw);
  });

  it("fillShortlist: false keeps only the strong companies", async () => {
    const pages: Record<string, string> = { "https://co-0.example/": `${NICHE}. 40 employees. Contact us.`, "https://co-1.example/": "Dental clinics. Contact us." };
    const o = await runDiscovery(context(), search(list(2)), { pageReader: reader(pages), fillShortlist: false, minMatchedCriteria: 3 });
    expect(o.candidates.map((c) => c.domain)).toEqual(["co-0.example"]);
  });
});
