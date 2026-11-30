import { describe, expect, it } from "vitest";
import { MAX_QUERIES_PER_RUN } from "../../contracts/discovery";
import { COUNTRIES, countryName, countrySuffix, detectCountry, hostHasCountrySuffix, normalizeCountryCodes, textNamesCountry } from "./countries";
import { buildQueries, sanitizeQueryPart } from "./query";
import { cleanText, hasPhrase, hasWord, industryMatcher, industryWords, matchesIndustry, normalizeText, removePhrase, stem, tokenSet, trimAtWord, upperCaseShare } from "./text";

describe("text helpers (one test per pattern)", () => {
  it("normalizeText: case, accents, punctuation runs", () => {
    expect(normalizeText("  Café—Bar,  Ltd. ")).toBe("cafe bar ltd");
    expect(normalizeText("")).toBe("");
  });
  it("cleanText: control characters and whitespace runs", () => {
    expect(cleanText("a\u0000b\n\n c\t d")).toBe("a b c d");
  });
  it("stem: ies, sses, s, ss and us", () => {
    expect(stem("companies")).toBe("company");
    expect(stem("glasses")).toBe("glass");
    expect(stem("clinics")).toBe("clinic");
    expect(stem("glass")).toBe("glass");
    expect(stem("campus")).toBe("campus");
    expect(stem("bus")).toBe("bus");
  });
  it("industryWords drops generic words and duplicates", () => {
    expect(industryWords("Dental clinics")).toEqual(["dent", "clinic"]);
    expect(industryWords("Services and Solutions of the Industry")).toEqual([]);
    expect(industryWords("Clinic clinics")).toEqual(["clinic"]);
    expect(industryWords("Management consulting technology systems")).toEqual([]);
  });
  it("hasWord is whole-word and stem-insensitive", () => {
    const t = tokenSet("We run Dental Clinics and a dentistry school");
    expect(hasWord(t, "clinic")).toBe(true);
    expect(hasWord(t, "dental")).toBe(true);
    expect(hasWord(t, "den")).toBe(false);
    expect(hasWord(t, "clin")).toBe(false);
  });
  it("stemmer: dentist, dentistry and dental share a root; accounting, accountants and accountancy; taxes and tax", () => {
    expect(new Set(["dentist", "dentistry", "dental", "dentists"].map(stem)).size).toBe(1);
    expect(new Set(["accounting", "accountants", "accountant", "accountancy", "account"].map(stem)).size).toBe(1);
    expect(stem("taxes")).toBe(stem("tax"));
    expect(stem("engineering")).toBe(stem("engineers"));
    expect(stem("boxes")).toBe("box");
    expect(stem("churches")).toBe("church");
    expect(stem("analysis")).toBe("analysis");
    expect(stem("ring")).toBe("ring"); // never cut below four letters
  });
  it("industryMatcher and matchesIndustry: one word, two words or a non-broad head, short and generic-only industries", () => {
    const dental = industryMatcher("Dental clinics");
    expect(matchesIndustry(dental, "Family dental clinic")).toBe(true);
    expect(matchesIndustry(dental, "Leading dentists in Leeds and dental clinics")).toBe(true);
    expect(matchesIndustry(dental, "A veterinary clinic")).toBe(false); // broad head noun alone
    expect(matchesIndustry(dental, "Dental care products shop")).toBe(false); // modifier alone
    expect(matchesIndustry(industryMatcher("Accountancy firms"), "Independent accountants in Leeds")).toBe(true);
    expect(matchesIndustry(industryMatcher("Marketing agency"), "A creative agency")).toBe(false);
    expect(matchesIndustry(industryMatcher("Marketing agency"), "Our marketing team")).toBe(false); // one hit, and it is the modifier
    expect(matchesIndustry(industryMatcher("Marketing agency"), "A marketing agency")).toBe(true);
    expect(matchesIndustry(industryMatcher("Dental implants"), "Implants and more")).toBe(true); // head noun that is not broad matches alone
  });
  it("IT, AI, HR and generic-only industries match as whole upper-case tokens or phrases", () => {
    expect(matchesIndustry(industryMatcher("IT"), "We provide IT support")).toBe(true);
    expect(matchesIndustry(industryMatcher("IT"), "it is a great place and it works")).toBe(false);
    expect(matchesIndustry(industryMatcher("AI"), "Applied AI lab")).toBe(true);
    expect(matchesIndustry(industryMatcher("HR"), "HR consultancy")).toBe(true);
    expect(matchesIndustry(industryMatcher("HR"), "Chrome browser")).toBe(false);
    expect(matchesIndustry(industryMatcher("IT services"), "Managed IT services for schools")).toBe(true);
    expect(matchesIndustry(industryMatcher("IT services"), "Our services are great")).toBe(false);
    expect(matchesIndustry(industryMatcher("Business services"), "Business services and facilities")).toBe(true);
    expect(matchesIndustry(industryMatcher("Business services"), "A small business")).toBe(false);
    expect(matchesIndustry(industryMatcher("!!"), "anything")).toBe(false);
  });
  it("removePhrase and upperCaseShare", () => {
    expect(removePhrase("Offices in New England and Leeds", "new england")).toBe("offices in and leeds");
    expect(removePhrase("anything", "")).toBe("anything");
    expect(upperCaseShare("ABC def")).toBeCloseTo(0.5);
    expect(upperCaseShare("1234")).toBe(0);
    expect(upperCaseShare("ALL CAPS")).toBe(1);
  });
  it("hasPhrase: whole words, phrases, never a pattern", () => {
    expect(hasPhrase("We are a charity shop", "charity")).toBe(true);
    expect(hasPhrase("We are charitable", "charity")).toBe(false);
    expect(hasPhrase("Used (car) dealers", "used (car)")).toBe(true);
    expect(hasPhrase("anything", ".*")).toBe(false);
    expect(hasPhrase("anything", "")).toBe(false);
  });
  it("trimAtWord keeps short text and cuts long text at a word within the limit", () => {
    expect(trimAtWord("short text", 50)).toBe("short text");
    const long = "word ".repeat(200);
    const t = trimAtWord(long, 500);
    expect(t.length).toBeLessThanOrEqual(500);
    expect(t.endsWith("…")).toBe(true);
    expect(t.endsWith("word…")).toBe(true);
    expect(trimAtWord("x".repeat(600), 500).length).toBeLessThanOrEqual(500);
  });
});

describe("countries", () => {
  it("names, suffixes and unknown codes", () => {
    expect(countryName("gb")).toBe("United Kingdom");
    expect(countryName("zz")).toBe("ZZ");
    expect(countrySuffix("GB")).toBe("uk");
    expect(countrySuffix("zz")).toBe("zz");
    expect(Object.keys(COUNTRIES).length).toBeGreaterThan(20);
  });
  it("suffix match is on a label boundary", () => {
    expect(hostHasCountrySuffix("acme.co.uk", "GB")).toBe(true);
    expect(hostHasCountrySuffix("acme.de", "DE")).toBe(true);
    expect(hostHasCountrySuffix("acme.com", "GB")).toBe(false);
    expect(hostHasCountrySuffix("acmeuk", "GB")).toBe(false);
  });
  it("names and aliases match as whole words; ordinary-word codes never match bare", () => {
    expect(textNamesCountry("A clinic in England", "GB")).toBe(true);
    expect(textNamesCountry("Based in the UK", "GB")).toBe(true);
    expect(textNamesCountry("Contact us today", "US")).toBe(false);
    expect(textNamesCountry("CONTACT US", "US")).toBe(false);
    expect(textNamesCountry("5 GB storage", "GB")).toBe(false);
    expect(textNamesCountry("Serving the Netherlands", "NL")).toBe(true);
  });
  it("an upper-case code matches when the code is not an ordinary word", () => {
    expect(textNamesCountry("Offices in SG and JP", "SG")).toBe(true);
    expect(textNamesCountry("offices in sg", "SG")).toBe(false);
    expect(textNamesCountry("Office in ZZ", "ZZ")).toBe(true);
  });
  it("aliases do not fire inside other places (New England, Northern Ireland, New South Wales, North America, Bank of America)", () => {
    expect(textNamesCountry("Based in New England", "GB")).toBe(false);
    expect(textNamesCountry("Based in England and New England", "GB")).toBe(true);
    expect(textNamesCountry("Offices in Northern Ireland", "IE")).toBe(false);
    expect(textNamesCountry("Offices in Northern Ireland", "GB")).toBe(true);
    expect(textNamesCountry("Offices in Dublin, Ireland", "IE")).toBe(true);
    expect(textNamesCountry("Sydney, New South Wales", "GB")).toBe(false);
    expect(textNamesCountry("Bank of America and North America", "US")).toBe(false);
    expect(textNamesCountry("Serving the United States", "US")).toBe(true);
    expect(textNamesCountry("Made in the USA", "US")).toBe(true);
  });
  it("bare two-letter codes are ignored in all-caps text, and codes that are ordinary words never match", () => {
    for (const c of ["SE", "PT", "CH", "FI", "ES", "IE"]) {
      expect(textNamesCountry(`OFFICES IN ${c} AND MORE`, c), c).toBe(false);
    }
    expect(textNamesCountry("Offices in SG", "SG")).toBe(true);
    expect(textNamesCountry("Offices in PT and Lisbon", "PT")).toBe(true);
  });
  it("normalizeCountryCodes: UK becomes GB, duplicates and bad codes go", () => {
    expect(normalizeCountryCodes(["uk", "GB", "de", "DEU", "", " fr "])).toEqual(["GB", "DE", "FR"]);
  });
  it("detectCountry prefers the ICP countries, then the table, else null", () => {
    expect(detectCountry("clinic in Germany and France", "x.com", ["FR"])).toBe("FR");
    expect(detectCountry("clinic in Germany", "x.com", ["FR"])).toBe("DE");
    expect(detectCountry("nothing", "x.co.uk", ["FR"])).toBe("GB");
    expect(detectCountry("nothing", "x.com", ["FR"])).toBeNull();
  });
});

describe("buildQueries (decision 5)", () => {
  it("one industry x one country text built from ICP values only", () => {
    const q = buildQueries({ industries: ["Dental clinics"], countries: ["GB"] });
    expect(q).toEqual([{ text: 'Dental clinics company "about us" "contact us" United Kingdom', industry: "Dental clinics", country: "GB" }]);
  });
  it("unknown code is used as the code", () => {
    expect(buildQueries({ industries: ["Bakeries"], countries: ["zz"] })[0].text).toBe('Bakeries company "about us" "contact us" ZZ');
  });
  it("at most 4 queries, round robin: every industry and country appears before any repeats", () => {
    const q = buildQueries({ industries: ["A1", "B2", "C3"], countries: ["GB", "DE", "FR", "US", "ES"] });
    expect(q).toHaveLength(MAX_QUERIES_PER_RUN);
    expect(new Set(q.map((x) => x.industry)).size).toBe(3);
    expect(new Set(q.map((x) => x.country)).size).toBe(4);
    expect(q.map((x) => `${x.industry}|${x.country}`)).toEqual(["A1|GB", "B2|DE", "C3|FR", "A1|US"]);
  });
  it("small ICPs yield only the distinct pairs there are", () => {
    expect(buildQueries({ industries: ["A1"], countries: ["GB", "DE"] })).toHaveLength(2);
    const two = buildQueries({ industries: ["A1", "B2"], countries: ["GB", "DE"] });
    expect(two).toHaveLength(4);
    expect(new Set(two.map((x) => `${x.industry}|${x.country}`)).size).toBe(4);
  });
  it("empty or invalid inputs give no queries; duplicate countries collapse", () => {
    expect(buildQueries({ industries: [], countries: ["GB"] })).toEqual([]);
    expect(buildQueries({ industries: ["A1"], countries: [] })).toEqual([]);
    expect(buildQueries({ industries: ["A1"], countries: ["GB", "gb"] })).toHaveLength(1);
    expect(buildQueries({ industries: ['""'], countries: ["GB"] })).toEqual([]);
  });
  it("search operators and quotes are stripped from ICP text (sanitizeQueryPart pattern)", () => {
    expect(sanitizeQueryPart('Dental "clinics" site:evil.example -filetype:pdf')).toBe("Dental clinics site evil.example filetype pdf");
    expect(sanitizeQueryPart("-evil --worse well-known")).toBe("evil worse well-known"); // leading hyphens are operators, inner ones are not
    expect(sanitizeQueryPart("- -")).toBe("");
    expect(sanitizeQueryPart("Bars & Pubs (UK)")).toBe("Bars & Pubs (UK)");
    expect(sanitizeQueryPart("x".repeat(300)).length).toBe(100);
  });
  it("industries are de-duplicated case-insensitively; UK is sent as GB", () => {
    const q = buildQueries({ industries: ["Dental clinics", "dental CLINICS", "Opticians"], countries: ["uk", "GB", "de"] });
    expect(new Set(q.map((x) => x.industry.toLowerCase())).size).toBe(2);
    expect(q.every((x) => x.country !== "UK")).toBe(true);
    expect(q.filter((x) => x.country === "GB").length).toBeGreaterThan(0);
    expect(q[0].text).toBe('Dental clinics company "about us" "contact us" United Kingdom');
    expect(buildQueries({ industries: ["-site:evil.example"], countries: ["UK"] })[0].text).toBe('site evil.example company "about us" "contact us" United Kingdom');
  });
  it("exclusions are never put in the query", () => {
    const q = buildQueries({ industries: ["Dental clinics"], countries: ["GB"], exclusions: ["charity"] } as never);
    expect(q[0].text).not.toContain("charity");
  });
});
