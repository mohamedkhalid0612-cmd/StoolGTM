/** Pure resolver over the fixture sites. M3/M4 suites wrap this in msw handlers or a fake fetcher. */
import { FIXTURE_SITES, type FixturePage } from "./sites";

export type FixtureResponse =
  | { kind: "dns_error"; domain: string }
  | { kind: "http"; status: number; headers: Record<string, string>; body: string; delayMs: number };

/** Resolve `https://<host><path>` against the fixtures. Unknown hosts behave like unresolvable names. */
export function resolveFixture(rawUrl: string): FixtureResponse {
  const url = new URL(rawUrl);
  const host = url.hostname.toLowerCase();
  const site = FIXTURE_SITES[host];
  if (!site || !site.resolves) return { kind: "dns_error", domain: host };
  const path = url.pathname || "/";
  if (path === "/robots.txt") {
    return site.robots === undefined
      ? { kind: "http", status: 404, headers: { "content-type": "text/plain" }, body: "Not found", delayMs: 0 }
      : { kind: "http", status: 200, headers: { "content-type": "text/plain" }, body: site.robots, delayMs: 0 };
  }
  if (site.redirect && path === "/") {
    return { kind: "http", status: site.redirect.status, headers: { location: site.redirect.to }, body: "", delayMs: 0 };
  }
  const page: FixturePage | undefined = site.pages[path];
  if (!page) return { kind: "http", status: 404, headers: { "content-type": "text/plain" }, body: "Not found", delayMs: 0 };
  return {
    kind: "http",
    status: page.status,
    headers: { "content-type": page.contentType ?? "text/html", ...(page.headers ?? {}) },
    body: page.body,
    delayMs: page.delayMs ?? 0,
  };
}

/** Full text of every page of a site (for "snippet appears in page text" checks). */
export function siteText(domain: string): string {
  const site = FIXTURE_SITES[domain];
  return site ? Object.values(site.pages).map((p) => p.body).join("\n\n") : "";
}
