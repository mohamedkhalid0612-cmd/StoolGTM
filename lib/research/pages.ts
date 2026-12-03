/**
 * Candidate page selection (PRD §7.5 step 4, "Page choice"; FR-RES-2).
 * Fixed list first, then same-site links from the home page whose text or path suggests news, careers or services.
 * Never other registrable domains; never non-text files; at most 10 pages. Works on markdown only (cheap on CPU).
 */
import { getRegistrableDomain, isSameSite } from "./domain";
import { MAX_PAGES_PER_COMPANY } from "./rate-limit";

export const BASELINE_PATHS = ["/", "/about", "/about-us", "/services", "/news", "/blog", "/careers", "/jobs", "/contact"] as const;

const SKIP_EXT = /\.(pdf|png|jpe?g|gif|svg|webp|ico|zip|gz|mp[34]|mov|avi|docx?|xlsx?|pptx?|css|js|json|xml|rss|woff2?)$/i;
const KEYWORDS = /(news|press|blog|insight|article|career|job|hiring|vacanc|service|solution|product|team|leadership|expansion|opening|case-stud|about|contact)/i;

export function baselineUrls(domain: string): string[] {
  return BASELINE_PATHS.map((p) => `https://${domain}${p}`);
}

/** Extract absolute/relative link targets and their text from markdown (`[text](url)`) and bare URLs. */
export function extractMarkdownLinks(markdown: string, baseUrl: string): { url: string; text: string }[] {
  const out: { url: string; text: string }[] = [];
  const re = /\[([^\]]{0,200})\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(markdown)) !== null && n++ < 2000) {
    try {
      out.push({ url: new URL(m[2], baseUrl).toString(), text: m[1] });
    } catch {
      /* ignore malformed */
    }
  }
  return out;
}

function canonical(u: URL): string {
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "/";
  return `${u.protocol}//${u.hostname.toLowerCase()}${path}`;
}

/**
 * Returns up to `max` (hard cap 10) URLs to fetch. `homeMarkdown` is optional: without it only the fixed list is returned.
 * `domain` is the company's normalized host (see normalizeDomain).
 */
export function selectCandidatePages(domain: string, homeMarkdown?: string, max: number = MAX_PAGES_PER_COMPANY): string[] {
  const cap = Math.max(0, Math.min(max, MAX_PAGES_PER_COMPANY));
  const result: string[] = [];
  const seen = new Set<string>();
  const add = (url: string): void => {
    if (result.length >= cap) return;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") return;
    if (!isSameSite(u.hostname, domain)) return; // never other domains
    if (SKIP_EXT.test(u.pathname)) return;
    u.hash = "";
    u.search = "";
    const key = canonical(u);
    if (seen.has(key)) return;
    seen.add(key);
    result.push(u.toString());
  };

  for (const url of baselineUrls(domain)) add(url);

  if (homeMarkdown && getRegistrableDomain(domain)) {
    const base = `https://${domain}/`;
    const scored = extractMarkdownLinks(homeMarkdown, base)
      .map((l) => ({ ...l, score: (KEYWORDS.test(l.text) ? 2 : 0) + (KEYWORDS.test(safePath(l.url)) ? 1 : 0) }))
      .filter((l) => l.score > 0)
      .sort((a, b) => b.score - a.score);
    for (const l of scored) add(l.url);
  }
  return result;
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}
