/** The real homepage reader, tested with stub fetches only: no network, no DNS, no Firecrawl. */
import { describe, expect, it } from "vitest";
import { PAGE_TEXT_MAX, createDiscoveryPageReader } from "./discovery-page-reader";
import { FIRECRAWL_SCRAPE_URL, ResearchFetchError } from "@/lib/research/fetch/firecrawl";
import { createScrapePacer } from "@/lib/research/fetch/pacer";
import type { FetchLike } from "@/lib/research/robots";
import type { Clock } from "@/lib/research/rate-limit";

const instant: Clock = { now: () => 0, sleep: async () => undefined };
type Call = { url: string; body?: Record<string, unknown> };
type Scrape = { status?: number; markdown?: string; finalUrl?: string; statusCode?: number };

function stub(opts: { robots?: string | number; scrape?: (url: string) => Scrape | "throw"; llms?: string | number } = {}) {
  const calls: Call[] = [];
  const fetchLike: FetchLike = async (input, init) => {
    const raw = (init as { body?: unknown } | undefined)?.body;
    const body = typeof raw === "string" ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
    calls.push({ url: input, body });
    if (input.endsWith("/robots.txt")) {
      const r = opts.robots ?? 404;
      return typeof r === "number" ? new Response("", { status: r }) : new Response(r, { status: 200 });
    }
    if (input.endsWith("/llms.txt")) {
      const l = opts.llms ?? 404;
      return typeof l === "number" ? new Response("", { status: l }) : new Response(l, { status: 200, headers: { "content-type": "text/plain" } });
    }
    if (input === FIRECRAWL_SCRAPE_URL) {
      const target = String(body?.url);
      const s = opts.scrape?.(target) ?? { markdown: "We are a dental clinic in Leeds. ".repeat(20) };
      if (s === "throw") throw new Error("network");
      return Response.json({ success: true, data: { markdown: s.markdown ?? "", metadata: { url: s.finalUrl ?? target, statusCode: s.statusCode ?? 200 } } }, { status: s.status ?? 200 });
    }
    throw new Error("unexpected request");
  };
  return { fetchLike, calls, scrapes: () => calls.filter((c) => c.url === FIRECRAWL_SCRAPE_URL) };
}
const reader = (s: ReturnType<typeof stub>, extra: Partial<Parameters<typeof createDiscoveryPageReader>[0]> = {}) =>
  createDiscoveryPageReader({ apiKey: "test-key", fetch: s.fetchLike, clock: instant, assertPublic: async () => undefined, ...extra });

describe("homepage reader", () => {
  it("reads the homepage once, with the basic proxy, and returns the text", async () => {
    const s = stub();
    const r = await reader(s).read("https://www.acme-dental.example/about/team");
    expect("text" in r && r.text.length > 0).toBe(true);
    expect(s.scrapes()).toHaveLength(1);
    expect(s.scrapes()[0]!.body).toMatchObject({ url: "https://www.acme-dental.example/", proxy: "basic", formats: ["markdown"] });
    expect(Object.keys(s.scrapes()[0]!.body!).sort()).toEqual(["formats", "onlyMainContent", "proxy", "timeout", "url"]);
  });

  it("robots.txt first: a disallow, a block or an unreadable policy means ROBOTS and no page request", async () => {
    for (const robots of ["User-agent: *\nDisallow: /", 403, 500]) {
      const s = stub({ robots });
      expect(await reader(s).read("https://acme-dental.example")).toEqual({ skipped: "ROBOTS" });
      expect(s.scrapes()).toHaveLength(0);
      expect(s.calls[0]!.url).toBe("https://acme-dental.example/robots.txt");
    }
  });

  it("robots.txt forbids the page: llms.txt is read ONLY when robots.txt allows /llms.txt itself, and the text is marked as llms.txt", async () => {
    const llms = "# Acme Dental\n> Dental clinics in Leeds. Contact: hello@acme-dental.example\n";
    const s = stub({ robots: "User-agent: *\nDisallow: /\nAllow: /llms.txt", llms });
    expect(await reader(s).read("https://acme-dental.example")).toEqual({ text: llms.trim(), via: "llms.txt" });
    expect(s.scrapes()).toHaveLength(0); // the page itself is still never requested
    expect(s.calls.map((c) => c.url)).toEqual(["https://acme-dental.example/robots.txt", "https://acme-dental.example/llms.txt"]);
  });

  it("robots.txt forbids everything including /llms.txt, or blocks us (403) or is unreachable: llms.txt is NOT requested", async () => {
    for (const robots of ["User-agent: *\nDisallow: /", 403, 500]) {
      const s = stub({ robots, llms: "# Acme Dental\n> Dental clinics in Leeds and Bradford, call us any time.\n" });
      expect(await reader(s).read("https://acme-dental.example")).toEqual({ skipped: "ROBOTS" });
      expect(s.calls.some((c) => c.url.endsWith("/llms.txt"))).toBe(false);
    }
  });

  it("a bot wall or 403 on the page: llms.txt is tried (robots.txt allows it); an HTML or missing llms.txt keeps BLOCKED", async () => {
    const wall = () => ({ statusCode: 403 });
    const ok = await reader(stub({ scrape: wall, llms: "# Acme Dental\n> Dental clinics in Leeds, phone +44 113 496 0000.\n" })).read("https://acme-dental.example");
    expect(ok).toMatchObject({ via: "llms.txt" });
    for (const llms of [404, "<!doctype html><html><body>Not found, sorry about that, really</body></html>", "tiny"]) {
      expect(await reader(stub({ scrape: wall, llms })).read("https://acme-dental.example")).toEqual({ skipped: "BLOCKED" });
    }
    // a redirect to another site is not a block of reading: no llms.txt
    const s = stub({ scrape: () => ({ finalUrl: "https://elsewhere.example/" }), llms: "# Acme Dental\n> Dental clinics in Leeds, phone +44 113 496 0000.\n" });
    expect(await reader(s).read("https://acme-dental.example")).toEqual({ skipped: "BLOCKED" });
    expect(s.calls.some((c) => c.url.endsWith("/llms.txt"))).toBe(false);
  });

  it("a page that could not be read at all (provider error, timeout): llms.txt is tried when robots.txt allows it", async () => {
    const llms = ["# Acme Dental", "> Dental clinics in Leeds, phone +44 113 496 0000."].join("\n");
    expect(await reader(stub({ scrape: () => ({ status: 500 }), llms })).read("https://acme-dental.example")).toMatchObject({ via: "llms.txt" });
    expect(await reader(stub({ scrape: () => "throw", llms }), { fetchPage: undefined }).read("https://acme-dental.example")).toMatchObject({ via: "llms.txt" });
  });

  it("a host that does not answer (robots.txt unreachable) is retried once as its www or bare twin, and the twin is used for the page", async () => {
    const s = stub();
    const base = s.fetchLike;
    const fetchLike: FetchLike = async (input, init) => {
      if (input === "https://dnb-india.example/robots.txt") throw new Error("timeout");
      return base(input, init);
    };
    const rd = createDiscoveryPageReader({ apiKey: "k", fetch: fetchLike, clock: instant, assertPublic: async () => undefined });
    const r = await rd.read("https://dnb-india.example/");
    expect("text" in r).toBe(true);
    expect(s.scrapes()[0]!.body).toMatchObject({ url: "https://www.dnb-india.example/" });
  });

  it("paces Firecrawl scrapes to the plan allowance (a rolling minute) and waits once after a 429", async () => {
    let t = 0;
    const clock: Clock = { now: () => t, sleep: async (ms) => void (t += ms) };
    const times: number[] = [];
    const s = stub();
    const inner = s.fetchLike;
    const fetchLike: FetchLike = async (input, init) => {
      if (input === FIRECRAWL_SCRAPE_URL) times.push(t);
      return inner(input, init);
    };
    const rd = createDiscoveryPageReader({ apiKey: "k", fetch: fetchLike, clock, assertPublic: async () => undefined, scrapesPerMinute: 3 });
    for (let i = 0; i < 5; i++) await rd.read(`https://co-${i}.example`);
    expect(times).toHaveLength(5);
    expect(times[2]! - times[0]!).toBeLessThan(60_000); // the first three go out at once
    expect(times[3]! - times[0]!).toBeGreaterThanOrEqual(60_000); // the fourth waits for the minute to pass
    // a 429 (another run shares the account): one wait, one more try
    let n = 0;
    const flaky = createDiscoveryPageReader({
      apiKey: "k", clock, assertPublic: async () => undefined,
      fetch: fetchLike,
      fetchPage: async (u) => {
        if (++n === 1) throw new ResearchFetchError("FETCH_FAILED", "429", { url: u, status: 429 });
        return { markdown: "ok page text", status: 200, finalUrl: u } as never;
      },
    });
    const before = t;
    expect("text" in (await flaky.read("https://flaky.example"))).toBe(true);
    expect(t - before).toBeGreaterThanOrEqual(30_000);
  });

  it("CR-013: readers given the SAME pacer share one Firecrawl allowance (research and Find companies take turns); the pacer wins over scrapesPerMinute", async () => {
    let t = 0;
    const clock: Clock = { now: () => t, sleep: async (ms) => void (t += ms) };
    const times: number[] = [];
    const inner = stub().fetchLike;
    const fetchLike: FetchLike = async (input, init) => {
      if (input === FIRECRAWL_SCRAPE_URL) times.push(t);
      return inner(input, init);
    };
    const pacer = createScrapePacer(2, clock);
    const mk = (extra: Partial<Parameters<typeof createDiscoveryPageReader>[0]> = {}) =>
      createDiscoveryPageReader({ apiKey: "k", fetch: fetchLike, clock, assertPublic: async () => undefined, pacer, ...extra });
    const a = mk();
    const b = mk({ scrapesPerMinute: 100 }); // ignored: the shared pacer decides
    await a.read("https://one.example");
    await b.read("https://two.example");
    await a.read("https://three.example");
    expect(times).toHaveLength(3);
    expect(times[1]! - times[0]!).toBeLessThan(60_000); // two slots were free
    expect(times[2]! - times[0]!).toBeGreaterThanOrEqual(60_000); // the third, from the other reader, waits for the minute to pass
  });

  it("readFull asks Firecrawl for the whole page (header and footer); read keeps the main content only", async () => {
    const s = stub();
    const rd = createDiscoveryPageReader({ apiKey: "k", fetch: s.fetchLike, clock: instant, assertPublic: async () => undefined });
    await rd.read("https://acme-dental.example");
    await rd.readFull!("https://acme-dental.example");
    expect(s.scrapes().map((c) => c.body!.onlyMainContent)).toEqual([true, false]);
  });

  it("readFull keeps the whole page: a contact link in the middle of a long page is not cut away (jadeglobal.com)", async () => {
    const long = `${"intro text ".repeat(3000)}Contact Us for a demo ${"more text ".repeat(6000)}`;
    const s = stub({ scrape: () => ({ markdown: long }) });
    const rd = createDiscoveryPageReader({ apiKey: "k", fetch: s.fetchLike, clock: instant, assertPublic: async () => undefined });
    const main = await rd.read("https://acme-dental.example");
    const full = await rd.readFull!("https://acme-dental.example");
    expect("text" in main && main.text.length).toBe(PAGE_TEXT_MAX);
    expect("text" in main && /contact us/i.test(main.text)).toBe(false); // the plain read cuts it off, as intended
    expect("text" in full && /contact us/i.test(full.text)).toBe(true);
  });

  it("a normal page never asks for llms.txt, and /about and /contact are read as themselves", async () => {
    const s = stub();
    const rd = reader(s);
    await rd.read("https://acme-dental.example");
    await rd.read("https://acme-dental.example/contact");
    expect(s.calls.some((c) => c.url.endsWith("/llms.txt"))).toBe(false);
    expect(s.scrapes().map((c) => c.body!.url)).toEqual(["https://acme-dental.example/", "https://acme-dental.example/contact"]);
  });

  it("a homepage that robots.txt allows is read even when other paths are disallowed", async () => {
    const s = stub({ robots: "User-agent: *\nDisallow: /private/" });
    expect("text" in (await reader(s).read("https://acme-dental.example"))).toBe(true);
  });

  it("a login wall, a captcha, a 403 or a redirect to another domain is BLOCKED", async () => {
    const cases: Scrape[] = [{ markdown: "Please sign in to continue" }, { markdown: "Verify you are human captcha" }, { statusCode: 403 }, { finalUrl: "https://elsewhere.example/" }];
    for (const c of cases) {
      expect(await reader(stub({ scrape: () => c })).read("https://acme-dental.example")).toEqual({ skipped: "BLOCKED" });
    }
  });

  it("a provider error, a network error, a bad host or a private host is FAILED", async () => {
    expect(await reader(stub({ scrape: () => ({ status: 402 }) })).read("https://acme-dental.example")).toEqual({ skipped: "FAILED" });
    expect(await reader(stub({ scrape: () => "throw" }), { fetchPage: undefined }).read("https://acme-dental.example")).toEqual({ skipped: "FAILED" });
    expect(await reader(stub()).read("not a url")).toEqual({ skipped: "FAILED" });
    const s = stub();
    expect(await reader(s, { assertPublic: () => Promise.reject(new Error("private")) }).read("https://acme-dental.example")).toEqual({ skipped: "FAILED" });
    expect(s.calls).toHaveLength(0); // a private host is never requested, not even robots.txt
  });

  it("caps the page text at 20,000 characters", async () => {
    const s = stub({ scrape: () => ({ markdown: "word ".repeat(10_000) }) });
    const r = await reader(s).read("https://acme-dental.example");
    expect("text" in r && r.text.length).toBe(PAGE_TEXT_MAX);
  });

  it("requests at most the allowed pages per reader (cost cap)", async () => {
    const s = stub();
    const rd = reader(s, { maxReads: 2 });
    const out = [];
    for (const d of ["a-one.example", "b-two.example", "c-three.example"]) out.push(await rd.read(`https://${d}`));
    expect(out.map((o) => ("text" in o ? "text" : o.skipped))).toEqual(["text", "text", "FAILED"]);
    expect(s.scrapes()).toHaveLength(2);
  });

  it("never reads more than 25 pages in one run even when asked for more", async () => {
    const s = stub();
    const rd = reader(s, { maxReads: 99 });
    for (let i = 0; i < 40; i++) await rd.read(`https://firm-${i}.example`);
    expect(s.scrapes()).toHaveLength(25);
  });

  it("nothing from the page, the URL or the key is logged", async () => {
    const logged: string[] = [];
    const keys = ["log", "error", "warn", "info"] as const;
    const originals = keys.map((k) => console[k]);
    keys.forEach((k) => (console[k] = (...a: unknown[]) => void logged.push(a.join(" "))));
    try {
      await reader(stub({ scrape: () => ({ markdown: "SECRET-PAGE-TEXT dental clinic" }) })).read("https://acme-dental.example");
      await reader(stub({ scrape: () => ({ status: 500 }) })).read("https://acme-dental.example");
    } finally {
      keys.forEach((k, i) => (console[k] = originals[i]!));
    }
    expect(logged.join("\n")).not.toMatch(/SECRET-PAGE-TEXT|acme-dental|test-key/);
  });
});
