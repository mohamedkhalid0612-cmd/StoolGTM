/** M4b audit fixes: brand labels in every country variant, private suffixes, portal subdomains, query stripping, exclusion guards. */
import { describe, expect, it } from "vitest";
import { AGGREGATOR_PATH_HOSTS, AGGREGATOR_SUBDOMAINS, BRAND_LABELS, classifyUrl, companyDomainOf, matchesExclusion, normalizeOwnDomains } from "./filter";

const none = new Set<string>();
const SUFFIXES = ["com", "co.uk", "de", "fr", "ca", "com.au", "in", "co.in", "es", "it", "nl", "ie", "us", "net", "org", "eu"];

describe("brand labels are blocked in every country variant (audit finding 2)", () => {
  it("named examples from the audit", () => {
    for (const u of [
      "https://www.indeed.co.uk/jobs", "https://www.google.co.uk/search", "https://www.amazon.de/dp/1", "https://www.ebay.de/itm/1", "https://www.yelp.ca/biz/x",
      "https://www.trustpilot.co.uk/review/x", "https://www.glassdoor.com.au/Overview/x", "https://uk.linkedin.com/company/x",
    ]) {
      expect(classifyUrl(u, none), u).toEqual({ kind: "not_a_company" });
    }
  });
  it("every brand label on every suffix, and a subdomain of each", () => {
    for (const label of BRAND_LABELS) {
      for (const s of SUFFIXES) {
        expect(classifyUrl(`https://${label}.${s}/x`, none).kind, `${label}.${s}`).toBe("not_a_company");
        expect(classifyUrl(`https://www.${label}.${s}/x`, none).kind, `www.${label}.${s}`).toBe("not_a_company");
      }
    }
  });
  it("local directories and job sites for GB, US, DE, FR and IN are included", () => {
    for (const d of ["xing", "stepstone", "gelbeseiten", "pagesjaunes", "justdial", "naukri", "indiamart", "kompass", "europages", "endole", "hotfrog", "cylex", "yellowpages", "thumbtack", "angieslist", "infogreffe", "northdata"]) {
      expect(BRAND_LABELS, d).toContain(d);
      expect(classifyUrl(`https://www.${d}.de/`, none).kind, d).toBe("not_a_company");
    }
  });
  it("a brand name merely inside another label is not blocked", () => {
    for (const u of ["https://indeedly.co.uk/", "https://my-yelp.de/", "https://amazonia-dental.co.uk/", "https://googleplex-dental.com/", "https://xingtai.cn/"]) {
      expect(classifyUrl(u, none).kind, u).toBe("ok");
    }
  });
  it("common-word names stay full-domain entries so a real company on another suffix is kept", () => {
    expect(classifyUrl("https://clutch.co/x", none).kind).toBe("not_a_company");
    expect(classifyUrl("https://www.clutch-repairs.co.uk/", none).kind).toBe("ok");
    expect(classifyUrl("https://reed.de/", none).kind).toBe("ok");
    expect(classifyUrl("https://monster.co.uk/", none).kind).toBe("ok");
  });
});

describe("private suffixes (audit finding 9)", () => {
  it("each tenant of a platform host is its own domain", () => {
    expect(companyDomainOf("https://acme.wixsite.com/site")).toBe("acme.wixsite.com");
    expect(companyDomainOf("https://other.wixsite.com/")).toBe("other.wixsite.com");
    expect(companyDomainOf("https://shop.myshopify.com/")).toBe("shop.myshopify.com");
    expect(companyDomainOf("https://www.acme.co.uk/")).toBe("acme.co.uk");
    expect(companyDomainOf("http://127.0.0.1/")).toBeNull();
    expect(companyDomainOf("not a url !!")).toBeNull();
  });
  it("two wixsite or myshopify results are two candidates, not one", () => {
    const a = classifyUrl("https://acme.wixsite.com/home", none);
    const b = classifyUrl("https://bravo.wixsite.com/home", none);
    const c = classifyUrl("https://x.myshopify.com/", none);
    expect(a).toMatchObject({ kind: "ok", domain: "acme.wixsite.com" });
    expect(b).toMatchObject({ kind: "ok", domain: "bravo.wixsite.com" });
    expect(c).toMatchObject({ kind: "ok", domain: "x.myshopify.com" });
  });
  it("a client on a wixsite site is removed as its own domain, other wixsite tenants are not", () => {
    const own = normalizeOwnDomains(["https://client.wixsite.com/"]);
    expect([...own]).toEqual(["client.wixsite.com"]);
    expect(classifyUrl("https://client.wixsite.com/about", own)).toEqual({ kind: "own_domain" });
    expect(classifyUrl("https://other.wixsite.com/about", own).kind).toBe("ok");
  });
  it("platform hosts that are blocked stay blocked as one domain (blogspot, wordpress)", () => {
    expect(classifyUrl("https://acme.blogspot.com/", none).kind).toBe("not_a_company");
    expect(classifyUrl("https://acme.wordpress.com/", none).kind).toBe("not_a_company");
  });
});

describe("portal subdomains (audit finding 11)", () => {
  it("news., jobs. and careers. subdomains of portal hosts are blocked, other subdomains are not", () => {
    for (const host of AGGREGATOR_PATH_HOSTS) {
      for (const sub of AGGREGATOR_SUBDOMAINS) {
        expect(classifyUrl(`https://${sub}.${host}/story`, none).kind, `${sub}.${host}`).toBe("not_a_company");
        expect(classifyUrl(`https://www.${sub}.${host}/story`, none).kind, `www.${sub}.${host}`).toBe("not_a_company");
      }
      expect(classifyUrl(`https://business.${host}/about`, none).kind, host).toBe("ok");
    }
    expect(classifyUrl("https://news.sky.com/story/x-123", none).kind).toBe("not_a_company");
    // a normal company's own news. subdomain is a company page
    expect(classifyUrl("https://news.acme-dental.co.uk/", none).kind).toBe("ok");
  });
});

describe("source URL (audit finding 15)", () => {
  it("query string and fragment are removed, the path is kept", () => {
    const v = classifyUrl("https://www.acme.example/team/about?utm_source=x&email=a@b.example#section", none);
    expect(v).toMatchObject({ kind: "ok", url: "https://www.acme.example/team/about" });
    expect(classifyUrl("https://acme.example/?x=1", none)).toMatchObject({ url: "https://acme.example/" });
  });
});

describe("exclusion guards (audit finding 6)", () => {
  it("stem-insensitive on both sides", () => {
    expect(matchesExclusion("A registered charity shop", ["charities"])).toBe(true);
    expect(matchesExclusion("We are charities", ["charity"])).toBe(true);
    expect(matchesExclusion("Dental clinics", ["clinic"])).toBe(true);
    expect(matchesExclusion("Independent dentists", ["dental"])).toBe(true);
  });
  it("an exclusion of two characters or fewer is ignored unless it is upper case, and then matches only the upper-case token", () => {
    const snippet = "It is a family run dental clinic in England and it has parking";
    expect(matchesExclusion(snippet, ["IT"])).toBe(false);
    expect(matchesExclusion(snippet, ["it"])).toBe(false);
    expect(matchesExclusion(snippet, ["It"])).toBe(false);
    expect(matchesExclusion("Managed IT support", ["IT"])).toBe(true);
    expect(matchesExclusion("Managed IT support", ["it"])).toBe(false);
    expect(matchesExclusion("Chrome browser tools", ["HR"])).toBe(false);
    expect(matchesExclusion("Chrome HR tools", ["HR"])).toBe(true);
    expect(matchesExclusion("a b", ["a"])).toBe(false);
    expect(matchesExclusion("anything", ["  "])).toBe(false);
  });
});
