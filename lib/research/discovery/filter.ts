/**
 * Company-only filter (decision 6, FR-DSC-3). Pure. Compares on the registrable domain, so a subdomain of a blocked domain is blocked too.
 * The lists are code, not data: every entry has a test (filter.test.ts walks the lists), so adding one is a reviewed change.
 */
import { getRegistrableDomain, hostOf } from "../domain";
import { hasPhrase } from "./text";

export const SOCIAL_DOMAINS = [
  "linkedin.com", "facebook.com", "fb.com", "instagram.com", "x.com", "twitter.com", "t.co", "youtube.com", "youtu.be", "tiktok.com", "pinterest.com",
  "reddit.com", "threads.net", "snapchat.com", "tumblr.com", "whatsapp.com", "telegram.org", "quora.com", "medium.com", "substack.com",
];

export const DIRECTORY_AND_MARKETPLACE_DOMAINS = [
  "yelp.com", "yelp.co.uk", "trustpilot.com", "clutch.co", "g2.com", "capterra.com", "softwareadvice.com", "getapp.com", "yell.com", "checkatrade.com",
  "crunchbase.com", "glassdoor.com", "glassdoor.co.uk", "yellowpages.com", "tripadvisor.com", "tripadvisor.co.uk", "amazon.com", "amazon.co.uk", "ebay.com",
  "ebay.co.uk", "etsy.com", "alibaba.com", "aliexpress.com", "wikipedia.org", "wikidata.org", "bark.com", "trustatrader.com", "ratedpeople.com",
  "mybuilder.com", "thomsonlocal.com", "192.com", "opencorporates.com", "dnb.com", "zoominfo.com", "apollo.io", "rocketreach.co", "lusha.com", "owler.com",
  "manta.com", "bbb.org", "mapquest.com", "foursquare.com", "groupon.com", "gumtree.com", "github.com", "wordpress.com", "blogspot.com", "google.com",
  "bing.com", "yahoo.com", "duckduckgo.com", "msn.com",
];

export const NEWS_DOMAINS = [
  "bbc.co.uk", "bbc.com", "cnn.com", "reuters.com", "theguardian.com", "nytimes.com", "forbes.com", "ft.com", "telegraph.co.uk", "independent.co.uk",
  "dailymail.co.uk", "techcrunch.com", "businessinsider.com", "wsj.com", "washingtonpost.com", "bloomberg.com", "cnbc.com", "economist.com", "thetimes.co.uk",
  "mirror.co.uk", "euronews.com", "prnewswire.com", "businesswire.com", "globenewswire.com",
];

export const JOB_DOMAINS = [
  "indeed.com", "reed.co.uk", "totaljobs.com", "monster.com", "ziprecruiter.com", "cv-library.co.uk", "jobsite.co.uk", "simplyhired.com", "careerbuilder.com",
  "workable.com", "lever.co", "greenhouse.io", "recruitee.com",
];

export const FILE_HOSTING_DOMAINS = ["dropbox.com", "box.com", "scribd.com", "slideshare.net", "issuu.com", "archive.org", "pdfcoffee.com"];

/** Government, military, education and health-service suffixes: public bodies are not prospects. Matched on a label boundary. */
export const BLOCKED_SUFFIXES = ["gov", "gov.uk", "gov.au", "gov.in", "gov.ie", "gouv.fr", "mil", "edu", "edu.au", "ac.uk", "nhs.uk", "europa.eu"];

/** Portals that are real companies but publish news and job boards for others: only their /news/, /jobs/ and /careers/ paths are blocked, the rest of the host is allowed. */
export const AGGREGATOR_PATH_HOSTS = ["sky.com", "aol.com", "yahoo.co.uk", "bt.com", "virginmedia.com", "talktalk.net"];
export const AGGREGATOR_PATHS = ["/news/", "/jobs/", "/careers/", "/job/", "/vacancies/"];

const NOT_A_COMPANY = new Set<string>([...SOCIAL_DOMAINS, ...DIRECTORY_AND_MARKETPLACE_DOMAINS, ...NEWS_DOMAINS, ...JOB_DOMAINS, ...FILE_HOSTING_DOMAINS]);
const AGGREGATOR_HOSTS = new Set(AGGREGATOR_PATH_HOSTS);

export type DomainVerdict = { kind: "ok"; domain: string; host: string; url: string } | { kind: "not_a_company" } | { kind: "own_domain" };

/** Parse an http(s) URL; null for anything else (javascript:, data:, credentials in the URL, garbage). */
export function parseHttpUrl(raw: string): URL | null {
  try {
    const u = new URL((raw ?? "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    return u;
  } catch {
    return null;
  }
}

function suffixBlocked(host: string): boolean {
  return BLOCKED_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

function pathBlocked(path: string): boolean {
  const p = `${path.toLowerCase()}/`.replace(/\/{2,}/g, "/");
  return AGGREGATOR_PATHS.some((x) => p.includes(x));
}

/** The registrable domains of the client's own sites (e.g. from the website the ICP was built from). */
export function normalizeOwnDomains(list: string[]): Set<string> {
  const out = new Set<string>();
  for (const d of list) {
    const r = getRegistrableDomain(d);
    if (r) out.add(r);
  }
  return out;
}

/** Decide whether a result URL can be a prospect company. */
export function classifyUrl(rawUrl: string, ownDomains: Set<string>): DomainVerdict {
  const u = parseHttpUrl(rawUrl);
  if (!u) return { kind: "not_a_company" };
  const host = hostOf(u.href);
  const domain = host ? getRegistrableDomain(host) : null;
  if (!host || !domain) return { kind: "not_a_company" };
  if (ownDomains.has(domain)) return { kind: "own_domain" };
  if (NOT_A_COMPANY.has(domain)) return { kind: "not_a_company" };
  if (suffixBlocked(host)) return { kind: "not_a_company" };
  if (AGGREGATOR_HOSTS.has(domain) && pathBlocked(u.pathname)) return { kind: "not_a_company" };
  return { kind: "ok", domain, host, url: u.href };
}

/** ICP exclusion words found in the text (whole words or phrases, case and accent insensitive). */
export function matchesExclusion(text: string, exclusions: string[]): boolean {
  return exclusions.some((e) => hasPhrase(text, e));
}
