import { describe, expect, it } from "vitest";
import { extractContactDetails, isRoleEmail } from "./contact-details";

const by = (d: ReturnType<typeof extractContactDetails>, f: string) => d.filter((x) => x.field === f);

describe("extractContactDetails", () => {
  it("finds a role email, a phone and a contact page with their source lines", () => {
    const md = [
      "[Contact us](/contact)",
      "Email: [info@acme.example](mailto:info@acme.example)",
      "Call [+971 4 123 4567](tel:+97141234567)",
    ].join("\n");
    const d = extractContactDetails(md, "acme.example", "https://acme.example/");
    expect(by(d, "contact_email")[0]?.value).toBe("info@acme.example");
    expect(by(d, "contact_phone")[0]?.value).toBe("+971 4 123 4567");
    expect(by(d, "contact_page")[0]?.value).toBe("https://acme.example/contact");
    expect(by(d, "contact_email")[0]?.snippet).toContain("info@acme.example");
  });

  it("never keeps a personal-looking address", () => {
    const d = extractContactDetails("Write to john.smith@acme.example or [jane](mailto:jane@acme.example)", "acme.example", "https://acme.example/");
    expect(by(d, "contact_email")).toHaveLength(0);
    expect(isRoleEmail("john.smith@acme.example")).toBe(false);
    expect(isRoleEmail("info-uae@acme.example")).toBe(true);
  });

  it("ignores another company's plain address in text, and image names", () => {
    const d = extractContactDetails("Partner: info@other.example and logo@2x.png", "acme.example", "https://acme.example/");
    expect(by(d, "contact_email")).toHaveLength(0);
  });

  it("limits to 3 emails, 3 phones and 1 contact page, without duplicates", () => {
    const md = [
      "info@a.example sales@a.example support@a.example hello@a.example info@a.example",
      "+971 4 111 2222 +971 4 111 2223 +971 4 111 2224 +971 4 111 2225",
      "[Contact](/contact) [Contact us](/contact-us)",
    ].join("\n");
    const d = extractContactDetails(md, "a.example", "https://a.example/");
    expect(by(d, "contact_email")).toHaveLength(3);
    expect(by(d, "contact_phone")).toHaveLength(3);
    expect(by(d, "contact_page")).toHaveLength(1);
  });

  it("finds a contact link that wraps an image (dnb.co.in footer)", () => {
    const md = "[![](https://www.dnb.co.in/images/mail-icon.png)Contact us](https://www.dnb.co.in/contact-us)";
    const d = extractContactDetails(md, "www.dnb.co.in", "https://www.dnb.co.in/");
    expect(by(d, "contact_page")[0]?.value).toBe("https://www.dnb.co.in/contact-us");
  });

  it("does not take an SEO page title that says Contact Us (llms.txt) for the contact page", () => {
    const md = [
      "[Best Data Driven Solutions | DNB India | Contact Us Today](https://www.dnb.co.in/): Discover how we help.",
      "[Best Trade Exchange Program | DNB | Contact Us](https://www.dnb.co.in/risk-management-solutions/trade-exchange-program): Get insights.",
    ].join("\n");
    expect(by(extractContactDetails(md, "www.dnb.co.in", "https://www.dnb.co.in/llms.txt"), "contact_page")).toHaveLength(0);
  });

  it("skips contact links to other sites and returns nothing for empty text", () => {
    expect(by(extractContactDetails("[Contact](https://evil.example/contact)", "a.example", "https://a.example/"), "contact_page")).toHaveLength(0);
    expect(extractContactDetails("", "a.example", "https://a.example/")).toEqual([]);
  });
});
