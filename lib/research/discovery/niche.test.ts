/** The owner's one chosen niche (owner request 2026-11-30): queries, fit, ranking, mock. */
import { describe, expect, it } from "vitest";
import { MAX_QUERIES_PER_RUN, Candidate, DiscoveryQuery } from "../../contracts/discovery";
import { evaluateFit, rankCandidates } from "./fit";
import { MOCK_OWN_DOMAIN, createMockSearch, nicheOf } from "./mock";
import { buildQueries } from "./query";
import { runDiscovery } from "./run";
import { ctx } from "./test-helpers";

const NICHE = "cosmetic dentistry clinics";
const fit = (snippet: string, niche: string | undefined, extra: Record<string, unknown> = {}, title = "Acme", host = "acme.example") =>
  evaluateFit({ title, snippet, host, criteria: { industries: ["Dental clinics"], countries: ["GB"], niche, ...extra } as never });

describe("buildQueries with a niche", () => {
  it("no niche: exactly as before", () => {
    expect(buildQueries({ industries: ["Dental clinics"], countries: ["GB"] })[0].text).toBe('Dental clinics company "about us" "contact us" United Kingdom');
    expect(buildQueries({ industries: ["Dental clinics"], countries: ["GB"], niche: undefined })[0].text).toBe('Dental clinics company "about us" "contact us" United Kingdom');
    expect(buildQueries({ industries: ["Dental clinics"], countries: ["GB"], niche: "  " })[0].text).toBe('Dental clinics company "about us" "contact us" United Kingdom');
  });
  it("the query is built around the niche; the industry field stays the contract's industry", () => {
    const [q] = buildQueries({ industries: ["Dental clinics"], countries: ["GB"], niche: NICHE });
    expect(q).toEqual({ text: 'cosmetic dentistry clinics company "about us" "contact us" United Kingdom', industry: "Dental clinics", country: "GB" });
    expect(DiscoveryQuery.safeParse(q).success).toBe(true);
  });
  it("with a niche the query is the niche alone: the industry is not added, even when the niche carries none of its words (live check 2026-11-30)", () => {
    const [q] = buildQueries({ industries: ["Accounting firms"], countries: ["GB"], niche: "cloud bookkeeping startups" });
    expect(q.text).toBe('cloud bookkeeping startups company "about us" "contact us" United Kingdom');
    expect(buildQueries({ industries: ["Startups"], countries: ["IN"], niche: "B2B software companies" })[0].text).toBe('B2B software companies company "about us" "contact us" India');
    expect(buildQueries({ industries: ["Accounting firms"], countries: ["GB"], niche: "tax accountants" })[0].text).toBe('tax accountants company "about us" "contact us" United Kingdom');
    expect(buildQueries({ industries: ["Dental clinics"], countries: ["GB"], niche: "Dentistry" })[0].text).toBe('Dentistry company "about us" "contact us" United Kingdom');
  });
  it("still at most 4 queries, round robin, deduped (two industries with the same niche text are asked once)", () => {
    const q = buildQueries({ industries: ["Dental clinics", "Dental practices", "Orthodontists"], countries: ["GB", "DE"], niche: NICHE });
    expect(q.length).toBeLessThanOrEqual(MAX_QUERIES_PER_RUN);
    expect(new Set(q.map((x) => `${x.text}|${x.country}`)).size).toBe(q.length);
    const many = buildQueries({ industries: ["Aaa", "Bbb", "Ccc"], countries: ["GB", "DE", "FR", "US", "ES"], niche: "special thing" });
    expect(many).toHaveLength(MAX_QUERIES_PER_RUN);
    expect(new Set(many.map((x) => x.industry)).size).toBe(3);
  });
  it("the niche is sanitised like the other parts: quotes, operators, leading hyphens and length", () => {
    const [q] = buildQueries({ industries: ["Dental clinics"], countries: ["GB"], niche: 'cosmetic "dentistry" -site:evil.example' });
    expect(q.text).toBe('cosmetic dentistry site evil.example company "about us" "contact us" United Kingdom');
    expect(buildQueries({ industries: ["Dental clinics"], countries: ["GB"], niche: "x".repeat(100) })[0].text.length).toBeLessThanOrEqual(300);
    expect(buildQueries({ industries: ["Dental clinics"], countries: ["GB"], niche: '""' })[0].text).toBe('Dental clinics company "about us" "contact us" United Kingdom'); // nothing left of it
  });
});

describe("evaluateFit with a niche", () => {
  it("no niche: no niche item, counts unchanged", () => {
    const r = fit("Dental clinic in England", undefined);
    expect(r.fit.map((f) => f.criterion)).toEqual(["industry", "country"]);
    expect(r).toMatchObject({ checked_count: 2, niche_level: 0 });
  });
  it("a niche adds one checked criterion with the niche text as its value", () => {
    const r = fit("Cosmetic dentistry clinic in England", NICHE);
    expect(r.fit.map((f) => [f.criterion, f.matched])).toEqual([["industry", true], ["niche", true], ["country", true]]);
    expect(r.fit[1].value).toBe(NICHE);
    expect(r).toMatchObject({ checked_count: 3, matched_count: 3, fit_score: 1, niche_level: 2 });
  });
  it("whole niche phrase (level 2) is stronger than some of its words (level 1)", () => {
    expect(fit("Cosmetic dentistry clinics in England", NICHE).niche_level).toBe(2);
    expect(fit("A clinic offering cosmetic dental work in England", NICHE).niche_level).toBe(1);
    expect(fit("A family dental clinic in England", NICHE).niche_level).toBe(0); // the narrowing word "cosmetic" is missing: some words are not enough
    expect(fit("Cosmetic dentists and clinics in England", NICHE).niche_level).toBe(1); // every word, not as a phrase
    expect(fit("A veterinary clinic in England", NICHE).niche_level).toBe(0);
  });
  it("an industry-only match leaves the niche unmatched and lowers the score", () => {
    const r = fit("Dental clinic in England", "orthodontic braces specialists");
    expect(r.fit.find((f) => f.criterion === "niche")?.matched).toBe(false);
    expect(r).toMatchObject({ checked_count: 3, matched_count: 2, fit_score: 0.67, niche_level: 0 });
  });
  it("niche is not a filter: provenance is still an industry, niche or country term in the quote", () => {
    expect(fit("Dental clinic in England", "orthodontic braces specialists").quote_shows_criterion).toBe(true);
    expect(fit("Welcome to our site", NICHE).quote_shows_criterion).toBe(false);
    // a niche term alone in the quote satisfies provenance even when no industry word is there
    const r = evaluateFit({ title: "", snippet: "Braces and aligner specialists", host: "a.example", criteria: { industries: ["Dental clinics"], countries: ["GB"], niche: "braces aligner specialists" } as never });
    expect(r.quote_shows_criterion).toBe(true);
    expect(r.fit.find((f) => f.criterion === "niche")?.matched).toBe(true);
  });
  it("a niche term only in the title counts for the chip but not for provenance", () => {
    const r = fit("Welcome to our site, opening hours below", NICHE, {}, "Cosmetic dentistry clinics");
    expect(r.fit.find((f) => f.criterion === "niche")?.matched).toBe(true);
    expect(r.quote_shows_criterion).toBe(false);
  });
  it("niche chips come with size when the ICP states a range", () => {
    const r = fit("Cosmetic dentistry clinics in England. 40 employees.", NICHE, { employees_min: 10, employees_max: 100 });
    expect(r.fit.map((f) => f.criterion)).toEqual(["industry", "niche", "country", "size"]);
    expect(r.checked_count).toBe(4);
  });
});

describe("ranking: a niche match ranks above an industry-only match", () => {
  const c = (id: string, fit_score: number, matched_count: number, niche_level?: number) => ({ id, fit_score, matched_count, niche_level });
  it("niche level first, then score, then matched count, then provider order", () => {
    const r = rankCandidates([c("industry-only-perfect", 1, 3, 0), c("niche-words", 0.67, 2, 1), c("niche-phrase", 0.67, 2, 2), c("industry-only-2", 1, 3, 0)]);
    expect(r.map((x) => x.id)).toEqual(["niche-phrase", "niche-words", "industry-only-perfect", "industry-only-2"]);
  });
  it("without a niche level the order is exactly as before", () => {
    const r = rankCandidates([c("z", 0.5, 1), c("a", 1, 2), c("m", 1, 3)]);
    expect(r.map((x) => x.id)).toEqual(["m", "a", "z"]);
  });
});

describe("runDiscovery with a niche on the mock", () => {
  const mock = createMockSearch();
  // These tests are about the search and the order, not the 3-criteria rule (homepage.test.ts covers that): the minimum is off here.
  const run = (niche?: string) => runDiscovery(ctx({ niche }), mock, { ownDomains: [MOCK_OWN_DOMAIN], minMatchedCriteria: 0 });

  it("reads the niche back from the query text", () => {
    expect(nicheOf({ text: 'cosmetic dentistry clinics company "about us" "contact us" United Kingdom', industry: "Dental clinics", country: "GB" })).toBe("cosmetic dentistry clinics");
    expect(nicheOf({ text: 'cloud bookkeeping Accounting firms company "about us" "contact us" United Kingdom', industry: "Accounting firms", country: "GB" })).toBe("cloud bookkeeping");
    expect(nicheOf({ text: 'Dental clinics company "about us" "contact us" United Kingdom', industry: "Dental clinics", country: "GB" })).toBe("");
  });
  it("niche equal to the first industry behaves like no niche for the search (the live tests' default), only the chips differ", async () => {
    const plain = await run(undefined);
    const same = await run("Dental clinics");
    expect(same.queries).toEqual(plain.queries);
    expect(same.candidates.map((x) => x.domain).sort()).toEqual(plain.candidates.map((x) => x.domain).sort());
    for (const cand of same.candidates) {
      expect(cand.fit.map((f) => f.criterion)).toContain("niche");
      expect(Candidate.safeParse({ ...cand, id: "i", run_id: "r", removed: false, gate_result: null, company_id: null, research_started: false }).success).toBe(true);
    }
  });
  it("some results match the niche and rank above the ones that match only the industry", async () => {
    const o = await run(NICHE);
    expect(o.queries[0].text).toBe('cosmetic dentistry clinics company "about us" "contact us" United Kingdom');
    const nicheCands = o.candidates.filter((x) => x.fit.find((f) => f.criterion === "niche")?.matched);
    const industryOnly = o.candidates.filter((x) => !x.fit.find((f) => f.criterion === "niche")?.matched);
    expect(nicheCands.map((x) => x.domain.split("-")[1]).sort()).toEqual(["alpha", "bravo", "delta"]);
    expect(nicheCands.length).toBeGreaterThan(0);
    expect(industryOnly.length).toBeGreaterThan(0);
    const lastNiche = Math.max(...nicheCands.map((x) => x.rank));
    const firstOther = Math.min(...industryOnly.map((x) => x.rank));
    expect(lastNiche).toBeLessThan(firstOther);
    // alpha, bravo and delta say the niche; delta comes after charlie from the provider yet ranks above it
    const rank = (key: string) => o.candidates.find((x) => x.domain.includes(`-${key}-`))!.rank;
    expect(rank("delta")).toBeLessThan(rank("charlie"));
    expect(rank("alpha")).toBeLessThan(rank("echo"));
  });
  it("it is not a hard filter: industry-only companies are still on the shortlist, and the niche never leaks into the contract shape", async () => {
    const o = await run(NICHE);
    expect(o.candidates.some((x) => x.domain.includes("-echo-"))).toBe(true);
    for (const cand of o.candidates) expect("niche_level" in cand).toBe(false);
  });
  it("no niche: the mock results and ranks are unchanged", async () => {
    const o = await run(undefined);
    for (const cand of o.candidates) expect(cand.fit.map((f) => f.criterion)).not.toContain("niche");
    expect(o.candidates.some((x) => x.quote.includes("We focus on"))).toBe(false);
  });
});
