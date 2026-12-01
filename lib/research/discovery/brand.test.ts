import { describe, expect, it } from "vitest";
import { brandLabel, companyNameFor, looksLikeTitle } from "./brand";
import { nameFrom } from "./run";

describe("the company name when the stored name may be a page title (live check 2026-12-01)", () => {
  it("brand of a domain", () => {
    expect(brandLabel("alaan.com")).toBe("Alaan");
    expect(brandLabel("bthrust.com.my")).toBe("Bthrust");
    expect(brandLabel("in.sharp")).toBe("Sharp");
    expect(brandLabel("www.cleverly.my")).toBe("Cleverly");
    expect(brandLabel("hello-growth.com")).toBe("Hello growth");
  });
  it("titles and sentences are replaced by the brand; real names are kept", () => {
    expect(companyNameFor("B2B VAT Rules in the UAE: A Practical Guide for Businesses", "alaan.com")).toBe("Alaan");
    expect(companyNameFor("SaaS Digital Marketing Agency in Malaysia", "cleverly.my")).toBe("Cleverly");
    expect(companyNameFor("Job Board: Open Roles With Our Clients", "bytespark.ai")).toBe("Bytespark");
    expect(companyNameFor("Privacy policy", "in.sharp")).toBe("Sharp");
    expect(companyNameFor("Digital Transformation for Johor Bahru Companies: Where to Start", "optimumtech.my")).toBe("Optimumtech");
    // honest names stay
    expect(companyNameFor("Cyient", "cyient.com")).toBe("Cyient");
    expect(companyNameFor("B2B Software Technologies Ltd", "b2bsoftech.com")).toBe("B2B Software Technologies Ltd");
    expect(companyNameFor("Bright Smile Dental", "x.example")).toBe("Bright Smile Dental");
    expect(looksLikeTitle("Alaan: all-in-one spend management", "alaan.com")).toBe(false); // carries the brand
  });
  it("nameFrom uses it for discovery titles", () => {
    expect(nameFrom("B2B VAT Rules in the UAE: A Practical Guide for Businesses", "alaan.com")).toBe("Alaan");
    expect(nameFrom("BThrust: Best Digital Marketing Agency in Malaysia", "bthrust.com.my")).toBe("BThrust");
    expect(nameFrom("Bright Smile Dental | Home", "x.example")).toBe("Bright Smile Dental");
  });
});
