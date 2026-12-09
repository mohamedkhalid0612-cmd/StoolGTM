import { describe, expect, it } from "vitest";
import { DEFAULT_FIRECRAWL_SCRAPES_PER_MINUTE, firecrawlScrapesPerMinute, sharedFirecrawlPacer } from "./firecrawl-pacer";

describe("the server's shared Firecrawl pacer (CR-013)", () => {
  it("allows 10 scrapes a minute unless FIRECRAWL_SCRAPES_PER_MINUTE says otherwise", () => {
    expect(DEFAULT_FIRECRAWL_SCRAPES_PER_MINUTE).toBe(10);
    expect(firecrawlScrapesPerMinute({})).toBe(10);
    expect(firecrawlScrapesPerMinute({ FIRECRAWL_SCRAPES_PER_MINUTE: "50" })).toBe(50);
    expect(firecrawlScrapesPerMinute({ FIRECRAWL_SCRAPES_PER_MINUTE: "12.7" })).toBe(12);
  });

  it.each(["", "0", "-3", "abc"])("a value that is not a positive number (%j) falls back to 10, never to 'no limit'", (v) => {
    expect(firecrawlScrapesPerMinute({ FIRECRAWL_SCRAPES_PER_MINUTE: v })).toBe(10);
  });

  it("every caller in the process gets the same pacer, so research and Find companies draw on one allowance", () => {
    const env = { FIRECRAWL_SCRAPES_PER_MINUTE: "7" };
    expect(sharedFirecrawlPacer(env)).toBe(sharedFirecrawlPacer(env));
    expect(sharedFirecrawlPacer(env)).toBe(sharedFirecrawlPacer({ FIRECRAWL_SCRAPES_PER_MINUTE: "7" }));
  });

  it("a changed limit (a bigger plan) gives a fresh pacer", () => {
    const a = sharedFirecrawlPacer({ FIRECRAWL_SCRAPES_PER_MINUTE: "7" });
    const b = sharedFirecrawlPacer({ FIRECRAWL_SCRAPES_PER_MINUTE: "20" });
    expect(b).not.toBe(a);
  });

  it("hands out the slots of its limit at once", async () => {
    const pacer = sharedFirecrawlPacer({ FIRECRAWL_SCRAPES_PER_MINUTE: "3" });
    const t0 = Date.now();
    await pacer.acquire();
    await pacer.acquire();
    await pacer.acquire();
    expect(Date.now() - t0).toBeLessThan(1000); // three free slots: nothing waited (a 4th would wait up to a minute: not asserted here)
  });
});
