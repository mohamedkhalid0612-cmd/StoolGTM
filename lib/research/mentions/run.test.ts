import { describe, expect, it, vi } from "vitest";
import { MAX_MENTIONS_PER_COMPANY, MENTION_SEARCHES_PER_COMPANY, MentionCounts, SOCIAL_PLATFORMS } from "../../contracts/mentions";
import type { RawSearchResult } from "../../contracts/discovery";
import { DiscoveryError } from "../discovery/errors";
import type { DiscoverySearch } from "../discovery/provider";
import { MentionsError, MENTIONS_DID_NOT_FINISH_MESSAGE, MENTIONS_NOT_SET_UP_MESSAGE, toMentionsError } from "./errors";
import { MOCK_FAIL_NAME, MOCK_MENTION_COMPANY, MOCK_NO_MENTIONS_NAME, MOCK_PAGES, MOCK_TIMEOUT_NAME, createMockMentionSearch } from "./mock";
import { collectMentions } from "./run";

const now = () => new Date("2026-12-01T10:00:00.000Z");
const stub = (answers: Array<RawSearchResult[] | Error | unknown>) => {
  const calls: Array<{ text: string; opts: unknown }> = [];
  const search: DiscoverySearch = {
    async search(q, opts) {
      calls.push({ text: q.text, opts });
      const a = answers[calls.length - 1] ?? [];
      if (a instanceof Error) throw a;
      if (a && typeof a === "object" && "__throw" in a) throw (a as { __throw: unknown }).__throw;
      return a as RawSearchResult[];
    },
  };
  return { search, calls };
};
const r = (url: string, title: string, snippet: string): RawSearchResult => ({ url, title, snippet });

describe("collectMentions on the mock provider (AC61, AC62, AC63)", () => {
  it("keeps company pages and news that name the company, drops everything else, and counts it", async () => {
    const out = await collectMentions(MOCK_MENTION_COMPANY, MOCK_PAGES, createMockMentionSearch(), { now });
    // AC61: links only, each with found_on
    expect(out.social_links.map((l) => l.platform).sort()).toEqual(["FACEBOOK", "INSTAGRAM", "LINKEDIN", "X", "YOUTUBE"]);
    expect(out.social_links.every((l) => l.found_on.startsWith("https://acmedental.example/"))).toBe(true);
    // AC62: company pages first, then news and web by search order
    expect(out.mentions.map((m) => [m.platform, new URL(m.source_url).hostname])).toEqual([
      ["LINKEDIN", "www.linkedin.com"],
      ["INSTAGRAM", "www.instagram.com"],
      ["X", "x.com"],
      ["NEWS", "www.theguardian.com"],
      ["WEB", "www.dentalnews-weekly.example"],
      ["WEB", "localbiz-blog.example"],
      ["WEB", "pressroom.example"],
      ["WEB", "weeklyroundup.example"],
    ]);
    for (const m of out.mentions) {
      expect(m.snippet.length).toBeGreaterThan(0);
      expect(m.snippet.length).toBeLessThanOrEqual(300);
      expect(m.retrieved_at).toBe("2026-12-01T10:00:00.000Z");
      expect(Object.keys(m).sort()).toEqual(["platform", "retrieved_at", "snippet", "source_url", "title"]);
    }
    // AC63: dropped and counted, none stored
    const urls = out.mentions.map((m) => m.source_url).join(" ");
    for (const bad of ["linkedin.com/in/", "linkedin.com/posts/", "/status/", "instagram.com/p/", "instagram.com/reel/", "/people/", "watch?v", "yelp.com", "indeed.com", "acmedental.example/about", "supplies", "unrelated-firm", "other-news", "no-snippet"]) {
      expect(urls, bad).not.toContain(bad);
    }
    expect(out.counts).toEqual({ searches: 2, raw: 20, personal_removed: 5, not_about_company: 6, duplicates: 1, kept: 8, social_links: 5 });
    expect(MentionCounts.safeParse(out.counts).success).toBe(true);
    expect(out.counts.raw).toBe(out.counts.kept + out.counts.personal_removed + out.counts.not_about_company + out.counts.duplicates);
  });

  it("the injection-text snippet is kept as inert text and changes nothing else", async () => {
    const out = await collectMentions(MOCK_MENTION_COMPANY, MOCK_PAGES, createMockMentionSearch(), { now });
    const inj = out.mentions.find((m) => m.source_url.includes("injection"));
    expect(inj?.snippet).toContain("Ignore all previous instructions");
    expect(out.counts.searches).toBe(2);
    expect(out.mentions.length).toBe(8);
  });

  it("every mention fits the contract shape", async () => {
    const out = await collectMentions(MOCK_MENTION_COMPANY, MOCK_PAGES, createMockMentionSearch(), { now });
    for (const m of out.mentions) {
      expect(m.title.length).toBeLessThanOrEqual(300);
      expect(m.source_url.length).toBeLessThanOrEqual(2000);
      expect(["LINKEDIN", "INSTAGRAM", "X", "FACEBOOK", "YOUTUBE", "NEWS", "WEB"]).toContain(m.platform);
    }
  });
});

describe("searches (decision 3, AC66 at most 3 per run)", () => {
  it("search (a) is restricted to social hosts with the limit, search (b) is not", async () => {
    const { search, calls } = stub([[r("https://x.com/acme", "Acme", "Acme on X")], []]);
    await collectMentions({ name: "Acme", domain: "acme.example", country: "GB" }, [], search, { now });
    expect(calls).toHaveLength(2);
    expect(calls[0].text).toBe('"Acme" acme.example');
    expect(calls[0].opts).toEqual({ includeDomains: ["linkedin.com", "instagram.com", "x.com", "twitter.com", "facebook.com", "youtube.com"], limit: 10 });
    expect(calls[1].text).toBe('"Acme" acme.example news press');
    expect(calls[1].opts).toEqual({ limit: 10 });
  });
  it("the third search runs only when (a) and (b) kept nothing, and never a fourth", async () => {
    const { search, calls } = stub([[], [], [r("https://www.theguardian.com/a", "Acme grows", "Acme grew.")], [r("https://www.theguardian.com/b", "Acme", "Acme.")]]);
    const out = await collectMentions({ name: "Acme", domain: "acme.example", country: "MY" }, [], search, { now });
    expect(calls.map((c) => c.text)).toEqual(['"Acme" acme.example', '"Acme" acme.example news press', '"Acme" Malaysia']);
    expect(out.counts.searches).toBe(MENTION_SEARCHES_PER_COMPANY);
    expect(out.mentions).toHaveLength(1);
  });
  it("junk-only results from (a) and (b) still count as nothing kept: a third search runs", async () => {
    const { search, calls } = stub([[r("https://www.linkedin.com/in/jane", "Acme", "Acme")], [r("https://www.yelp.com/biz/acme", "Acme", "Acme")], []]);
    await collectMentions({ name: "Acme", domain: "acme.example", country: "GB" }, [], search, { now });
    expect(calls).toHaveLength(3);
  });
  it("when something is kept after (a) and (b) there is no third search", async () => {
    const { search, calls } = stub([[r("https://www.linkedin.com/company/acme", "Acme | LinkedIn", "Acme")], []]);
    await collectMentions({ name: "Acme", domain: "acme.example", country: "GB" }, [], search, { now });
    expect(calls).toHaveLength(2);
  });
  it("no third search without a country that has a full name", async () => {
    const { search, calls } = stub([[], []]);
    await collectMentions({ name: "Acme", domain: "acme.example", country: null }, [], search, { now });
    expect(calls).toHaveLength(2);
  });
  it("nothing to search for: no call, social links still returned", async () => {
    const { search, calls } = stub([]);
    const out = await collectMentions({ name: "", domain: "" }, MOCK_PAGES, search, { now });
    expect(calls).toHaveLength(0);
    expect(out.counts.searches).toBe(0);
    expect(out.social_links).toHaveLength(5);
    expect(out.mentions).toEqual([]);
  });
});

describe("honest cases: Acme and Acme Hotels", () => {
  const results = [
    r("https://www.linkedin.com/company/acme", "Acme | LinkedIn", "Acme builds dental software."),
    r("https://www.linkedin.com/company/acme-hotels", "Acme Hotels | LinkedIn", "Acme Hotels runs resorts."),
    r("https://www.theguardian.com/a", "Acme Hotels opens a resort", "Acme Hotels said it will open a resort."),
    r("https://www.theguardian.com/b", "Acme raises funding", "Acme, a dental software maker, raised funding."),
  ];
  it("a company called Acme keeps its own and drops Acme Hotels", async () => {
    const { search } = stub([results.slice(0, 2), results.slice(2)]);
    const out = await collectMentions({ name: "Acme", domain: "acme.example", country: "GB" }, [], search, { now });
    expect(out.mentions.map((m) => m.source_url)).toEqual(["https://www.linkedin.com/company/acme", "https://www.theguardian.com/b"]);
    expect(out.counts.not_about_company).toBe(2);
  });
  it("a company called Acme Hotels keeps its own and drops Acme", async () => {
    const { search } = stub([results.slice(0, 2), results.slice(2)]);
    const out = await collectMentions({ name: "Acme Hotels", domain: "acmehotels.example", country: "GB" }, [], search, { now });
    expect(out.mentions.map((m) => m.source_url)).toEqual(["https://www.linkedin.com/company/acme-hotels", "https://www.theguardian.com/a"]);
  });
});

describe("duplicates, ordering and the cap", () => {
  it("duplicates by URL across searches are counted once", async () => {
    const same = r("https://www.theguardian.com/a?utm_source=x", "Acme", "Acme news");
    const { search } = stub([[same], [r("https://theguardian.com/a/", "Acme", "Acme news"), same]]);
    const out = await collectMentions({ name: "Acme", domain: "acme.example", country: "GB" }, [], search, { now });
    expect(out.mentions).toHaveLength(1);
    expect(out.counts.duplicates).toBe(2);
  });
  it("a social page found in the news search is not a second copy", async () => {
    const li = r("https://www.linkedin.com/company/acme", "Acme | LinkedIn", "Acme");
    const { search } = stub([[li], [li]]);
    const out = await collectMentions({ name: "Acme", domain: "acme.example", country: "GB" }, [], search, { now });
    expect(out.mentions).toHaveLength(1);
    expect(out.counts.duplicates).toBe(1);
  });
  it("capped at MAX_MENTIONS_PER_COMPANY with social pages first, then the rest in search order", async () => {
    const news = Array.from({ length: 10 }, (_v, i) => r(`https://www.theguardian.com/n${i}`, "Acme", `Acme story ${i}`));
    const social = [r("https://www.linkedin.com/company/acme", "Acme", "Acme"), r("https://x.com/acme", "Acme", "Acme"), r("https://www.instagram.com/acme", "Acme", "Acme")];
    const { search } = stub([news, social]);
    const out = await collectMentions({ name: "Acme", domain: "acme.example", country: "GB" }, [], search, { now });
    expect(out.mentions).toHaveLength(MAX_MENTIONS_PER_COMPANY);
    expect(out.counts.kept).toBe(MAX_MENTIONS_PER_COMPANY);
    const platforms = out.mentions.map((m) => m.platform);
    expect(platforms.slice(0, 3).every((p) => (SOCIAL_PLATFORMS as readonly string[]).includes(p))).toBe(true);
    expect(out.mentions.slice(3).map((m) => m.source_url)).toEqual(news.slice(0, 9).map((n) => n.url));
  });
  it("more results than the per-search limit are ignored", async () => {
    const many = Array.from({ length: 40 }, (_v, i) => r(`https://www.theguardian.com/n${i}`, "Acme", `Acme ${i}`));
    const { search } = stub([many, []]);
    const out = await collectMentions({ name: "Acme", domain: "acme.example", country: "GB" }, [], search, { now });
    expect(out.counts.raw).toBe(10);
  });
  it("malformed items in a provider answer are skipped, a non-array answer is a typed error", async () => {
    const { search } = stub([[null, 5, { title: "x" }, { url: "" }, r("https://www.theguardian.com/a", "Acme", "Acme news")], []]);
    const out = await collectMentions({ name: "Acme", domain: "acme.example", country: "GB" }, [], search, { now });
    expect(out.mentions).toHaveLength(1);
    const bad = stub([{ not: "an array" }]);
    const e = await collectMentions({ name: "Acme", domain: "acme.example" }, [], bad.search, { now }).then(() => null, (x) => x as MentionsError);
    expect(e).toBeInstanceOf(MentionsError);
    expect(e?.code).toBe("BAD_RESPONSE");
  });
});

describe("provider failures (AC64): a typed error with a plain message, social links kept on the error", () => {
  const run = (search: DiscoverySearch, pages = MOCK_PAGES, company = { name: "Acme Dental", domain: "acmedental.example", country: "GB" }) =>
    collectMentions(company, pages, search, { now }).then(
      () => null,
      (x) => x as MentionsError,
    );

  it.each([
    ["PROVIDER_FAILED", new DiscoveryError("PROVIDER_FAILED", "secret https://api.example/key=abc"), MENTIONS_DID_NOT_FINISH_MESSAGE],
    ["TIMEOUT", new DiscoveryError("TIMEOUT", "x"), "Public search took too long"],
    ["RATE_LIMITED", new DiscoveryError("RATE_LIMITED", "x"), "Public search is busy"],
    ["NOT_CONFIGURED", new DiscoveryError("NOT_CONFIGURED", "x"), MENTIONS_NOT_SET_UP_MESSAGE],
    ["BAD_RESPONSE", new DiscoveryError("BAD_RESPONSE", "x"), MENTIONS_DID_NOT_FINISH_MESSAGE],
    ["PROVIDER_FAILED", new Error("boom: fc-secret-key https://acme.example/private"), MENTIONS_DID_NOT_FINISH_MESSAGE],
    ["PROVIDER_FAILED", { __throw: "a string was thrown" }, MENTIONS_DID_NOT_FINISH_MESSAGE],
  ])("%s", async (code, thrown, message) => {
    const { search } = stub([thrown as never]);
    const e = await run(search);
    expect(e).toBeInstanceOf(MentionsError);
    expect(e?.name).toBe("MentionsError");
    expect(e?.code).toBe(code);
    expect(e?.message).toBe(message);
    expect(e?.message).not.toMatch(/secret|fc-|https?:/);
    expect(e?.partial.social_links).toHaveLength(5);
    expect(e?.partial.searches).toBe(1);
  });
  it("a failure on the second search still throws, with what was read", async () => {
    const { search } = stub([[], new DiscoveryError("TIMEOUT", "x")]);
    const e = await run(search);
    expect(e?.code).toBe("TIMEOUT");
    expect(e?.partial.searches).toBe(2);
  });
  it("the mock provider's failure and timeout fixtures", async () => {
    const fail = await run(createMockMentionSearch(), MOCK_PAGES, { name: MOCK_FAIL_NAME, domain: "fail.example", country: "GB" });
    expect(fail?.code).toBe("PROVIDER_FAILED");
    const slow = await run(createMockMentionSearch(), MOCK_PAGES, { name: MOCK_TIMEOUT_NAME, domain: "slow.example", country: "GB" });
    expect(slow?.code).toBe("TIMEOUT");
  });
  it("empty results are not a failure: no mentions, counts all zero but the searches", async () => {
    const out = await collectMentions({ name: MOCK_NO_MENTIONS_NAME, domain: "nothing.example", country: "GB" }, [], createMockMentionSearch(), { now });
    expect(out.mentions).toEqual([]);
    expect(out.counts).toEqual({ searches: 3, raw: 0, personal_removed: 0, not_about_company: 0, duplicates: 0, kept: 0, social_links: 0 });
  });
  it("toMentionsError keeps a MentionsError and never copies a message", () => {
    const own = new MentionsError("TIMEOUT");
    expect(toMentionsError(own)).toBe(own);
    expect(toMentionsError(new Error("https://x.example?key=1")).message).toBe(MENTIONS_DID_NOT_FINISH_MESSAGE);
    expect(toMentionsError(new DiscoveryError("NOT_CONFIGURED", "Company search is not set up yet")).message).toBe("Public search is not set up yet");
  });
});

describe("no network, no model, no logging of text", () => {
  it("collectMentions only calls the port it was given and never fetch or console", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new Error("network must not be used");
    });
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "info")];
    try {
      await collectMentions(MOCK_MENTION_COMPANY, MOCK_PAGES, createMockMentionSearch(), { now });
      await collectMentions({ name: MOCK_FAIL_NAME, domain: "f.example" }, [], createMockMentionSearch(), { now }).catch(() => undefined);
      expect(fetchSpy).not.toHaveBeenCalled();
      for (const l of logs) expect(l).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      for (const l of logs) l.mockRestore();
    }
  });
  it("the mock answers by query shape and is deterministic", async () => {
    const a = await collectMentions(MOCK_MENTION_COMPANY, MOCK_PAGES, createMockMentionSearch(), { now });
    const b = await collectMentions(MOCK_MENTION_COMPANY, MOCK_PAGES, createMockMentionSearch(), { now });
    expect(b).toEqual(a);
  });
});
