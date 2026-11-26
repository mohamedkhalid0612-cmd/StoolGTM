// M4c audit (2026-11-26, D1): a quote that exists on the page must also say what the label claims.
import { describe, expect, it } from "vitest";
import { countryServed, negatedNear, signalAboutCustomers, strongSupport } from "./icp-v4";

describe("countries: a customer country needs a serving cue, not just a mention", () => {
  it("accepts serving, clients, markets and 'for customers in'", () => {
    expect(countryServed("Our work spans India, Malaysia and the UAE.")).toBe(true);
    expect(countryServed("We have clients in Germany.")).toBe(true);
    expect(countryServed("We build booking software for dental clinics in Germany.")).toBe(true);
    expect(countryServed("We ship to pet owners in the United States and Canada.")).toBe(true);
  });
  it("rejects a quote that only says where the company sits", () => {
    expect(countryServed("Our head office is in Germany.")).toBe(false);
    expect(countryServed("Registered in Ireland. VAT number IE123.")).toBe(false);
    expect(countryServed("Chennai, India")).toBe(false);
  });
});

describe("signals: the customers' growth, not the company's own", () => {
  it("accepts a quote about customers that grow", () => {
    expect(signalAboutCustomers("We help growing logistics and retail companies win more customers online.")).toBe(true);
    expect(signalAboutCustomers("Built for companies that are hiring fast.")).toBe(true);
  });
  it("rejects the company's own careers or office news", () => {
    expect(signalAboutCustomers("We are hiring engineers in our Manchester office.")).toBe(false);
    expect(signalAboutCustomers("Join our team: see our careers page.")).toBe(false);
    expect(signalAboutCustomers("We are expanding with a new office in Leeds.")).toBe(false);
  });
});

describe("exclusions: the negation stands next to the excluded thing", () => {
  it("accepts 'we do not work with gambling'", () => {
    expect(negatedNear("Gambling companies", "We do not work with gambling or tobacco companies.")).toBe(true);
  });
  it("rejects a quote where the negation is about something else", () => {
    expect(negatedNear("Gambling companies", "We do not charge setup fees. We love gambling clients and retail.")).toBe(false);
    expect(negatedNear("Tobacco", "No hidden costs. Tobacco clients are welcome.")).toBe(false);
  });
});

describe("profile items: the wording must follow the quote", () => {
  it("accepts a close restatement and rejects a paraphrase that adds claims", () => {
    expect(strongSupport("Customers cannot find our clients online", "Customers cannot find our clients online, and paid ads cost too much per lead.")).toBe(true);
    expect(strongSupport("Customers lose revenue to slow invoicing", "Customers cannot find our clients online.")).toBe(false);
  });
  it("a claim with no significant word is never supported", () => {
    expect(strongSupport("It is so", "It is so.")).toBe(false);
  });
});
