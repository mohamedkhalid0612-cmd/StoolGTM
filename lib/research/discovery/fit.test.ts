import { describe, expect, it } from "vitest";
import { SHORTLIST_SIZE } from "../../contracts/discovery";
import { evaluateFit, parseEmployees, rankCandidates } from "./fit";

const base = { industries: ["Dental clinics"], countries: ["GB"] };
const fit = (snippet: string, extra: Record<string, unknown> = {}, host = "acme.example", title = "Acme") =>
  evaluateFit({ title, snippet, host, criteria: { ...base, ...extra } as never });

describe("parseEmployees (one test per pattern)", () => {
  it("single numbers", () => {
    expect(parseEmployees("We have 40 employees")).toEqual({ low: 40, high: 40 });
    expect(parseEmployees("over 1,200 staff")).toEqual({ low: 1200, high: 1200 });
    expect(parseEmployees("250+ people")).toEqual({ low: 250, high: 250 });
    expect(parseEmployees("a team of 12 team members")).toEqual({ low: 12, high: 12 });
    expect(parseEmployees("30 full-time employees")).toEqual({ low: 30, high: 30 });
  });
  it("ranges with hyphen, en dash and to", () => {
    expect(parseEmployees("51-200 employees")).toEqual({ low: 51, high: 200 });
    expect(parseEmployees("51 – 200 staff")).toEqual({ low: 51, high: 200 });
    expect(parseEmployees("10 to 50 people")).toEqual({ low: 10, high: 50 });
    expect(parseEmployees("1,000-5,000 employees")).toEqual({ low: 1000, high: 5000 });
  });
  it("no size, a reversed range, zero and other nouns give null", () => {
    expect(parseEmployees("Family dental clinic")).toBeNull();
    expect(parseEmployees("200-50 employees")).toBeNull();
    expect(parseEmployees("0 employees")).toBeNull();
    expect(parseEmployees("40 patients")).toBeNull();
    expect(parseEmployees("employees 40")).toBeNull();
  });
});

describe("evaluateFit", () => {
  it("industry and country both matched, no size criterion without a range", () => {
    const r = fit("Family dental clinic in England");
    expect(r.fit.map((f) => [f.criterion, f.matched])).toEqual([["industry", true], ["country", true]]);
    expect(r).toMatchObject({ matched_count: 2, checked_count: 2, fit_score: 1, country: "GB", quote_shows_criterion: true });
    expect(r.fit[0].value).toBe("Dental clinics");
  });
  it("industry word is stem-insensitive and any significant word counts", () => {
    expect(fit("a dental practice").fit[0].matched).toBe(true);
    expect(fit("Our clinic").fit[0].matched).toBe(true);
    expect(fit("a dentist office").fit[0].matched).toBe(false);
  });
  it("country matched by name or by the domain suffix; the domain alone does not put a term in the quote", () => {
    const r = fit("Dental clinic", {}, "acme.co.uk");
    expect(r.fit[1].matched).toBe(true);
    expect(r.quote_shows_criterion).toBe(true); // industry word is in the quote
    const s = fit("Welcome", {}, "acme.co.uk");
    expect(s.fit[1].matched).toBe(true);
    expect(s.quote_shows_criterion).toBe(false);
  });
  it("title matches count for fit but not for the quote rule", () => {
    const r = fit("Welcome to our site", {}, "acme.example", "Dental clinic in England");
    expect(r.matched_count).toBe(2);
    expect(r.quote_shows_criterion).toBe(false);
  });
  it("nothing matched gives score 0 and null country", () => {
    const r = fit("Welcome to our site");
    expect(r).toMatchObject({ matched_count: 0, checked_count: 2, fit_score: 0, country: null, quote_shows_criterion: false });
    expect(r.fit[0].value).toBe("Dental clinics");
    expect(r.fit[1].value).toBe("GB");
  });
  it("size is checked only with a stated range AND a stated number; otherwise left out", () => {
    const range = { employees_min: 10, employees_max: 100 };
    expect(fit("Dental clinic in England, 40 employees", range).fit.map((f) => f.criterion)).toEqual(["industry", "country", "size"]);
    expect(fit("Dental clinic in England, 40 employees", range)).toMatchObject({ checked_count: 3, matched_count: 3, fit_score: 1 });
    expect(fit("Dental clinic in England, 400 employees", range)).toMatchObject({ checked_count: 3, matched_count: 2, fit_score: 0.67 });
    expect(fit("Dental clinic in England", range).checked_count).toBe(2); // no number: never counted against the company
    expect(fit("Dental clinic in England, 40 employees").checked_count).toBe(2); // no range: not checked
    expect(fit("Dental clinic in England, 40 employees", range).fit[2].value).toBe("10 to 100 employees");
  });
  it("a stated range must lie fully inside the ICP range", () => {
    const range = { employees_min: 10, employees_max: 100 };
    expect(fit("Dental clinic England 20-50 employees", range).fit[2].matched).toBe(true);
    expect(fit("Dental clinic England 50-500 employees", range).fit[2].matched).toBe(false);
  });
  it("score is rounded to 2 decimals", () => {
    const r = fit("Dental clinic", { employees_min: 1, employees_max: 5 });
    expect(r.checked_count).toBe(2);
    const t = fit("Dental clinic in England 3 employees x", { employees_min: 5, employees_max: 9 });
    expect(t.fit_score).toBe(0.67);
  });
  it("long values are clipped to the contract's 100 characters", () => {
    const r = evaluateFit({ title: "", snippet: "x", host: "a.example", criteria: { industries: ["Industry".repeat(10), "Other".repeat(10)], countries: ["GB"] } as never });
    expect(r.fit[0].value.length).toBeLessThanOrEqual(100);
  });
});

describe("rankCandidates", () => {
  const c = (id: string, fit_score: number, matched_count: number) => ({ id, fit_score, matched_count });
  it("score, then matched count, then provider order; never by name", () => {
    const ranked = rankCandidates([c("z-first", 0.5, 1), c("a-second", 1, 2), c("m-third", 1, 3), c("b-fourth", 1, 2), c("a-fifth", 0.5, 1)]);
    expect(ranked.map((r) => r.id)).toEqual(["m-third", "a-second", "b-fourth", "z-first", "a-fifth"]);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5]);
  });
  it("ties keep the provider order exactly", () => {
    const list = Array.from({ length: 10 }, (_, i) => c(`n${9 - i}`, 1, 2));
    expect(rankCandidates(list).map((r) => r.id)).toEqual(list.map((r) => r.id));
  });
  it("caps at SHORTLIST_SIZE even when asked for more", () => {
    const list = Array.from({ length: 40 }, (_, i) => c(`n${i}`, 1, 2));
    expect(rankCandidates(list)).toHaveLength(SHORTLIST_SIZE);
    expect(rankCandidates(list, 100)).toHaveLength(SHORTLIST_SIZE);
    expect(rankCandidates(list, 3)).toHaveLength(3);
    expect(rankCandidates([])).toEqual([]);
  });
});
