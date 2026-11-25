import { describe, expect, it } from "vitest";
import { ICP_TOP_COUNTRIES, ICP_TOP_INDUSTRIES, countCountryMentions, countMentions, countryCodeFrom, countryMentioned, countryNames, rankByMentions } from "./icp-narrow";

describe("narrowing is pure code and reproducible (CR-005)", () => {
  it("keeps the 3 most mentioned industries and countries", () => {
    expect(ICP_TOP_INDUSTRIES).toBe(3);
    expect(ICP_TOP_COUNTRIES).toBe(3);
  });

  it("counts whole-phrase mentions across pages, case-insensitively, and on how many pages", () => {
    const pages = ["Digital Marketing is what we do. We love digital marketing.", "Our digital marketing team", "Web development only"];
    expect(countMentions("Digital marketing", pages)).toEqual({ mentions: 3, pages: 2 });
    expect(countMentions("Web development", pages)).toEqual({ mentions: 1, pages: 1 });
    expect(countMentions("Branding", pages)).toEqual({ mentions: 0, pages: 0 });
  });

  it("does not count part of a longer word", () => {
    expect(countMentions("Retail", ["retailers and retail companies"]).mentions).toBe(1);
    // generic words ("solutions", "enterprise") do not decide the ranking; the distinctive word does
    expect(countMentions("Enterprise solutions", ["enterprise solutions, enterprise solutions, enterprise"]).mentions).toBe(0); // only generic words: ranked last
    expect(countMentions("Logistics solutions", ["solutions solutions solutions", "logistics"]).mentions).toBe(1);
  });

  it("falls back to pages where every key word appears when the exact phrase never does", () => {
    const pages = ["We build AI agents and automation systems.", "Automation of workflows with agents."];
    expect(countMentions("AI agents automation", pages)).toEqual({ mentions: 1, pages: 1 }); // only the first page has ai, agents and automation
  });

  it("maps a code or an English name to a country code", () => {
    expect(countryCodeFrom("in")).toBe("IN");
    expect(countryCodeFrom("India")).toBe("IN");
    expect(countryCodeFrom("United Kingdom")).toBe("GB");
    expect(countryCodeFrom("UK")).toBe("GB");
    expect(countryCodeFrom("usa")).toBe("US");
    expect(countryCodeFrom("Atlantis")).toBeNull();
    expect(countryCodeFrom("ZZ")).toBeNull();
  });

  it("a country is 'mentioned' by its name or a common alias, not by its two-letter code", () => {
    expect(countryMentioned("clients across the UK and Ireland", "GB")).toBe(true);
    expect(countryMentioned("clients across the UK and Ireland", "IE")).toBe(true);
    expect(countryMentioned("clients across the UK and Ireland", "DE")).toBe(false);
    expect(countryMentioned("code IN is not a mention", "IN")).toBe(false);
    expect(countryNames("US")).toContain("united states");
  });

  it("counts country mentions with aliases across pages", () => {
    const pages = ["We work in the UK. Our UK team is in Manchester.", "Based in Chennai, India. Clients in India and the United Kingdom."];
    expect(countCountryMentions("GB", pages)).toEqual({ mentions: 3, pages: 2 });
    expect(countCountryMentions("IN", pages)).toEqual({ mentions: 2, pages: 1 });
  });

  it("ranks by mentions, then pages, then the order the site listed them", () => {
    const items = [
      { id: "a", mentions: 2, pages: 1, order: 0 },
      { id: "b", mentions: 5, pages: 2, order: 1 },
      { id: "c", mentions: 5, pages: 3, order: 2 },
      { id: "d", mentions: 2, pages: 1, order: 3 },
    ];
    expect(rankByMentions(items, 3).map((i) => i.id)).toEqual(["c", "b", "a"]);
  });
});
