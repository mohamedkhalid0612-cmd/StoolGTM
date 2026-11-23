import { describe, expect, it } from "vitest";
import {
  checkRedirect,
  getRegistrableDomain,
  isSameOrSubdomain,
  isSameSite,
  normalizeAndValidateDomain,
  normalizeDomain,
  validateNormalizedDomain,
} from "./domain";
import { isExistingClientDomain, isSuppressedDomain, matchDomainList } from "./lists";

describe("normalizeDomain", () => {
  it.each([
    ["Acme.Example", "acme.example"],
    ["https://www.Acme.Example/About?x=1#y", "acme.example"],
    ["HTTP://ACME.EXAMPLE:8080/path", "acme.example"],
    ["acme.example.", "acme.example"],
    ["acme.example..", "acme.example"],
    ["  www.acme.example  ", "acme.example"],
    ["//www.acme.example/x", "acme.example"],
    ["https://user:pw@acme.example/", "acme.example"],
    ["shop.acme.example", "shop.acme.example"],
    ["acme.example:443", "acme.example"],
  ])("%s -> %s", (input, expected) => expect(normalizeDomain(input)).toBe(expected));

  it("converts IDN to punycode", () => {
    expect(normalizeDomain("Bücher.Example")).toBe("xn--bcher-kva.example");
    expect(normalizeAndValidateDomain("https://www.Bücher.example/").ok).toBe(true);
  });

  it("keeps internal junk so validation can reject it", () => {
    expect(normalizeDomain("acme..example")).toBe("acme..example");
    expect(normalizeDomain("acme example")).toBe("acme example");
  });
});

describe("validation", () => {
  it("accepts normalized input and returns the registrable domain", () => {
    const r = normalizeAndValidateDomain("HTTPS://WWW.Shop.Marigold.Example:8443/x");
    expect(r).toEqual({ ok: true, domain: "shop.marigold.example", registrable: "marigold.example" });
  });
  it.each([
    ["", "EMPTY"],
    ["   ", "EMPTY"],
    ["acme..example", "INVALID_SYNTAX"],
    ["acme example", "INVALID_SYNTAX"],
    ["-acme.example", "INVALID_SYNTAX"],
    ["acme-.example", "INVALID_SYNTAX"],
    ["acme", "INVALID_SYNTAX"],
    ["acme.e", "INVALID_SYNTAX"],
    ["acme.123", "INVALID_SYNTAX"],
    ["ac_me.example", "INVALID_SYNTAX"],
    ["192.168.0.1", "IP_ADDRESS"],
    ["co.uk", "NO_REGISTRABLE_DOMAIN"],
  ])("rejects %j as %s", (input, reason) => {
    const r = normalizeAndValidateDomain(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe(reason);
  });
  it("rejects overlong hosts and labels", () => {
    expect(validateNormalizedDomain(`${"a".repeat(64)}.example`).ok).toBe(false);
    expect(validateNormalizedDomain(`${"a.".repeat(130)}example`).ok).toBe(false);
  });
});

describe("same site and redirects", () => {
  it("registrable domain handles multi-part suffixes", () => {
    expect(getRegistrableDomain("https://a.b.acme.co.uk/x")).toBe("acme.co.uk");
    expect(getRegistrableDomain("co.uk")).toBeNull();
    expect(getRegistrableDomain("http://10.0.0.1/")).toBeNull();
  });
  it("same-site check", () => {
    expect(isSameSite("https://www.northwind.example/", "https://careers.northwind.example/x")).toBe(true);
    expect(isSameSite("https://northwind.example", "https://northwind.example.evil.example")).toBe(false);
    expect(isSameSite("https://northwind.example", "https://parking.example")).toBe(false);
    expect(isSameSite("garbage", "garbage")).toBe(false);
  });
  it("subdomain rule uses label boundaries", () => {
    expect(isSameOrSubdomain("shop.marigold.example", "marigold.example")).toBe(true);
    expect(isSameOrSubdomain("notmarigold.example", "marigold.example")).toBe(false);
  });
  it("detects DOMAIN_REDIRECT to parking.example", () => {
    expect(checkRedirect("https://moved.example/", "https://parking.example/lander")).toEqual({ redirected: true, code: "DOMAIN_REDIRECT", finalHost: "parking.example" });
    expect(checkRedirect("https://moved.example/", "https://www.moved.example/home")).toEqual({ redirected: false });
  });
});

describe("suppression and client lists", () => {
  it("subdomain matches a suppressed parent (D rule)", () => {
    expect(matchDomainList("shop.marigold.example", ["marigold.example"])).toBe("marigold.example");
    expect(isSuppressedDomain("https://WWW.Shop.Marigold.Example/", ["Marigold.Example"])).toBe(true);
    expect(isSuppressedDomain("marigold.example", ["marigold.example."])).toBe(true);
  });
  it("does not match the parent of a listed subdomain, lookalikes or others", () => {
    expect(isSuppressedDomain("marigold.example", ["shop.marigold.example"])).toBe(false);
    expect(isSuppressedDomain("notmarigold.example", ["marigold.example"])).toBe(false);
    expect(isSuppressedDomain("marigold.example.evil.example", ["marigold.example"])).toBe(false);
    expect(isExistingClientDomain("other.example", ["marigold.example"])).toBe(false);
    expect(isSuppressedDomain("", ["marigold.example"])).toBe(false);
  });
  it("a public-suffix entry is exact-match only (no accidental wildcard)", () => {
    expect(isSuppressedDomain("acme.co.uk", ["co.uk"])).toBe(false);
    expect(isSuppressedDomain("co.uk", ["co.uk"])).toBe(true);
  });
  it("client list works the same", () => {
    expect(isExistingClientDomain("app.client.example", ["client.example"])).toBe(true);
  });
});
