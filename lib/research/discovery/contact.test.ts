import { describe, expect, it } from "vitest";
import { ctx } from "./test-helpers";
import { checkReachability, detectContact, redactForModel } from "./contact";
import { runDiscovery as runDiscoveryFilled } from "./run";
import type { PageReader } from "./homepage";
/** The strict rules under test (the 3-criteria mechanic stays in the code, the contract minimum is now 1): these tests pass fillShortlist: false and minMatchedCriteria: 3; the fill to 25 has its own tests (fill.test.ts). */
const runDiscovery = (c: Parameters<typeof runDiscoveryFilled>[0], s: Parameters<typeof runDiscoveryFilled>[1], o: Parameters<typeof runDiscoveryFilled>[2] = {}) => runDiscoveryFilled(c, s, { fillShortlist: false, minMatchedCriteria: 3, ...o });

describe("detectContact", () => {
  it("finds a contact page link, a company email and a phone number, as kinds only", () => {
    expect(detectContact("Welcome. Contact us today.")).toEqual(["contact page"]);
    expect(detectContact("Write to hello@acme.example")).toEqual(["email"]);
    expect(detectContact("Call us: +971 4 123 4567")).toEqual(["phone"]);
    expect(detectContact("Founded in 2015 with 120 people. Prices from 1999.")).toEqual([]);
  });
  it("redactForModel removes emails and phone numbers and cuts the text", () => {
    const t = redactForModel(`Mail hello@acme.example or call +971 4 123 4567. ${"x ".repeat(3000)}`);
    expect(t).not.toContain("@");
    expect(t).not.toContain("971");
    expect(t.length).toBeLessThanOrEqual(2000);
  });
});

describe("runDiscovery: contact route and Laya estimate", () => {
  const results = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `https://co-${i}.example/about`, title: `Co ${i}`, snippet: "Cosmetic dentistry clinics in England." }));
  const search = (list: ReturnType<typeof results>) => ({ search: async () => list });
  const context = () => ctx({ industries: ["Dental clinics"], countries: ["GB"], niche: "cosmetic dentistry clinics" });
  const reader = (pages: Record<string, string>): PageReader => ({ read: async (u) => (u in pages ? { text: pages[u] } : { skipped: "FAILED" }) });

  it("a company with no contact route on the homepage or /contact is dropped; one found on /contact is kept", async () => {
    const r = reader({
      "https://co-0.example/": "cosmetic dentistry clinics. Contact us.",
      "https://co-1.example/": "cosmetic dentistry clinics. Our story.",
      "https://co-1.example/contact": "Write to hello@co-1.example",
      "https://co-2.example/": "cosmetic dentistry clinics. Our story.",
      "https://co-2.example/contact": "Nothing here.",
    });
    const o = await runDiscovery(context(), search(results(3)), { pageReader: r });
    expect(o.candidates.map((c) => c.domain).sort()).toEqual(["co-0.example", "co-1.example"]);
    expect(o.candidates[0].fit.find((f) => f.criterion === "contact")).toMatchObject({ matched: true });
    for (const c of o.candidates) expect(c.matched_count).toBeLessThanOrEqual(c.checked_count); // the contact row is not counted
    expect(o.counts.weak_match).toBe(1);
  });
  it("the Laya estimate is shown as a labelled row, never filters, and a failing estimator changes nothing", async () => {
    const r = reader({ "https://co-0.example/": "cosmetic dentistry clinics. Contact us.", "https://co-1.example/": "cosmetic dentistry clinics. Contact us." });
    let n = 0;
    const o = await runDiscovery(context(), search(results(2)), {
      pageReader: r,
      reachability: { estimate: async (text) => { expect(text).not.toContain("@"); if (++n === 2) throw new Error("down"); return 0.2; } },
    });
    expect(o.candidates).toHaveLength(2); // a low estimate does not remove the company
    const laya = o.candidates.flatMap((c) => c.fit.filter((f) => f.criterion === "laya"));
    expect(laya).toHaveLength(1);
    expect(laya[0]).toMatchObject({ matched: false, value: "20% reachable (model estimate)" });
  });
});

describe("checkReachability reads the whole homepage (footer) before /contact", () => {
  it("finds a footer email that the main-content read dropped, and reads /contact only if the footer shows nothing", async () => {
    const calls: string[] = [];
    const reader = {
      read: async (u: string) => (calls.push(`read ${u}`), { text: "Welcome to our company. We make printers." }),
      readFull: async (u: string) => (calls.push(`full ${u}`), { text: "Welcome. Footer: sales@printers.example" }),
    };
    const r = await checkReachability("https://printers.example/", reader);
    expect(r.contact).toEqual(["email"]);
    expect(calls).toEqual(["read https://printers.example/", "full https://printers.example/"]); // /contact not needed
    const none = { read: async () => ({ text: "Welcome." }), readFull: async () => ({ text: "Welcome." }) };
    expect((await checkReachability("https://printers.example/", none)).contact).toEqual([]);
  });
});
