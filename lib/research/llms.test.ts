import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchLlmsFile,
  fetchLlmsTxt,
  LLMS_FULL_TXT_MAX_BYTES,
  LLMS_FULL_TXT_MAX_CHARS,
  LLMS_TXT_MAX_CHARS,
  llmsFileUrl,
  llmsFullTxtUrl,
  llmsTxtUrl,
  readLlmsFile,
} from "./llms";
import { allowAll, PRODUCT_USER_AGENT, type FetchLike, type RobotsPolicy } from "./robots";

const HOST = "generic.example";
const BODY = "# Generic Co\n> We build scheduling software for dental clinics in Leeds.";

const denyAll: RobotsPolicy = { outcome: "BLOCKED", disallowAll: true, isAllowed: () => false, crawlDelayMs: 0 };
/** A readable robots.txt that forbids exactly llms-full.txt. */
const noFull: RobotsPolicy = { outcome: "RULES", disallowAll: false, isAllowed: (u) => !u.endsWith("/llms-full.txt"), crawlDelayMs: 0 };
const open = allowAll("NO_ROBOTS_FILE");

const text = (body: string, init: ResponseInit = {}): Response => new Response(body, { status: 200, headers: { "content-type": "text/plain; charset=utf-8" }, ...init });

function recorder(answer: (url: string) => Response | Promise<Response>): { fetch: FetchLike; calls: { url: string; init?: Parameters<FetchLike>[1] }[] } {
  const calls: { url: string; init?: Parameters<FetchLike>[1] }[] = [];
  return {
    calls,
    fetch: (async (url: string, init?: Parameters<FetchLike>[1]) => {
      calls.push({ url, init });
      return answer(url);
    }) as FetchLike,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("llms file addresses", () => {
  it("are on the company's own host", () => {
    expect(llmsTxtUrl(HOST)).toBe("https://generic.example/llms.txt");
    expect(llmsFullTxtUrl(HOST)).toBe("https://generic.example/llms-full.txt");
    expect(llmsFileUrl(HOST, "llms.txt")).toBe(llmsTxtUrl(HOST));
  });
});

describe("fetchLlmsFile: what is requested and how", () => {
  it("sends one plain request with our honest user agent and never follows a redirect", async () => {
    const r = recorder(() => text(BODY));
    expect(await fetchLlmsFile(HOST, "llms.txt", { fetch: r.fetch, robots: open })).toBe(BODY);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0].url).toBe("https://generic.example/llms.txt");
    expect(r.calls[0].init?.redirect).toBe("manual");
    expect(r.calls[0].init?.headers?.["User-Agent"]).toBe(PRODUCT_USER_AGENT);
  });

  it("asks for llms-full.txt at its own address", async () => {
    const r = recorder(() => text(BODY));
    expect(await fetchLlmsFile(HOST, "llms-full.txt", { fetch: r.fetch, robots: open })).toBe(BODY);
    expect(r.calls[0].url).toBe("https://generic.example/llms-full.txt");
  });
});

describe("fetchLlmsFile: robots.txt", () => {
  it("is obeyed per file when it could be read: a file it forbids is not requested", async () => {
    const r = recorder(() => text(BODY));
    expect(await fetchLlmsFile(HOST, "llms-full.txt", { fetch: r.fetch, robots: noFull })).toBeNull();
    expect(r.calls).toHaveLength(0);
    expect(await fetchLlmsFile(HOST, "llms.txt", { fetch: r.fetch, robots: noFull })).toBe(BODY); // the other file is allowed
    expect(r.calls).toHaveLength(1);
  });

  it("a disallow-all policy means no request when robots.txt is known", async () => {
    const r = recorder(() => text(BODY));
    expect(await fetchLlmsFile(HOST, "llms.txt", { fetch: r.fetch, robots: denyAll })).toBeNull();
    expect(await fetchLlmsFile(HOST, "llms-full.txt", { fetch: r.fetch, robots: denyAll, robotsUnknown: false })).toBeNull();
    expect(r.calls).toHaveLength(0);
  });

  it("CR-013: when robots.txt was refused or unreadable (robotsUnknown) the files are requested without a robots check", async () => {
    const r = recorder(() => text(BODY));
    expect(await fetchLlmsFile(HOST, "llms.txt", { fetch: r.fetch, robots: denyAll, robotsUnknown: true })).toBe(BODY);
    expect(await fetchLlmsFile(HOST, "llms-full.txt", { fetch: r.fetch, robots: denyAll, robotsUnknown: true })).toBe(BODY);
    expect(r.calls.map((c) => c.url)).toEqual([llmsTxtUrl(HOST), llmsFullTxtUrl(HOST)]);
  });
});

describe("fetchLlmsFile: answers that are dropped", () => {
  it.each([
    ["a redirect (a different place)", () => new Response("", { status: 301, headers: { location: "https://elsewhere.example/llms.txt" } })],
    ["404", () => new Response("Not found", { status: 404 })],
    ["403", () => new Response("Forbidden", { status: 403 })],
    ["500", () => new Response("error", { status: 500 })],
    ["an HTML content type", () => new Response(`<html><body>${BODY}</body></html>`, { status: 200, headers: { "content-type": "text/html" } })],
    ["an HTML page with a text content type", () => text("<!DOCTYPE html><html><body>Welcome to our website, the page you asked for</body></html>")],
    ["an XML answer", () => text('<?xml version="1.0"?><root>something that is not a text file for AI readers</root>')],
    ["a body shorter than 40 characters", () => text("# Tiny")],
    ["an empty body", () => text("   \n  ")],
  ])("%s", async (_name, answer) => {
    for (const kind of ["llms.txt", "llms-full.txt"] as const) {
      const r = recorder(answer);
      expect(await fetchLlmsFile(HOST, kind, { fetch: r.fetch, robots: open })).toBeNull();
    }
  });

  it("a failed request or a timeout is null, never an error", async () => {
    const boom: FetchLike = async () => {
      throw new TypeError("fetch failed");
    };
    const aborted: FetchLike = async () => {
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    };
    expect(await fetchLlmsFile(HOST, "llms.txt", { fetch: boom, robots: open })).toBeNull();
    expect(await fetchLlmsFile(HOST, "llms-full.txt", { fetch: aborted, robots: open })).toBeNull();
  });
});

/** An answer that redirects, as a site does between its bare name and its www name. */
const moved = (to: string, status = 301): Response => new Response("", { status, headers: { location: to } });

describe("readLlmsFile: the www redirect (owner decision 2026-12-09, found on a real company whose bare name redirects to www)", () => {
  const BARE = "zoho.example";
  const WWW = "www.zoho.example";
  const opts = (r: ReturnType<typeof recorder>, extra: Partial<Parameters<typeof readLlmsFile>[2]> = {}) => ({ fetch: r.fetch, robots: open, followWwwRedirect: true, ...extra });

  it("the bare name redirects to its www twin: the file is read from www and the result says where it came from", async () => {
    const r = recorder((u) => (u.startsWith(`https://${BARE}/`) ? moved(`https://${WWW}/llms.txt`) : text(BODY)));
    const got = await readLlmsFile(BARE, "llms.txt", opts(r));
    expect(got).toEqual({ text: BODY, url: `https://${WWW}/llms.txt` });
    expect(r.calls.map((c) => c.url)).toEqual([`https://${BARE}/llms.txt`, `https://${WWW}/llms.txt`]);
    expect(r.calls.every((c) => c.init?.redirect === "manual" && c.init?.headers?.["User-Agent"] === PRODUCT_USER_AGENT)).toBe(true);
  });

  it("the other way round (www stored, the file on the bare name) and for llms-full.txt, with 302, 307 and 308 too", async () => {
    for (const status of [302, 307, 308]) {
      const r = recorder((u) => (u.startsWith(`https://${WWW}/`) ? moved(`https://${BARE}/llms-full.txt`, status) : text(BODY)));
      expect(await readLlmsFile(WWW, "llms-full.txt", opts(r))).toEqual({ text: BODY, url: `https://${BARE}/llms-full.txt` });
    }
  });

  it("a relative Location that stays on the same name is not a www redirect and is dropped (and cannot loop)", async () => {
    const r = recorder(() => moved("/llms.txt"));
    expect(await readLlmsFile(BARE, "llms.txt", opts(r))).toBeNull();
    expect(r.calls).toHaveLength(1);
  });

  it.each([
    ["another site", "https://elsewhere.example/llms.txt"],
    ["another site that only looks like the www twin", "https://www.zoho.example.evil.example/llms.txt"],
    ["a different subdomain", "https://docs.zoho.example/llms.txt"],
    ["another path on the same site", `https://${WWW}/somewhere-else.txt`],
    ["the same path with a query", `https://${WWW}/llms.txt?x=1`],
    ["plain http", `http://${WWW}/llms.txt`],
    ["a port", `https://${WWW}:8443/llms.txt`],
    ["credentials in the address", `https://user:pw@${WWW}/llms.txt`],
    ["an unparseable address", "http://"],
  ])("a redirect to %s is dropped and nothing more is requested", async (_name, to) => {
    const r = recorder(() => moved(to));
    expect(await readLlmsFile(BARE, "llms.txt", opts(r))).toBeNull();
    expect(r.calls).toHaveLength(1);
  });

  it("a redirect without a Location is dropped", async () => {
    const r = recorder(() => new Response("", { status: 301 }));
    expect(await readLlmsFile(BARE, "llms.txt", opts(r))).toBeNull();
    expect(r.calls).toHaveLength(1);
  });

  it("only one hop: a second redirect after the www redirect is dropped", async () => {
    const r = recorder((u) => (u.startsWith(`https://${BARE}/`) ? moved(`https://${WWW}/llms.txt`) : moved(`https://${BARE}/llms.txt`)));
    expect(await readLlmsFile(BARE, "llms.txt", opts(r))).toBeNull();
    expect(r.calls).toHaveLength(2);
  });

  it("the answer behind the redirect gets the same checks (HTML, too short, not 200)", async () => {
    for (const answer of [
      () => new Response(`<html><body>${BODY}</body></html>`, { status: 200, headers: { "content-type": "text/html" } }),
      () => text("# Tiny"),
      () => new Response("Not found", { status: 404 }),
    ]) {
      const r = recorder((u) => (u.startsWith(`https://${BARE}/`) ? moved(`https://${WWW}/llms.txt`) : answer()));
      expect(await readLlmsFile(BARE, "llms.txt", opts(r))).toBeNull();
    }
  });

  it("robots.txt still decides: a readable robots.txt that forbids the path stops the request before and after the redirect", async () => {
    const forbidsFile: RobotsPolicy = { outcome: "RULES", disallowAll: false, isAllowed: (u) => !u.endsWith("/llms.txt"), crawlDelayMs: 0 };
    const r = recorder(() => text(BODY));
    expect(await readLlmsFile(BARE, "llms.txt", opts(r, { robots: forbidsFile }))).toBeNull();
    expect(r.calls).toHaveLength(0);
    // robots.txt allows the first address but not the one it redirects to: that request is never sent
    const onlyBare: RobotsPolicy = { outcome: "RULES", disallowAll: false, isAllowed: (u) => !u.includes(`//${WWW}/`), crawlDelayMs: 0 };
    const r2 = recorder((u) => (u.startsWith(`https://${BARE}/`) ? moved(`https://${WWW}/llms.txt`) : text(BODY)));
    expect(await readLlmsFile(BARE, "llms.txt", opts(r2, { robots: onlyBare }))).toBeNull();
    expect(r2.calls.map((c) => c.url)).toEqual([`https://${BARE}/llms.txt`]);
  });

  it("when robots.txt was refused or unreadable (robotsUnknown) the redirect is followed without a robots check, as for the first address", async () => {
    const r = recorder((u) => (u.startsWith(`https://${BARE}/`) ? moved(`https://${WWW}/llms.txt`) : text(BODY)));
    expect(await readLlmsFile(BARE, "llms.txt", opts(r, { robots: denyAll, robotsUnknown: true }))).toEqual({ text: BODY, url: `https://${WWW}/llms.txt` });
  });

  it("off by default: without followWwwRedirect a redirect is dropped and Find companies behaves as before", async () => {
    const r = recorder((u) => (u.startsWith(`https://${BARE}/`) ? moved(`https://${WWW}/llms.txt`) : text(BODY)));
    expect(await readLlmsFile(BARE, "llms.txt", { fetch: r.fetch, robots: open })).toBeNull();
    expect(await fetchLlmsFile(BARE, "llms.txt", { fetch: r.fetch, robots: open })).toBeNull();
    expect(await fetchLlmsTxt(BARE, { fetch: r.fetch, robots: open })).toBeNull();
    expect(r.calls).toHaveLength(3); // one request each, never a second
  });

  it("without a redirect nothing changes: one request, and the result carries the requested address", async () => {
    const r = recorder(() => text(BODY));
    expect(await readLlmsFile(HOST, "llms.txt", opts(r))).toEqual({ text: BODY, url: "https://generic.example/llms.txt" });
    expect(r.calls).toHaveLength(1);
  });

  it("fetchLlmsFile returns only the text of the same read", async () => {
    const r = recorder((u) => (u.startsWith(`https://${BARE}/`) ? moved(`https://${WWW}/llms.txt`) : text(BODY)));
    expect(await fetchLlmsFile(BARE, "llms.txt", opts(r))).toBe(BODY);
  });
});

describe("fetchLlmsFile: size limits (owner decision D10)", () => {
  it("llms.txt: the first 20,000 characters are used; a body above 256 KB is dropped (unchanged)", async () => {
    const long = "word ".repeat(10_000); // 50,000 chars
    expect((await fetchLlmsFile(HOST, "llms.txt", { fetch: recorder(() => text(long)).fetch, robots: open }))?.length).toBeLessThanOrEqual(LLMS_TXT_MAX_CHARS);
    expect(LLMS_TXT_MAX_CHARS).toBe(20_000);
    const huge = "x".repeat(256 * 1024 + 1);
    expect(await fetchLlmsFile(HOST, "llms.txt", { fetch: recorder(() => text(huge)).fetch, robots: open })).toBeNull();
  });

  it("llms-full.txt: the first 40,000 characters are used", async () => {
    const long = "word ".repeat(30_000); // 150,000 chars
    const got = await fetchLlmsFile(HOST, "llms-full.txt", { fetch: recorder(() => text(long)).fetch, robots: open });
    expect(LLMS_FULL_TXT_MAX_CHARS).toBe(40_000);
    expect(got).toHaveLength(LLMS_FULL_TXT_MAX_CHARS);
    expect(got).toBe(long.trim().slice(0, LLMS_FULL_TXT_MAX_CHARS));
  });

  it("llms-full.txt: at most 1 MB is downloaded; the rest of a huge file is never read", async () => {
    const chunk = new TextEncoder().encode("a".repeat(64 * 1024));
    let sent = 0;
    const total = 5 * 1024 * 1024; // the site offers 5 MB
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= total) return controller.close();
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const got = await fetchLlmsFile(HOST, "llms-full.txt", { fetch: recorder(() => new Response(stream, { status: 200, headers: { "content-type": "text/plain" } })).fetch, robots: open });
    expect(got).toHaveLength(LLMS_FULL_TXT_MAX_CHARS); // not dropped for being large: cut
    expect(LLMS_FULL_TXT_MAX_BYTES).toBe(1024 * 1024);
    expect(sent).toBeLessThan(2 * 1024 * 1024); // far below the 5 MB offered (a stream may read one chunk ahead)
  });
});

describe("fetchLlmsFile: time limits (8 s for llms.txt, 15 s for llms-full.txt)", () => {
  /** A request that never answers until it is aborted. */
  const hanging: FetchLike = (_url, init) =>
    new Promise<Response>((_res, rej) => {
      init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })));
    });

  it.each([
    ["llms.txt", 8000],
    ["llms-full.txt", 15_000],
  ] as const)("%s gives up after %i ms", async (kind, limit) => {
    vi.useFakeTimers();
    let settled = false;
    const p = fetchLlmsFile(HOST, kind, { fetch: hanging, robots: open }).then((v) => {
      settled = true;
      return v;
    });
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await p).toBeNull();
  });
});

describe("fetchLlmsTxt (what Find companies uses): behaviour unchanged", () => {
  it("reads llms.txt when robots.txt allows it and never when it does not", async () => {
    const r = recorder(() => text(BODY));
    expect(await fetchLlmsTxt(HOST, { fetch: r.fetch, robots: open })).toBe(BODY);
    expect(await fetchLlmsTxt(HOST, { fetch: r.fetch, robots: denyAll })).toBeNull();
    expect(r.calls).toHaveLength(1);
  });
});
