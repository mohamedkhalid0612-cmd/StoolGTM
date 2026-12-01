/**
 * Social links the company lists on its OWN website (CR-008 Phase 1, decision 5). Pure. Reads the markdown and the link lists of the pages the
 * research already fetched; it makes no request, and it never opens a link: a link is recorded as text, with the page that listed it.
 *
 * Only a COMPANY page of one of the five platforms is kept (the patterns of classify.ts: linkedin /company/ and /school/, instagram /<handle>/,
 * x or twitter /<handle>, facebook /<page>/, youtube /@handle and /channel/). Share buttons, profile links of people, posts and every link to another
 * host are ignored. At most MAX_SOCIAL_LINKS, first found first, one per page URL.
 */
import type { SocialLink } from "../../contracts/mentions";
import { parseHttpUrl } from "../discovery/filter";
import { canonicalUrl, socialPageKind, urlKey } from "./classify";

export const MAX_SOCIAL_LINKS = 20;
/** Only this much of one page's text is read for links (a page of the company site, untrusted). */
const MAX_SCAN_CHARS = 400_000;

export interface FetchedPage {
  url: string;
  markdown?: string;
  links?: string[];
}

const URL_IN_TEXT = /https?:\/\/[^\s<>()[\]"'`\\]+/gi;
const TRAILING_PUNCT = /[.,;:!?*_]+$/;

function urlsOf(page: FetchedPage): string[] {
  const out: string[] = [];
  const text = typeof page.markdown === "string" ? page.markdown.slice(0, MAX_SCAN_CHARS) : "";
  for (const m of text.matchAll(URL_IN_TEXT)) out.push(m[0].replace(TRAILING_PUNCT, ""));
  for (const l of page.links ?? []) if (typeof l === "string") out.push(l.trim());
  return out;
}

/** The social links found on the fetched pages of one company: company pages only, no duplicates, at most 20, each with the page that listed it. */
export function extractSocialLinks(pages: readonly FetchedPage[]): SocialLink[] {
  const out: SocialLink[] = [];
  const seen = new Set<string>();
  for (const page of pages ?? []) {
    if (!page || typeof page.url !== "string" || !parseHttpUrl(page.url)) continue;
    for (const candidate of urlsOf(page)) {
      if (out.length >= MAX_SOCIAL_LINKS) return out;
      const kind = socialPageKind(candidate);
      if (!kind || !kind.company) continue;
      const key = urlKey(candidate);
      const url = canonicalUrl(candidate, true);
      if (!key || !url || seen.has(key)) continue;
      seen.add(key);
      out.push({ platform: kind.platform, url, found_on: page.url.slice(0, 2000) });
    }
  }
  return out;
}
