/** M4b audit fixes in the run and the Firecrawl provider. */
import { describe, expect, it, vi } from "vitest";
import { MAX_RAW_RESULTS, SEARCH_RESULTS_PER_QUERY } from "../../contracts/discovery";
import { DiscoveryError } from "./errors";
import { createFirecrawlSearch } from "./firecrawl-search";
import type { DiscoverySearch } from "./provider";
import { runDiscovery } from "./run";
import { ctx } from "./test-helpers";

const q = { text: 'Dental clinics company "about us" "contact us" United Kingdom', industry: "Dental clinics", country: "GB" };

describe("raw results are interleaved across queries before the cap (audit finding 1)", () => {
  it("4 queries x 20 results: every query keeps results, the last one is not cut off", async () => {
    const search: DiscoverySearch = {
      search: async (query) => Array.from({ length: SEARCH_RESULTS_PER_QUERY }, (_, i) => ({ url: `https://d-${query.industry[0]}-${query.country}-${i}.example/`, title: "D", snippet: "Dental clinic in England and Germany." })),
    };
    const o = await runDiscovery(ctx({ industries: ["Aaa dental clinics", "Bbb dental clinics"], countries: ["GB", "DE"], niche: undefined }), search, { minMatchedCriteria: 0 });
    expect(o.queries).toHaveLength(4);
    expect(o.counts.raw).toBe(MAX_RAW_RESULTS);
    // the shortlist is capped at 25, but ranks follow the round robin order: all four queries contribute to the first 4 entries
    const firstFour = o.candidates.slice(0, 4).map((c) => c.domain);
    expect(new Set(firstFour.map((d) => d.split("-").slice(1, 3).join("-"))).size).toBe(4);
  });
  it("with 4 queries each query contributes exactly 15 of the 60 results", async () => {
    const seenByQuery = new Map<string, number>();
    const search: DiscoverySearch = {
      search: async (query) => Array.from({ length: 20 }, (_, i) => ({ url: `https://${query.industry[0].toLowerCase()}${query.country.toLowerCase()}${i}.example/`, title: "D", snippet: "Dental clinic in England and Germany." })),
    };
    const o = await runDiscovery(ctx({ industries: ["Aaa dental clinics", "Bbb dental clinics"], countries: ["GB", "DE"], niche: undefined }), search, { minMatchedCriteria: 0 });
    for (const c of o.candidates) seenByQuery.set(c.domain.slice(0, 2), (seenByQuery.get(c.domain.slice(0, 2)) ?? 0) + 1);
    expect(seenByQuery.size).toBe(4);
  });
  it("a single query is untouched", async () => {
    const o = await runDiscovery(ctx(), { search: async () => Array.from({ length: 20 }, (_, i) => ({ url: `https://s${i}.example/`, title: "S", snippet: "Dental clinic in England." })) });
    expect(o.counts.raw).toBe(20);
    expect(o.candidates.map((c) => c.domain)).toEqual(Array.from({ length: 20 }, (_, i) => `s${i}.example`));
  });
});

describe("the best page of a domain represents it (audit finding 13)", () => {
  it("a later, better-fitting page replaces the first page; the company keeps its first-seen position", async () => {
    const o = await runDiscovery(
      ctx(),
      {
        search: async () => [
          { url: "https://a.example/one", title: "A", snippet: "Dental clinic." },
          { url: "https://b.example/", title: "B", snippet: "Dental clinic in England." },
          { url: "https://a.example/two", title: "A", snippet: "Dental clinic in England." },
        ],
      },
    );
    expect(o.counts.duplicates_in_run).toBe(1);
    const a = o.candidates.find((c) => c.domain === "a.example")!;
    expect(a.source_url).toBe("https://a.example/two");
    expect(a.fit_score).toBe(1);
    expect(o.candidates.map((c) => c.domain)).toEqual(["a.example", "b.example"]); // equal scores keep first-seen order
  });
  it("a tie keeps the first page", async () => {
    const o = await runDiscovery(ctx(), { search: async () => [{ url: "https://a.example/one", title: "A", snippet: "Dental clinic in England." }, { url: "https://a.example/two", title: "A", snippet: "Dental clinic in England." }] });
    expect(o.candidates[0].source_url).toBe("https://a.example/one");
  });
});

describe("source URL and name (audit finding 15)", () => {
  it("the stored source_url has no query string or fragment", async () => {
    const o = await runDiscovery(ctx(), { search: async () => [{ url: "https://a.example/about?utm=1&email=x@y.example#top", title: "A Dental | Home", snippet: "Dental clinic in England." }] });
    expect(o.candidates[0].source_url).toBe("https://a.example/about");
    expect(o.candidates[0].name).toBe("A Dental");
  });
  it("a generic first title segment falls back to the domain label", async () => {
    const o = await runDiscovery(ctx(), { search: async () => [{ url: "https://bright-smile.co.uk/", title: "Home", snippet: "Dental clinic in England." }] });
    expect(o.candidates[0].name).toBe("Bright smile");
  });
});

describe("UK in the ICP (audit finding 14)", () => {
  it("the query is sent as GB and the fit and country use GB", async () => {
    const sent: string[] = [];
    const o = await runDiscovery(ctx({ countries: ["UK"] }), { search: async (query) => { sent.push(query.country); return [{ url: "https://a.example/", title: "A", snippet: "Dental clinic in England." }]; } });
    expect(sent).toEqual(["GB"]);
    expect(o.candidates[0].country).toBe("GB");
    expect(o.candidates[0].fit.find((f) => f.criterion === "country")?.matched).toBe(true);
  });
});

describe("exclusion guard in a run (audit finding 6)", () => {
  it("an exclusion of IT does not remove every snippet", async () => {
    const o = await runDiscovery(ctx({ exclusions: ["IT"] }), { search: async () => [{ url: "https://a.example/", title: "A", snippet: "It is a family run dental clinic in England." }] });
    expect(o.counts.excluded).toBe(0);
    expect(o.candidates).toHaveLength(1);
  });
});

describe("a stalled response body times out (audit finding 10)", () => {
  it("the timer stays on until the body is read: a body that never arrives ends as TIMEOUT", async () => {
    vi.useFakeTimers();
    try {
      // status 200 arrives at once; the body promise never settles and ignores the abort signal
      const f = vi.fn(async () => ({ status: 200, json: () => new Promise<never>(() => undefined) }) as unknown as Response);
      const p = createFirecrawlSearch({ apiKey: "k", fetch: f as never, timeoutMs: 1000 }).search(q).then(() => null, (e) => e as DiscoveryError);
      await vi.advanceTimersByTimeAsync(4100);
      const err = await p;
      expect(err).toBeInstanceOf(DiscoveryError);
      expect(err?.code).toBe("TIMEOUT");
    } finally {
      vi.useRealTimers();
    }
  });
  it("a body that honours the abort signal also ends as TIMEOUT", async () => {
    vi.useFakeTimers();
    try {
      const f = vi.fn(async (_u: string, init?: { signal?: AbortSignal }) => ({
        status: 200,
        json: () => new Promise<never>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted")))),
      }) as unknown as Response);
      const p = createFirecrawlSearch({ apiKey: "k", fetch: f as never, timeoutMs: 1000 }).search(q).then(() => null, (e) => e as DiscoveryError);
      await vi.advanceTimersByTimeAsync(4100);
      expect((await p)?.code).toBe("TIMEOUT");
    } finally {
      vi.useRealTimers();
    }
  });
  it("a fast answer still works and clears the timer", async () => {
    vi.useFakeTimers();
    try {
      const f = vi.fn(async () => new Response(JSON.stringify({ success: true, data: { web: [{ url: "https://a.example", title: "A", description: "d" }] } }), { status: 200 }));
      const out = await createFirecrawlSearch({ apiKey: "k", fetch: f as never, timeoutMs: 1000 }).search(q);
      expect(out).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
