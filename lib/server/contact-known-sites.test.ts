/**
 * Regression check on REAL websites whose contact details are known to exist (owner rule 2026-12-03: a wrong "no contact route" can cost a client a
 * customer). It is skipped unless CONTACT_LIVE=1 because it reads the real sites through Firecrawl (about 2 credits per site, 10 reads a minute):
 *
 *   CONTACT_LIVE=1 node --env-file=.env node_modules/vitest/vitest.mjs run lib/server/contact-known-sites.test.ts
 *
 * RUN IT BEFORE EVERY DEPLOY that touches the page reader, the contact detection or the contact check, and add a site here every time a company is
 * found to be wrongly marked "none found" or "could not be read". Each entry says where its contact details are, so a failure shows what was cut.
 */
import { describe, expect, it } from "vitest";
import { createDiscoveryPageReader } from "./discovery-page-reader";
import { checkReachability } from "@/lib/research/discovery/contact";

const KNOWN: Array<{ url: string; where: string }> = [
  { url: "https://in.sharp/", where: "email and phones in the footer; contact page at /b2b/contact-us/ (not /contact)" },
  { url: "https://www.jadeglobal.com/", where: "a Contact Us link in the MIDDLE of a 46,000 character page" },
  { url: "https://www.dnb.co.in/", where: "email in the main content; only the www host answers (the bare domain times out)" },
  { url: "https://www.olivestouch.my/", where: "four emails; very large robots.txt" },
  { url: "https://craftinteractive.ae/", where: "email and phones; also published in its llms.txt" },
  { url: "https://internut.my/", where: "contact link and phone; no llms.txt; robots disallows /contact.php only" },
];

describe.skipIf(process.env.CONTACT_LIVE !== "1")("contact check on real sites with known contact details", () => {
  it("finds a route on every one of them", async () => {
    const reader = createDiscoveryPageReader({ apiKey: process.env.FIRECRAWL_API_KEY ?? "", fetch: (i, init) => fetch(i, init as RequestInit), scrapesPerMinute: 10 });
    const missed: string[] = [];
    for (const k of KNOWN) {
      const r = await checkReachability(k.url, reader);
      if (!r.read || r.contact.length === 0) missed.push(`${k.url} (${k.where}): read=${r.read} contact=[${r.contact.join(",")}]`);
    }
    expect(missed, `contact details exist on these sites but were not found:\n${missed.join("\n")}`).toEqual([]);
  }, 300_000);
});
