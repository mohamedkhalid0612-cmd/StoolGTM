/**
 * Company-only filter (decision 6, FR-DSC-3). Pure. Compares on the registrable domain, so a subdomain of a blocked domain is blocked too.
 * The lists are code, not data: every entry has a test (filter.test.ts walks the lists), so adding one is a reviewed change.
 */
import { parse } from "tldts";
import { hostOf } from "../domain";
import { ECOSYSTEM_DOMAINS, JOB_BOARD_DOMAINS, MEDIA_AND_FORUM_DOMAINS, MORE_NEWS_DOMAINS, SITE_BRAND_LABELS, SITE_BRAND_PREFIXES, hostIsBlocked, isPublicBodyHost, labelLooksLikeNonCompany, pathIsJobsPage } from "./sites";
import { hasPhrase, normalizeText } from "./text";

/**
 * Brand labels: the part of the registrable domain before the public suffix. A brand is blocked in EVERY country variant
 * (indeed.co.uk, google.co.uk, amazon.de, yelp.ca, glassdoor.com.au ...). Only distinctive names belong here; a common word
 * (clutch, medium, monster, reed, yell, box) stays a full-domain entry in the lists below so a real company with that name
 * on another suffix is not removed.
 */
export const BRAND_LABELS = [
  // social and content platforms
  "linkedin", "facebook", "instagram", "twitter", "youtube", "tiktok", "pinterest", "reddit", "snapchat", "tumblr", "whatsapp", "quora", "substack",
  // marketplaces, reviews, directories, company databases
  "yelp", "trustpilot", "capterra", "crunchbase", "glassdoor", "tripadvisor", "amazon", "ebay", "etsy", "alibaba", "aliexpress", "wikipedia", "wikidata",
  "zoominfo", "opencorporates", "rocketreach", "owler", "mapquest", "foursquare", "groupon", "gumtree", "yellowpages", "checkatrade", "trustatrader",
  "ratedpeople", "mybuilder", "thomsonlocal", "softwareadvice", "getapp",
  // search, hosting and code platforms
  "google", "yahoo", "duckduckgo", "github", "wordpress", "blogspot", "dropbox", "scribd", "slideshare", "issuu",
  // news and wire services
  "bbc", "cnn", "reuters", "theguardian", "nytimes", "forbes", "dailymail", "techcrunch", "businessinsider", "washingtonpost", "cnbc", "euronews",
  "prnewswire", "businesswire", "globenewswire", "thetimes",
  // job sites
  "indeed", "totaljobs", "ziprecruiter", "simplyhired", "careerbuilder", "recruitee",
  // local directories, company registers and job boards (GB, US, DE, FR, IN)
  "xing", "stepstone", "gelbeseiten", "dasoertliche", "meinestadt", "kununu", "northdata", "firmenwissen", "firmenabc", "creditreform",
  "pagesjaunes", "infogreffe", "pappers", "manageo", "justdial", "naukri", "indiamart", "sulekha", "tradeindia", "tofler", "zaubacorp", "exportersindia",
  "kompass", "europages", "endole", "hotfrog", "cylex", "freeindex", "touchlocal", "superpages", "citysearch", "angieslist", "homeadvisor", "thumbtack", "chamberofcommerce",
];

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
export const AGGREGATOR_PATH_HOSTS = ["sky.com", "aol.com", "bt.com", "virginmedia.com", "talktalk.net"];
export const AGGREGATOR_PATHS = ["/news/", "/jobs/", "/careers/", "/job/", "/vacancies/"];

const NOT_A_COMPANY = new Set<string>([
  ...SOCIAL_DOMAINS, ...DIRECTORY_AND_MARKETPLACE_DOMAINS, ...NEWS_DOMAINS, ...JOB_DOMAINS, ...FILE_HOSTING_DOMAINS,
  ...JOB_BOARD_DOMAINS, ...ECOSYSTEM_DOMAINS, ...MORE_NEWS_DOMAINS, ...MEDIA_AND_FORUM_DOMAINS,
]);
const BRANDS = new Set<string>([...BRAND_LABELS, ...SITE_BRAND_LABELS]);
const AGGREGATOR_HOSTS = new Set(AGGREGATOR_PATH_HOSTS);
/** Subdomain labels that mark a news or jobs section of a portal (news.sky.com, jobs.aol.com). */
export const AGGREGATOR_SUBDOMAINS = ["news", "jobs", "careers", "job", "vacancies"];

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

/**
 * The company's own registrable domain. Private suffixes count (a.wixsite.com, acme.github.io, x.myshopify.com are each their own site, not one shared
 * "wixsite.com"). Pass a full URL or host: a bare "wixsite.com" has no site of its own and gives null.
 */
export function companyDomainOf(hostOrUrl: string): string | null {
  const host = hostOf(hostOrUrl);
  if (!host) return null;
  const info = parse(host, { allowPrivateDomains: true });
  return info.isIp ? null : (info.domain ?? null);
}

/** The registrable domains of the client's own sites (e.g. from the website the ICP was built from). */
export function normalizeOwnDomains(list: string[]): Set<string> {
  const out = new Set<string>();
  for (const d of list) {
    const r = companyDomainOf(d);
    if (r) out.add(r);
  }
  return out;
}

/** Decide whether a result URL can be a prospect company. */
export function classifyUrl(rawUrl: string, ownDomains: Set<string>): DomainVerdict {
  const u = parseHttpUrl(rawUrl);
  if (!u) return { kind: "not_a_company" };
  const host = hostOf(u.href);
  const icann = host ? parse(host) : null; // ICANN suffixes only: platform hosts (blogspot, wordpress) stay blocked as one domain
  const domain = host ? companyDomainOf(host) : null;
  if (!host || !icann || icann.isIp || !icann.domain || !domain) return { kind: "not_a_company" };
  if (ownDomains.has(domain)) return { kind: "own_domain" };
  if (NOT_A_COMPANY.has(icann.domain) || BRANDS.has(icann.domainWithoutSuffix ?? "")) return { kind: "not_a_company" };
  if (suffixBlocked(host) || isPublicBodyHost(host)) return { kind: "not_a_company" };
  // by the words of the name and the page: job boards, recruiters, news, startup directories; hosts such as podcasts.apple.com; jobs pages of any site
  const label = icann.domainWithoutSuffix ?? "";
  if (hostIsBlocked(host) || labelLooksLikeNonCompany(label) || SITE_BRAND_PREFIXES.some((p) => label.startsWith(p)) || pathIsJobsPage(u.pathname)) return { kind: "not_a_company" };
  if (AGGREGATOR_HOSTS.has(icann.domain)) {
    const sub = host.slice(0, Math.max(0, host.length - icann.domain.length - 1)).split(".");
    if (sub.some((l) => AGGREGATOR_SUBDOMAINS.includes(l)) || pathBlocked(u.pathname)) return { kind: "not_a_company" };
  }
  u.search = ""; // a query string or fragment never identifies a company and may carry tracking data
  u.hash = "";
  return { kind: "ok", domain, host, url: u.href };
}

const NON_ALNUM = /[^\p{L}\p{N}]+/u;

/**
 * ICP exclusion words found in the text: whole words or phrases, stem-, case- and accent-insensitive. An exclusion of two characters or fewer
 * ("IT") is ignored unless it is written in upper case, and then it only matches the same upper-case token.
 */
export function matchesExclusion(text: string, exclusions: string[]): boolean {
  return exclusions.some((raw) => {
    const e = raw.trim();
    if (!e) return false;
    if (normalizeText(e).length <= 2) return e === e.toUpperCase() && e !== e.toLowerCase() && text.split(NON_ALNUM).includes(e);
    return hasPhrase(text, e);
  });
}
