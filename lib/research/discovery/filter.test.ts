import { describe, expect, it } from "vitest";
import {
  AGGREGATOR_PATH_HOSTS,
  AGGREGATOR_PATHS,
  BLOCKED_SUFFIXES,
  DIRECTORY_AND_MARKETPLACE_DOMAINS,
  FILE_HOSTING_DOMAINS,
  JOB_DOMAINS,
  NEWS_DOMAINS,
  SOCIAL_DOMAINS,
  classifyUrl,
  matchesExclusion,
  normalizeOwnDomains,
  parseHttpUrl,
} from "./filter";

const none = new Set<string>();

describe("company-only filter: every list entry is blocked, with subdomains", () => {
  const lists: Array<[string, string[]]> = [
    ["social", SOCIAL_DOMAINS],
    ["directory/marketplace", DIRECTORY_AND_MARKETPLACE_DOMAINS],
    ["news", NEWS_DOMAINS],
    ["jobs", JOB_DOMAINS],
    ["file hosting", FILE_HOSTING_DOMAINS],
  ];
  for (const [name, list] of lists) {
    it(`${name}: all ${list.length} entries and a subdomain of each`, () => {
      for (const d of list) {
        expect(classifyUrl(`https://${d}/page`, none), d).toEqual({ kind: "not_a_company" });
        expect(classifyUrl(`https://www.${d}/page`, none), `www.${d}`).toEqual({ kind: "not_a_company" });
        expect(classifyUrl(`https://uk.sub.${d}/x`, none), `sub.${d}`).toEqual({ kind: "not_a_company" });
      }
    });
  }
  it("the lists contain the entries decision 6 names", () => {
    const all = new Set([...SOCIAL_DOMAINS, ...DIRECTORY_AND_MARKETPLACE_DOMAINS, ...NEWS_DOMAINS, ...JOB_DOMAINS]);
    for (const d of ["linkedin.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "youtube.com", "tiktok.com", "pinterest.com", "reddit.com", "yelp.com", "trustpilot.com", "clutch.co", "g2.com", "capterra.com", "yell.com", "checkatrade.com", "crunchbase.com", "glassdoor.com", "indeed.com", "yellowpages.com", "tripadvisor.com", "amazon.com", "ebay.com", "etsy.com", "alibaba.com", "wikipedia.org"]) {
      expect(all.has(d), d).toBe(true);
    }
  });
  it("government and education suffixes on a label boundary", () => {
    for (const s of BLOCKED_SUFFIXES) {
      expect(classifyUrl(`https://dept.example.${s}/`, none), s).toEqual({ kind: "not_a_company" });
    }
    expect(classifyUrl("https://www.pharmgov.com/", none).kind).toBe("ok");
    expect(classifyUrl("https://www.educated.co.uk/", none).kind).toBe("ok");
  });
  it("a blocked name inside another registrable domain is NOT blocked", () => {
    expect(classifyUrl("https://notlinkedin.com/", none).kind).toBe("ok");
    expect(classifyUrl("https://linkedin.com.evil.example/", none).kind).toBe("ok");
    expect(classifyUrl("https://yelp-dental.co.uk/", none).kind).toBe("ok");
  });
  it("news and job paths on portal hosts are blocked, other paths are allowed (one test per path)", () => {
    for (const host of AGGREGATOR_PATH_HOSTS) {
      for (const p of AGGREGATOR_PATHS) {
        expect(classifyUrl(`https://${host}${p}story-1`, none), `${host}${p}`).toEqual({ kind: "not_a_company" });
      }
      expect(classifyUrl(`https://${host}/NEWS/story`, none).kind, "upper case").toBe("not_a_company");
      expect(classifyUrl(`https://${host}/news`, none).kind, "no trailing slash").toBe("not_a_company");
      expect(classifyUrl(`https://${host}/about-us`, none).kind).toBe("ok");
    }
    // a company's own jobs page is a jobs page (it is dropped; its home page is not)
    expect(classifyUrl("https://acme-dental.co.uk/careers/", none).kind).toBe("not_a_company");
    expect(classifyUrl("https://acme-dental.co.uk/", none).kind).toBe("ok");
  });
  it("unparseable or non-http URLs and bare IPs are not companies", () => {
    for (const u of ["", "not a url", "javascript:alert(1)", "ftp://acme.example/", "data:text/html,hi", "https://user:pw@acme.example/", "http://192.168.0.1/", "https://localhost/"]) {
      expect(classifyUrl(u, none), u).toEqual({ kind: "not_a_company" });
    }
    expect(parseHttpUrl("https://acme.example/x")?.hostname).toBe("acme.example");
    expect(parseHttpUrl("mailto:a@b.example")).toBeNull();
  });
  it("a good company keeps its deep page as the URL; its domain is the registrable domain, lower case", () => {
    const v = classifyUrl("https://WWW.Shop.Bright-Smile.CO.UK/Team/About?x=1", none);
    expect(v).toMatchObject({ kind: "ok", domain: "bright-smile.co.uk", host: "www.shop.bright-smile.co.uk" });
    expect((v as { url: string }).url).toContain("/Team/About");
  });
  it("own domain: the registrable domain and its subdomains, www or not", () => {
    const own = normalizeOwnDomains(["https://www.OwnClient.example/about", "client.co.uk", "garbage", "127.0.0.1"]);
    expect([...own].sort()).toEqual(["client.co.uk", "ownclient.example"]);
    expect(classifyUrl("https://ownclient.example/", own)).toEqual({ kind: "own_domain" });
    expect(classifyUrl("https://blog.ownclient.example/x", own)).toEqual({ kind: "own_domain" });
    expect(classifyUrl("https://shop.client.co.uk/", own)).toEqual({ kind: "own_domain" });
    expect(classifyUrl("https://other.example/", own).kind).toBe("ok");
  });
  it("own domain wins over the blocked lists (reported as own_domain)", () => {
    expect(classifyUrl("https://linkedin.com/x", normalizeOwnDomains(["linkedin.com"]))).toEqual({ kind: "own_domain" });
  });
});

describe("exclusions", () => {
  it("whole words and phrases, case and accent insensitive", () => {
    expect(matchesExclusion("A registered Charity shop", ["charity"])).toBe(true);
    expect(matchesExclusion("A charitable trust", ["charity"])).toBe(false);
    expect(matchesExclusion("NHS only dentist", ["nhs only"])).toBe(true);
    expect(matchesExclusion("Café", ["cafe"])).toBe(true);
    expect(matchesExclusion("anything", [])).toBe(false);
    expect(matchesExclusion("a.b", [".*"])).toBe(false);
    expect(matchesExclusion("x y", ["a.*"])).toBe(false);
  });
});
