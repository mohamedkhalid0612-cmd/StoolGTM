/** Company-site phrasing and full country names (after the first real search). */
import { describe, expect, it } from "vitest";
import { MAX_QUERIES_PER_RUN } from "../../contracts/discovery";
import { COUNTRIES, countryName, detectCountry, intlCountryName, textNamesCountry } from "./countries";
import { evaluateFit } from "./fit";
import { buildQueries, companySitePhrase } from "./query";

const BANNED = /\b(?:hiring|hire|careers?|jobs?|vacanc\w*|recruit\w*)\b/i;

describe("full country names in every query", () => {
  it("Malaysia, not MY; the real search used IN, AE and MY", () => {
    expect(countryName("MY")).toBe("Malaysia");
    expect(countryName("AE")).toBe("United Arab Emirates");
    expect(countryName("IN")).toBe("India");
    const q = buildQueries({ industries: ["Startups"], countries: ["IN", "AE", "MY"] });
    expect(q.map((x) => x.country)).toEqual(["IN", "AE", "MY"]);
    expect(q[2].text).toContain(" Malaysia");
    for (const x of q) expect(x.text).not.toMatch(/\b(?:IN|AE|MY)\b/);
  });
  it("every code of the table and many others give a name that is not the code", () => {
    for (const c of [...Object.keys(COUNTRIES), "PE", "NP", "GH", "MA", "TN", "JO", "LB", "IS", "MT", "CY", "SK", "SI", "HR", "RS", "BG", "EE", "LV", "LT"]) {
      expect(countryName(c), c).not.toBe(c);
      expect(countryName(c.toLowerCase()), c).toBe(countryName(c));
    }
  });
  it("the runtime's region names fill the gaps; a code nobody knows stays the code", () => {
    expect(intlCountryName("PE")).toBe("Peru");
    expect(intlCountryName("ZZ")).toBeNull();
    expect(intlCountryName("XX")).toBeNull();
    expect(countryName("ZZ")).toBe("ZZ");
  });
  it("UK still becomes GB and United Kingdom", () => {
    const [q] = buildQueries({ industries: ["Dental clinics"], countries: ["UK"] });
    expect(q.country).toBe("GB");
    expect(q.text).toContain("United Kingdom");
  });
  it("fit and country detection know the new countries by name, not only by code", () => {
    expect(textNamesCountry("A software house in Kuala Lumpur, Malaysia", "MY")).toBe(true);
    expect(textNamesCountry("Our clinic in Peru", "PE")).toBe(true);
    expect(textNamesCountry("Contact MY team", "MY")).toBe(false);
    expect(detectCountry("Offices in Malaysia", "acme.com.my", ["MY"])).toBe("MY");
    const r = evaluateFit({ title: "Acme", snippet: "Analytics software built in Malaysia.", host: "acme.example", criteria: { industries: ["Analytics software"], countries: ["MY"] } as never });
    expect(r.fit.find((f) => f.criterion === "country")?.matched).toBe(true);
  });
});

describe("queries written like company-site text", () => {
  it("<subject> company \"about us\" \"contact us\" <Country>", () => {
    const [q] = buildQueries({ industries: ["Dental clinics"], countries: ["GB"] });
    expect(q.text).toBe('Dental clinics company "about us" "contact us" United Kingdom');
  });
  it("three phrasings rotate across the queries, in a fixed order", () => {
    const q = buildQueries({ industries: ["Dental clinics"], countries: ["GB", "DE", "FR", "US"] });
    expect(q).toHaveLength(4);
    expect(q[0].text).toBe('Dental clinics company "about us" "contact us" United Kingdom');
    expect(q[1].text).toBe('Dental clinics company "our services" Germany');
    expect(q[2].text).toBe('Dental clinics company "our team" "get in touch" France');
    expect(q[3].text).toBe('Dental clinics company "about us" "contact us" United States');
    expect(buildQueries({ industries: ["Dental clinics"], countries: ["GB", "DE", "FR", "US"] })).toEqual(q); // deterministic
  });
  it("the second phrasing follows the words of the subject: demo for software, story for shops, services otherwise", () => {
    expect(companySitePhrase("Analytics software", 1)).toBe('"book a demo"');
    expect(companySitePhrase("Startups", 1)).toBe('"book a demo"');
    expect(companySitePhrase("Fintech", 1)).toBe('"book a demo"');
    expect(companySitePhrase("Online fashion boutiques", 1)).toBe('"our story"');
    expect(companySitePhrase("Coffee shops", 1)).toBe('"our story"');
    expect(companySitePhrase("Dental clinics", 1)).toBe('"our services"');
    expect(companySitePhrase("Freight forwarding", 1)).toBe('"our services"');
    expect(companySitePhrase("anything", 0)).toBe('"about us" "contact us"');
    expect(companySitePhrase("anything", 2)).toBe('"our team" "get in touch"');
    expect(companySitePhrase("anything", 3)).toBe('"about us" "contact us"');
    expect(buildQueries({ industries: ["Analytics software", "Dental clinics"], countries: ["GB"] })[1].text).toBe('Dental clinics company "our services" United Kingdom');
  });
  it("software ICP: the demo phrasing is used for the second query", () => {
    const q = buildQueries({ industries: ["SaaS platforms"], countries: ["IN", "AE"] });
    expect(q[1].text).toBe('SaaS platforms company "book a demo" United Arab Emirates');
  });
  it("niche wording is kept (niche is the subject)", () => {
    const [q] = buildQueries({ industries: ["Dental clinics"], countries: ["GB"], niche: "cosmetic dentistry clinics" });
    expect(q.text).toBe('cosmetic dentistry clinics company "about us" "contact us" United Kingdom');
  });
  it("never hiring, hire, careers, jobs, vacancies or recruitment in ANY query, whatever the signals, niche or industries", () => {
    const sets = [
      { c: { industries: ["Startups"], countries: ["IN", "AE", "MY"] }, o: { signals: ["expansion", "hiring"] as Array<"expansion" | "hiring"> } },
      { c: { industries: ["Dental clinics", "Software", "Coffee shops"], countries: ["GB", "DE", "FR", "US", "ES"], niche: "cosmetic dentistry" }, o: { signals: ["hiring" as const] } },
      { c: { industries: ["Staffing agencies"], countries: ["GB"] }, o: { signals: [] } },
    ];
    for (const { c, o } of sets) {
      for (const x of buildQueries(c, o)) {
        const own = x.text.replace(c.industries.join("|"), "");
        // the only words allowed to look like these come from the ICP's own industry text (Staffing agencies has none of them)
        expect(own, x.text).not.toMatch(BANNED);
      }
    }
  });
  it("hiring does not change the query at all; expansion adds the two quoted phrases", () => {
    const plain = buildQueries({ industries: ["Startups"], countries: ["MY"] });
    expect(buildQueries({ industries: ["Startups"], countries: ["MY"] }, { signals: ["hiring"] })).toEqual(plain);
    const exp = buildQueries({ industries: ["Startups"], countries: ["MY"] }, { signals: ["expansion"] });
    expect(exp[0].text).toBe('Startups company "about us" "contact us" Malaysia "new location" OR "now open"');
    expect(buildQueries({ industries: ["Startups"], countries: ["MY"] }, { signals: ["expansion", "hiring"] })).toEqual(exp);
  });
  it("the owner's real search: niche Startups, IN AE MY, expansion and hiring", () => {
    const q = buildQueries({ industries: ["Startups"], countries: ["IN", "AE", "MY"], niche: "Startups" }, { signals: ["expansion", "hiring"] });
    expect(q.map((x) => x.text)).toEqual([
      'Startups company "about us" "contact us" India "new location" OR "now open"',
      'Startups company "book a demo" United Arab Emirates "new location" OR "now open"',
      'Startups company "our team" "get in touch" Malaysia "new location" OR "now open"',
    ]);
    for (const x of q) expect(x.text).not.toMatch(BANNED);
  });
  it("limits: at most 4 queries, text within 300 characters (the provider takes 500), still sanitised", () => {
    const q = buildQueries({ industries: ["A".repeat(100), "B".repeat(100), "C".repeat(100)], countries: ["GB", "DE", "FR", "US", "ES"], niche: "n".repeat(100) }, { signals: ["expansion"] });
    expect(q.length).toBeLessThanOrEqual(MAX_QUERIES_PER_RUN);
    for (const x of q) expect(x.text.length).toBeLessThanOrEqual(300);
    const [s] = buildQueries({ industries: ['Dental "clinics" -site:evil.example'], countries: ["GB"] });
    expect(s.text.startsWith("Dental clinics site evil.example company")).toBe(true);
  });
});
