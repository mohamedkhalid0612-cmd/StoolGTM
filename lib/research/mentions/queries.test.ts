import { describe, expect, it } from "vitest";
import { MENTION_RESULTS_PER_SEARCH, PLATFORM_HOSTS } from "../../contracts/mentions";
import { SOCIAL_SEARCH_HOSTS, countryQuery, newsQuery, queryName, searchCountry, socialQuery } from "./queries";

const OPERATORS = /\bOR\b|\bsite:|\binurl:|\bintitle:|(^|\s)-\w/;

describe("queries (decision 3)", () => {
  const company = { name: "Acme Dental", domain: "https://www.AcmeDental.example/about", country: "gb" };
  it("(a) social: name, domain, includeDomains = every social host, limit per search", () => {
    const q = socialQuery(company)!;
    expect(q.step).toBe("social");
    expect(q.query.text).toBe('"Acme Dental" acmedental.example');
    expect(q.query.country).toBe("GB");
    expect(q.includeDomains).toEqual(Object.values(PLATFORM_HOSTS).flat());
    expect(q.includeDomains).toEqual(SOCIAL_SEARCH_HOSTS);
    expect(q.limit).toBe(MENTION_RESULTS_PER_SEARCH);
  });
  it("(b) news: name, domain, news press, no domain restriction", () => {
    const q = newsQuery(company)!;
    expect(q.query.text).toBe('"Acme Dental" acmedental.example news press');
    expect(q.includeDomains).toBeUndefined();
    expect(q.limit).toBe(MENTION_RESULTS_PER_SEARCH);
  });
  it("(c) country: the full country name, never the code", () => {
    expect(countryQuery(company)!.query.text).toBe('"Acme Dental" United Kingdom');
    expect(countryQuery({ name: "Acme Dental", country: "MY" })!.query.text).toBe('"Acme Dental" Malaysia');
    expect(countryQuery({ name: "Acme Dental", country: "IN" })!.query.text).toContain("India");
    expect(countryQuery({ name: "Acme Dental", country: "AE" })!.query.text).toContain("United Arab Emirates");
    expect(countryQuery({ name: "Acme Dental", country: null })).toBeNull();
    expect(countryQuery({ name: "Acme Dental", country: "ZZ" })).toBeNull();
    expect(countryQuery({ name: "Acme Dental", country: "Germany" })).toBeNull();
    expect(countryQuery({ name: "Ab", country: "GB" })).toBeNull();
  });
  it("never OR, site: or any operator, whatever the name says", () => {
    const evil = { name: 'Acme OR site:evil.example -secret "quoted" inurl:admin (x) AND filetype:pdf', domain: "acme.example", country: "GB" };
    for (const q of [socialQuery(evil)!, newsQuery(evil)!, countryQuery(evil)!]) {
      expect(q.query.text).not.toMatch(OPERATORS);
      expect(q.query.text).not.toMatch(/[:()]/);
      expect(q.query.text.match(/"/g)?.length).toBe(2);
    }
    for (const c of [company, { name: "Smith & Sons", domain: "smith.example", country: "GB" }]) {
      for (const q of [socialQuery(c)!, newsQuery(c)!]) expect(q.query.text).not.toMatch(OPERATORS);
    }
  });
  it("the name is cleaned and bounded; the query fits the contract", () => {
    expect(queryName('  "Acme"   Dental:  ')).toBe("Acme Dental");
    expect(queryName("Smith & Sons")).toBe("Smith & Sons");
    expect(queryName("O'Brien Ltd.")).toBe("O'Brien Ltd.");
    expect(queryName("-Acme -Dental")).toBe("Acme Dental");
    expect(queryName("a".repeat(500))).toHaveLength(100);
    const long = socialQuery({ name: "word ".repeat(200), domain: "acme.example" })!;
    expect(long.query.text.length).toBeLessThanOrEqual(300);
  });
  it("without a usable name or domain there is nothing to search for", () => {
    expect(socialQuery({ name: "", domain: "" })).toBeNull();
    expect(newsQuery({ name: "Ab", domain: "not a domain" })).toBeNull();
    expect(socialQuery({ name: "", domain: "acme.example" })!.query.text).toBe("acme.example");
    expect(socialQuery({ name: "Acme", domain: "" })!.query.text).toBe('"Acme"');
  });
  it("the provider country is the company's code, else the provider default", () => {
    expect(searchCountry("my")).toBe("MY");
    expect(searchCountry(null)).toBe("US");
    expect(searchCountry("Germany")).toBe("US");
    expect(searchCountry(undefined)).toBe("US");
  });
});
