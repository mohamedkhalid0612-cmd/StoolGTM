import { describe, expect, it, vi } from "vitest";
import type { Clock } from "../rate-limit";
import { ResearchFetchError, type PageFetcher, type PageResult } from "./firecrawl";
import { createScrapePacer, FIRECRAWL_429_WAIT_MS, withScrapePacing, type ScrapePacer } from "./pacer";

function fakeClock(): Clock & { sleeps: number[]; t: number } {
  const c = {
    t: Date.UTC(2026, 11, 9, 10, 0, 0),
    sleeps: [] as number[],
    now: () => c.t,
    sleep: async (ms: number) => {
      c.sleeps.push(ms);
      c.t += ms;
    },
  };
  return c;
}

const page = (url: string): PageResult => ({ finalUrl: url, status: 200, markdown: "# ok", retries: 0 });
const rateLimited = (url: string): ResearchFetchError => new ResearchFetchError("FETCH_FAILED", "Firecrawl API returned 429", { url, status: 429 });

describe("createScrapePacer: a rolling minute", () => {
  it("lets `perMinute` scrapes go at once and makes the next one wait until the first leaves the minute", async () => {
    const clock = fakeClock();
    const start = clock.t;
    const pacer = createScrapePacer(3, clock);
    await pacer.acquire();
    await pacer.acquire();
    await pacer.acquire();
    expect(clock.sleeps).toEqual([]); // three free slots
    await pacer.acquire();
    expect(clock.sleeps.length).toBeGreaterThan(0);
    expect(clock.t - start).toBeGreaterThanOrEqual(60_000); // the 4th scrape was sent 60 s after the 1st
  });

  it("never lets more than `perMinute` scrapes start in any 60 seconds, even when many callers ask at once (shared by parallel runs)", async () => {
    // Real concurrency needs real (faked) timers: the simple clock above adds every sleeper's wait to one shared time.
    vi.useFakeTimers();
    try {
      const clock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
      const pacer = createScrapePacer(2, clock);
      const times: number[] = [];
      const all = Promise.all(
        Array.from({ length: 7 }, async () => {
          await pacer.acquire();
          times.push(Date.now());
        }),
      );
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      await all;
      times.sort((a, b) => a - b);
      expect(times).toHaveLength(7);
      expect(times[1] - times[0]).toBe(0); // two slots were free at once
      for (let i = 2; i < times.length; i++) expect(times[i] - times[i - 2]).toBeGreaterThanOrEqual(60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([undefined, 0, -5, Number.NaN, Number.POSITIVE_INFINITY])("%s means no limit", async (perMinute) => {
    const clock = fakeClock();
    const pacer = createScrapePacer(perMinute as number | undefined, clock);
    for (let i = 0; i < 50; i++) await pacer.acquire();
    expect(clock.sleeps).toEqual([]);
  });
});

describe("withScrapePacing", () => {
  const counting = (): { pacer: ScrapePacer; slots: () => number } => {
    let n = 0;
    return {
      pacer: {
        acquire: async () => {
          n += 1;
        },
      },
      slots: () => n,
    };
  };

  it("takes one slot per scrape and returns the page unchanged", async () => {
    const clock = fakeClock();
    const p = counting();
    let calls = 0;
    const fetched = withScrapePacing(async (u) => (calls++, page(u)), p.pacer, clock);
    expect(await fetched("https://a.example/")).toEqual(page("https://a.example/"));
    expect(calls).toBe(1);
    expect(p.slots()).toBe(1);
    expect(clock.sleeps).toEqual([]);
  });

  it("a 429 from Firecrawl itself: waits a minute, takes a new slot, tries the page ONCE more and returns it", async () => {
    const clock = fakeClock();
    const p = counting();
    let calls = 0;
    const fetched = withScrapePacing(
      async (u) => {
        calls += 1;
        if (calls === 1) throw rateLimited(u);
        return page(u);
      },
      p.pacer,
      clock,
    );
    expect(await fetched("https://a.example/")).toEqual(page("https://a.example/"));
    expect(calls).toBe(2);
    expect(p.slots()).toBe(2);
    expect(clock.sleeps).toEqual([FIRECRAWL_429_WAIT_MS]);
    expect(FIRECRAWL_429_WAIT_MS).toBe(60_000);
  });

  it("a second 429 is reported as before (FETCH_FAILED, status 429) after exactly two scrapes", async () => {
    const clock = fakeClock();
    let calls = 0;
    const fetched = withScrapePacing(
      async (u) => {
        calls += 1;
        throw rateLimited(u);
      },
      counting().pacer,
      clock,
    );
    const err = await fetched("https://a.example/").catch((e) => e);
    expect(err).toBeInstanceOf(ResearchFetchError);
    expect(err).toMatchObject({ code: "FETCH_FAILED", details: { status: 429 } });
    expect(calls).toBe(2);
  });

  it("the SITE's own 429 (RESTRICTED) is a block, not our account's limit: never retried", async () => {
    const clock = fakeClock();
    let calls = 0;
    const fetched = withScrapePacing(
      async (u) => {
        calls += 1;
        throw new ResearchFetchError("RESTRICTED", "Site blocks automated reading (HTTP 429)", { url: u, status: 429 });
      },
      counting().pacer,
      clock,
    );
    await expect(fetched("https://a.example/")).rejects.toMatchObject({ code: "RESTRICTED" });
    expect(calls).toBe(1);
    expect(clock.sleeps).toEqual([]);
  });

  it.each([401, 402, 403, undefined])("a Firecrawl failure that is not a rate limit (status %s) is not retried", async (status) => {
    const clock = fakeClock();
    let calls = 0;
    const fetched = withScrapePacing(
      async (u) => {
        calls += 1;
        throw new ResearchFetchError("FETCH_FAILED", "failed", { url: u, ...(status ? { status } : {}) });
      },
      counting().pacer,
      clock,
    );
    await expect(fetched("https://a.example/")).rejects.toMatchObject({ code: "FETCH_FAILED" });
    expect(calls).toBe(1);
    expect(clock.sleeps).toEqual([]);
  });

  it("an error that is not a ResearchFetchError is passed on untouched", async () => {
    const fetched: PageFetcher = withScrapePacing(
      async () => {
        throw new RangeError("bug");
      },
      counting().pacer,
      fakeClock(),
    );
    await expect(fetched("https://a.example/")).rejects.toBeInstanceOf(RangeError);
  });

  it("the retry also waits for the plan's allowance (a real pacer, 1 scrape a minute)", async () => {
    const clock = fakeClock();
    const pacer = createScrapePacer(1, clock);
    let calls = 0;
    const start = clock.t;
    const fetched = withScrapePacing(
      async (u) => {
        calls += 1;
        if (calls === 1) throw rateLimited(u);
        return page(u);
      },
      pacer,
      clock,
    );
    await fetched("https://a.example/");
    expect(calls).toBe(2);
    expect(clock.t - start).toBeGreaterThanOrEqual(60_000);
  });
});
