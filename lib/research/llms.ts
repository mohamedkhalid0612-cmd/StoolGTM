/**
 * llms.txt fallback (owner request 2026-12-03). llms.txt is a plain text file that a site publishes on purpose for AI readers
 * (https://host/llms.txt). It is used ONLY when the normal read of a page was stopped (robots.txt forbids the page, or the site blocks automated
 * reading) and it never works around a block:
 *
 *   - robots.txt still decides: the file is requested only when the site's own robots.txt rules allow the exact URL /llms.txt for our user agent.
 *     A site that disallows everything, answers robots.txt with 401/403/5xx, or cannot be reached is NOT asked for llms.txt;
 *   - one plain request with our honest user agent (no proxy, no disguise), no redirect followed (a redirect means a different place), 8 s limit,
 *     200 answers with text only (an HTML page, an empty file or anything over MAX_BYTES is dropped);
 *   - the text is data like any page: the same injection scan and snippet checks apply downstream.
 *
 * Never throws. No URL or text is logged here.
 */
import { PRODUCT_USER_AGENT, type FetchLike, type RobotsPolicy } from "./robots";

export const LLMS_TXT_PATH = "/llms.txt";
export const LLMS_TXT_MAX_CHARS = 20_000;
const MAX_BYTES = 256 * 1024;
const MIN_CHARS = 40;

export const llmsTxtUrl = (host: string): string => `https://${host}${LLMS_TXT_PATH}`;

/** May we ask this site for llms.txt at all? Only when its robots.txt was read and allows exactly that path. */
export function robotsAllowsLlmsTxt(host: string, robots: RobotsPolicy): boolean {
  return !robots.disallowAll && robots.isAllowed(llmsTxtUrl(host));
}

export async function fetchLlmsTxt(host: string, o: { fetch: FetchLike; robots: RobotsPolicy; timeoutMs?: number }): Promise<string | null> {
  if (!robotsAllowsLlmsTxt(host, o.robots)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), o.timeoutMs ?? 8000);
  try {
    const res = await o.fetch(llmsTxtUrl(host), { signal: controller.signal, redirect: "manual", headers: { "User-Agent": PRODUCT_USER_AGENT, Accept: "text/plain, text/markdown;q=0.9" } });
    if (res.status !== 200) return null;
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    if (type.includes("html")) return null;
    const raw = await res.text();
    if (raw.length > MAX_BYTES) return null;
    const text = raw.trim();
    if (text.length < MIN_CHARS || /^<(!doctype|html|\?xml)/i.test(text)) return null;
    return text.slice(0, LLMS_TXT_MAX_CHARS);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
