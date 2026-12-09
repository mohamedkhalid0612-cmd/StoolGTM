/**
 * llms.txt / llms-full.txt fallback (owner requests 2026-12-03 and 2026-12-09, CR-010 and CR-013). These are plain text files that a site publishes
 * on purpose for AI readers (https://host/llms.txt, https://host/llms-full.txt). They are used ONLY when the normal read of the site failed or gave
 * too little evidence, and they never work around a block:
 *
 *   - robots.txt still decides when it can be read: the file is requested only when the site's own rules allow the exact URL for our user agent.
 *     A site that disallows everything is NOT asked.
 *   - CR-013 exception: when robots.txt was refused (401/403/429) or could not be read (timeout, 5xx) its rules are UNKNOWN, not "no". Then
 *     `robotsUnknown` is set and the two files (and the pages they link to) are requested without a robots check. This is a policy decision of the
 *     owner (2026-12-09); the caller decides it, this module only follows the flag;
 *   - one plain request per file with our honest user agent (no proxy, no disguise), no redirect followed (a redirect means a different place),
 *     200 answers with text only (an HTML page, an empty file or anything too large is dropped). One exception, only when the caller asks
 *     (`followWwwRedirect`, research only): the redirect between a name and its own www twin, same path, https, one hop;
 *   - the text is data like any page: the same injection scan and snippet checks apply downstream.
 *
 * Never throws. No URL or text is logged here.
 */
import { PRODUCT_USER_AGENT, type FetchLike, type RobotsPolicy } from "./robots";

export const LLMS_TXT_PATH = "/llms.txt";
export const LLMS_FULL_TXT_PATH = "/llms-full.txt";
export const LLMS_TXT_MAX_CHARS = 20_000;
/** llms-full.txt is the whole site as text and can be huge: at most 1 MB is downloaded and the first 40,000 characters are used (the extractor's page limit, MAX_PAGE_CHARS in lib/ai/prompts.ts). */
export const LLMS_FULL_TXT_MAX_CHARS = 40_000;
export const LLMS_FULL_TXT_MAX_BYTES = 1024 * 1024;
const MAX_BYTES = 256 * 1024;
const MIN_CHARS = 40;
const LLMS_TXT_TIMEOUT_MS = 8000;
const LLMS_FULL_TXT_TIMEOUT_MS = 15_000;

export type LlmsFileKind = "llms.txt" | "llms-full.txt";

export const llmsFileUrl = (host: string, kind: LlmsFileKind): string => `https://${host}${kind === "llms.txt" ? LLMS_TXT_PATH : LLMS_FULL_TXT_PATH}`;
export const llmsTxtUrl = (host: string): string => llmsFileUrl(host, "llms.txt");
export const llmsFullTxtUrl = (host: string): string => llmsFileUrl(host, "llms-full.txt");

/** May we ask this site for llms.txt at all? Only when its robots.txt was read and allows exactly that path. */
export function robotsAllowsLlmsTxt(host: string, robots: RobotsPolicy): boolean {
  return !robots.disallowAll && robots.isAllowed(llmsTxtUrl(host));
}

export interface LlmsFileOptions {
  fetch: FetchLike;
  robots: RobotsPolicy;
  /** robots.txt was refused or could not be read (CR-013): its rules are unknown, so they are not applied to this file. */
  robotsUnknown?: boolean;
  /**
   * Owner decision 2026-12-09 (CR-013, found on a real company: zoho.com answers 301 to www.zoho.com and only www has the file): follow ONE redirect, and
   * only the www twin of this very host (zoho.com <-> www.zoho.com), https, the same file path, no query. Any other redirect still means a different
   * place and is dropped. Off by default: Find companies is unchanged.
   */
  followWwwRedirect?: boolean;
  timeoutMs?: number;
}

/** Where a file was actually read from (the address the text came from is the provenance of every fact taken from it). */
export interface LlmsFileRead {
  text: string;
  url: string;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** The redirect target when it is the www twin of `host`, https, with exactly the requested path; otherwise null. */
function wwwTwinTarget(host: string, requested: string, location: string | null): string | null {
  if (!location) return null;
  let target: URL;
  try {
    target = new URL(location, requested);
  } catch {
    return null;
  }
  const from = host.toLowerCase();
  const to = target.hostname.toLowerCase();
  const isTwin = to === `www.${from}` || from === `www.${to}`;
  if (!isTwin || target.protocol !== "https:" || target.port !== "" || target.username !== "" || target.password !== "") return null;
  if (target.pathname !== new URL(requested).pathname || target.search !== "" || target.hash !== "") return null;
  return target.toString();
}

/** Reads at most `maxBytes` of the body (the rest is never downloaded) and decodes it as text. */
async function readCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, maxBytes);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let out = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value.byteLength > maxBytes - bytes ? value.subarray(0, maxBytes - bytes) : value;
    bytes += chunk.byteLength;
    out += decoder.decode(chunk, { stream: true });
    if (bytes >= maxBytes) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  return out + decoder.decode();
}

/** The text of the file and the address it was read from (null when nothing usable was found). Never throws. */
export async function readLlmsFile(host: string, kind: LlmsFileKind, o: LlmsFileOptions): Promise<LlmsFileRead | null> {
  const url = llmsFileUrl(host, kind);
  if (!o.robotsUnknown && (o.robots.disallowAll || !o.robots.isAllowed(url))) return null;
  const full = kind === "llms-full.txt";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), o.timeoutMs ?? (full ? LLMS_FULL_TXT_TIMEOUT_MS : LLMS_TXT_TIMEOUT_MS));
  const request = (target: string): Promise<Response> =>
    o.fetch(target, { signal: controller.signal, redirect: "manual", headers: { "User-Agent": PRODUCT_USER_AGENT, Accept: "text/plain, text/markdown;q=0.9" } });
  try {
    let readFrom = url;
    let res = await request(url);
    if (o.followWwwRedirect && REDIRECT_STATUSES.has(res.status)) {
      const next = wwwTwinTarget(host, url, res.headers.get("location"));
      await res.body?.cancel().catch(() => undefined);
      // robots.txt applies to the new address as well (same path, so its rules for this path are the ones already read).
      if (next === null || (!o.robotsUnknown && !o.robots.isAllowed(next))) return null;
      readFrom = next;
      res = await request(next); // one hop only: a second redirect is not 200 and is dropped below
    }
    if (res.status !== 200) return null;
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    if (type.includes("html")) return null;
    const raw = full ? await readCapped(res, LLMS_FULL_TXT_MAX_BYTES) : await res.text();
    if (!full && raw.length > MAX_BYTES) return null;
    const text = raw.trim();
    if (text.length < MIN_CHARS || /^<(!doctype|html|\?xml)/i.test(text)) return null;
    return { text: text.slice(0, full ? LLMS_FULL_TXT_MAX_CHARS : LLMS_TXT_MAX_CHARS), url: readFrom };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Same as readLlmsFile, only the text (what Find companies uses). */
export async function fetchLlmsFile(host: string, kind: LlmsFileKind, o: LlmsFileOptions): Promise<string | null> {
  return (await readLlmsFile(host, kind, o))?.text ?? null;
}

/** llms.txt only, robots.txt obeyed: what Find companies uses (unchanged behaviour). */
export async function fetchLlmsTxt(host: string, o: { fetch: FetchLike; robots: RobotsPolicy; timeoutMs?: number }): Promise<string | null> {
  return fetchLlmsFile(host, "llms.txt", { fetch: o.fetch, robots: o.robots, ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) });
}
