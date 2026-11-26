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

// ---------------------------------------------------------------------------------------------------------------------
// Second M4c audit (2026-11-26): the first fixes still let wrong values through, and rejected some honest sentences.
// ---------------------------------------------------------------------------------------------------------------------
import { presentedAsCustomer } from "./icp-v4";

describe("exclusions (H1): the negation must govern the excluded thing in its own clause", () => {
  it("does not exclude what the company actively serves", () => {
    expect(negatedNear("Gambling companies", "No setup fees, and we serve gambling companies.")).toBe(false);
    expect(negatedNear("Gambling clients", "We never say no to gambling clients.")).toBe(false);
    expect(negatedNear("Retailers", "We work not only with retailers but also with banks.")).toBe(false);
    expect(negatedNear("Gambling", "No hidden costs and we love gambling operators.")).toBe(false);
  });
  it("still finds real exclusions, including curly apostrophes and 'cannot'", () => {
    expect(negatedNear("Gambling companies", "We do not work with gambling or tobacco companies.")).toBe(true);
    expect(negatedNear("Tobacco", "We do not work with gambling or tobacco companies.")).toBe(true);
    expect(negatedNear("Gambling", "We don’t serve gambling operators.")).toBe(true);
    expect(negatedNear("Payday lenders", "We cannot work with payday lenders.")).toBe(true);
    expect(negatedNear("Crypto", "No crypto clients.")).toBe(true);
  });
});

describe("signals (H3): the customers' growth, not the company's own", () => {
  it("rejects the company describing itself", () => {
    expect(signalAboutCustomers("We are a fast-growing company.")).toBe(false);
    expect(signalAboutCustomers("Our company has seen rapid growth.")).toBe(false);
    expect(signalAboutCustomers("Our team is growing and we are hiring.")).toBe(false);
  });
  it("accepts a serving verb followed by customer growth", () => {
    expect(signalAboutCustomers("We help growing logistics and retail companies win more customers online.")).toBe(true);
    expect(signalAboutCustomers("Built for companies that are hiring fast.")).toBe(true);
    expect(signalAboutCustomers("We support scale-ups through their first 100 hires.")).toBe(true);
  });
});

describe("countries (M2): the sentence that names the country must be about serving", () => {
  it("rejects where the company sits", () => {
    expect(countryServed("Our customer support team is in Ireland.", "IE")).toBe(false);
    expect(countryServed("Global HQ in Germany.", "DE")).toBe(false);
    expect(countryServed("Registered in Ireland. Our clients love us.", "IE")).toBe(false); // the country is in a different sentence from the clients
  });
  it("accepts honest sentences, including lists and short ones", () => {
    expect(countryServed("We help retailers in Spain.", "ES")).toBe(true);
    expect(countryServed("Trusted by hotels in Italy.", "IT")).toBe(true);
    expect(countryServed("Our work spans India, Malaysia, UAE, United States, United Kingdom, Singapore, Australia, Canada, and France.", "FR")).toBe(true);
    expect(countryServed("Our best customers are veterinary clinics in Ireland.", "IE")).toBe(true);
  });
});

describe("customer industries (M3): what the company sells is not who it sells to", () => {
  it("does not treat 'we specialise in SEO' as a customer segment", () => {
    expect(presentedAsCustomer("SEO", "We specialise in SEO and PPC.")).toBe(false);
  });
  it("still accepts a customer segment", () => {
    expect(presentedAsCustomer("Dental clinics", "We build booking software for dental clinics in Germany.")).toBe(true);
  });
});

describe("profile wording (L2): short honest words are supported", () => {
  it("accepts CTO, CEO and CRM when the quote has them", () => {
    expect(strongSupport("CTO", "Our buyers are the CTO and the head of operations.")).toBe(true);
    expect(strongSupport("CRM", "We integrate with your CRM.")).toBe(true);
    expect(strongSupport("CFO", "Our buyers are the CTO and the head of operations.")).toBe(false);
  });
});
