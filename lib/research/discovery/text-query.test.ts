import { describe, expect, it } from "vitest";
import { MAX_QUERIES_PER_RUN } from "../../contracts/discovery";
import { COUNTRIES, countryName, countrySuffix, detectCountry, hostHasCountrySuffix, textNamesCountry } from "./countries";
import { buildQueries, sanitizeQueryPart } from "./query";
import { cleanText, hasPhrase, hasWord, industryWords, normalizeText, stem, tokenSet, trimAtWord } from "./text";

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
    expect(industryWords("Dental clinics")).toEqual(["dental", "clinic"]);
    expect(industryWords("Services and Solutions of the Industry")).toEqual([]);
    expect(industryWords("Clinic clinics")).toEqual(["clinic"]);
  });
  it("hasWord is whole-word and stem-insensitive", () => {
    const t = tokenSet("We run Dental Clinics and a dentistry school");
    expect(hasWord(t, "clinic")).toBe(true);
    expect(hasWord(t, "dental")).toBe(true);
    expect(hasWord(t, "dent")).toBe(false);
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
    expect(q).toEqual([{ text: "Dental clinics companies in United Kingdom", industry: "Dental clinics", country: "GB" }]);
  });
  it("unknown code is used as the code", () => {
    expect(buildQueries({ industries: ["Bakeries"], countries: ["zz"] })[0].text).toBe("Bakeries companies in ZZ");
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
    expect(sanitizeQueryPart('Dental "clinics" site:evil.example -filetype:pdf')).toBe("Dental clinics site evil.example -filetype pdf");
    expect(sanitizeQueryPart("Bars & Pubs (UK)")).toBe("Bars & Pubs (UK)");
    expect(sanitizeQueryPart("x".repeat(300)).length).toBe(100);
  });
  it("exclusions are never put in the query", () => {
    const q = buildQueries({ industries: ["Dental clinics"], countries: ["GB"], exclusions: ["charity"] } as never);
    expect(q[0].text).not.toContain("charity");
  });
});
