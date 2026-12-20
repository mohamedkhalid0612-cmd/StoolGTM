import { describe, expect, it } from "vitest";
import { brandLabel, companyNameFor, looksLikeTitle, sameLettersRename, spokenBrandName } from "./brand";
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

describe("the name a company writes for itself (owner report 2026-12-20: A2bsoftware vs A2B Software)", () => {
  it("finds the spaced and capitalised name that matches the domain's letters", () => {
    const texts = ["A2B Software is a product company based in Jaipur, India.", "A2B Software LLC builds AI-enabled business software.", "Visit https://a2bsoftware.com/about"];
    expect(spokenBrandName("a2bsoftware.com", texts)).toBe("A2B Software");
  });
  it("returns null when no page writes the brand, and for a too-short brand", () => {
    expect(spokenBrandName("a2bsoftware.com", ["We make business software."])).toBeNull();
    expect(spokenBrandName("ab.com", ["AB is here"])).toBeNull();
  });
  it("prefers the most frequent wording, then more words, then not all lower case", () => {
    expect(spokenBrandName("hello-growth.com", ["Hello Growth helps. Hello Growth again. HelloGrowth once."])).toBe("Hello Growth");
    expect(spokenBrandName("alaan.com", ["alaan and Alaan"])).toBe("Alaan");
  });
  it("never returns a sentence: only one to three words that equal the brand", () => {
    const out = spokenBrandName("a2bsoftware.com", ["A2B Software Pvt Ltd is a firm"]);
    expect(out).toBe("A2B Software");
  });
});

describe("renaming only by spelling (letters and digits stay identical)", () => {
  it("re-spells a name made from the domain", () => {
    expect(sameLettersRename("A2bsoftware", "A2B Software")).toBe("A2B Software");
  });
  it("never changes a letter, and returns null when nothing changes", () => {
    expect(sameLettersRename("A2bsoftware", "Other Company")).toBeNull();
    expect(sameLettersRename("A2B Software", "A2B Software")).toBeNull();
    expect(sameLettersRename("Acme", "")).toBeNull();
  });
});
