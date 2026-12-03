import { describe, expect, it } from "vitest";
import { createFirecrawlFetcher } from "./fetch/firecrawl";
import { extractContactDetails } from "./contact-details";

// Live check on real sites; runs only with CONTACT_LIVE=1 (uses Firecrawl credits, 10 scrapes/minute).
const live = process.env.CONTACT_LIVE === "1" ? describe : describe.skip;
const SITES: Array<[string, string[]]> = [
  ["in.sharp", ["contact_email", "contact_phone"]],
  ["jadeglobal.com", ["contact_page"]],
];
live("research contact details, real sites", () => {
  const f = createFirecrawlFetcher({ apiKey: process.env.FIRECRAWL_API_KEY!, fetch: (i, n) => fetch(i, n as RequestInit), fullPage: true });
  for (const [host, want] of SITES) {
    it(host, async () => {
      const r = await f(`https://${host}/`);
      const d = extractContactDetails(r.markdown, host, `https://${host}/`);
      console.log(host, JSON.stringify(d.map((x) => [x.field, x.value])));
      for (const w of want) expect(d.map((x) => x.field)).toContain(w);
      await new Promise((res) => setTimeout(res, 7000));
    }, 60_000);
  }
});
