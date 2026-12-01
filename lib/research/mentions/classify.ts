/**
 * Classification and keep rules for public mentions (CR-008 Phase 1, decisions 1, 4 and 5). Pure: no network, no model, no clock.
 *
 * Everything here is code. Titles, snippets and URLs come from a search engine (and the links from a company website): untrusted data. They are
 * compared, never evaluated, never turned into a pattern (no regex is built from a company name), never sent to an AI. The text is kept as plain text.
 *
 * The rules, in the order classifyResult applies them:
 *  1. not an http(s) URL                                   -> dropped, counted as "not about the company"
 *  2. the company's own domain (already researched)        -> dropped, "not about the company"
 *  3. a social host: only a COMPANY page is kept (linkedin /company/ or /school/, instagram /<handle>/, x /<handle>, facebook /<page>/, youtube /@handle or
 *     /channel/); a personal profile, a post, a reel, a story, a group, a video or any other path is dropped as "personal"; social hosts we do not
 *     look for (tiktok, reddit, medium ...) are dropped as "personal" too (content by people)
 *  4. directories, databases, job boards, public bodies, file hosts, forums, a jobs page or a list/directory title -> dropped, "not about the company"
 *  5. an empty snippet                                     -> dropped, "not about the company"
 *  6. the title or snippet must name the company (whole word, name of at least 3 characters) or its domain -> else dropped, "not about the company"
 */
import { parse } from "tldts";
import { MENTION_SNIPPET_MAX, PLATFORM_HOSTS, type MentionPlatform } from "../../contracts/mentions";
import type { RawSearchResult } from "../../contracts/discovery";
import { BRAND_LABELS, DIRECTORY_AND_MARKETPLACE_DOMAINS, FILE_HOSTING_DOMAINS, JOB_DOMAINS, NEWS_DOMAINS, SOCIAL_DOMAINS, companyDomainOf, parseHttpUrl } from "../discovery/filter";
import { ECOSYSTEM_DOMAINS, JOB_BOARD_DOMAINS, MEDIA_AND_FORUM_DOMAINS, MORE_NEWS_DOMAINS, SITE_BRAND_LABELS, articleOrListCue, hostIsBlocked, isPublicBodyHost, labelLooksLikeNonCompany, pathIsJobsPage } from "../discovery/sites";
import { cleanText, normalizeText } from "../discovery/text";

export type SocialPlatform = Exclude<MentionPlatform, "NEWS" | "WEB">;

/** Why a result was dropped. "personal" feeds MentionCounts.personal_removed; every other reason feeds not_about_company. */
export type DropReason = "invalid_url" | "own_domain" | "personal" | "directory" | "empty_snippet" | "not_about_company";

export type Classified =
  | { kind: "keep"; platform: MentionPlatform; url: string; title: string; snippet: string }
  | { kind: "drop"; reason: DropReason };

// ---------------------------------------------------------------------------------------------------------------------
// Hosts and platforms
// ---------------------------------------------------------------------------------------------------------------------

const PLATFORM_BY_DOMAIN = new Map<string, SocialPlatform>();
for (const [platform, hosts] of Object.entries(PLATFORM_HOSTS) as Array<[SocialPlatform, string[]]>) {
  for (const h of hosts) PLATFORM_BY_DOMAIN.set(h, platform);
}

const labelOf = (domain: string): string => domain.split(".")[0] ?? "";
const NEWS_SET = new Set<string>([...NEWS_DOMAINS, ...MORE_NEWS_DOMAINS]);
const NEWS_LABELS = new Set<string>([...NEWS_SET].map(labelOf));
const SOCIAL_SET = new Set<string>(SOCIAL_DOMAINS);
const SOCIAL_LABELS = new Set<string>([...SOCIAL_SET].filter((d) => labelOf(d).length > 3).map(labelOf));

/** Directories, marketplaces, databases, job boards, ecosystem lists, file hosts, forums and media sites of M4b. News and social hosts are NOT in this set. */
export const MENTION_DIRECTORY_DOMAINS: ReadonlySet<string> = new Set(
  [...DIRECTORY_AND_MARKETPLACE_DOMAINS, ...JOB_DOMAINS, ...FILE_HOSTING_DOMAINS, ...JOB_BOARD_DOMAINS, ...ECOSYSTEM_DOMAINS, ...MEDIA_AND_FORUM_DOMAINS].filter(
    (d) => !NEWS_SET.has(d) && !SOCIAL_SET.has(d),
  ),
);
/** The brand labels of M4b minus news and social ones, blocked in every country variant (indeed.co.uk, yelp.ca ...). */
export const MENTION_DIRECTORY_BRANDS: ReadonlySet<string> = new Set([...BRAND_LABELS, ...SITE_BRAND_LABELS].filter((l) => !NEWS_LABELS.has(l) && !SOCIAL_LABELS.has(l)));

/** A news label by its words (gulfnews, localnews, news.example): kept as NEWS, never mistaken for a directory. */
function labelIsNews(label: string): boolean {
  const l = label.toLowerCase();
  return NEWS_LABELS.has(l) || l.endsWith("news") || l.split(/[^a-z]+/).includes("news");
}

/** The registrable domain under the ICANN list only (blogspot.com is one domain here), like the M4b filter. */
function icannDomainOf(host: string): { domain: string; label: string } | null {
  const info = parse(host);
  if (info.isIp || !info.domain) return null;
  return { domain: info.domain, label: info.domainWithoutSuffix ?? "" };
}

function hostOfUrl(u: URL): string {
  return u.hostname.toLowerCase().replace(/\.$/, "");
}

/** The social platform whose host this URL is on, or null. Registrable-domain based: uk.linkedin.com and m.facebook.com count, notlinkedin.com does not. */
export function platformOfUrl(rawUrl: string): SocialPlatform | null {
  const u = parseHttpUrl(rawUrl);
  if (!u) return null;
  const d = icannDomainOf(hostOfUrl(u));
  return d ? (PLATFORM_BY_DOMAIN.get(d.domain) ?? null) : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Company pages versus personal profiles and posts (decision 4)
// ---------------------------------------------------------------------------------------------------------------------

const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const IG_HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const FB_PAGE = /^[A-Za-z0-9.-]{3,80}$/;
const FB_ALL_DIGITS = /^\d+$/;
const YT_HANDLE = /^@[A-Za-z0-9._-]{3,30}$/;

const X_RESERVED = new Set(["home", "explore", "search", "i", "hashtag", "intent", "share", "login", "signup", "settings", "messages", "notifications", "compose", "tos", "privacy", "about", "download", "jobs", "lists", "topics", "communities", "account", "oauth"]);
const IG_RESERVED = new Set(["p", "reel", "reels", "stories", "tv", "explore", "accounts", "direct", "about", "legal", "developer", "web", "challenge", "directory", "locations", "tags", "popular", "emails", "session", "oauth"]);
const FB_RESERVED = new Set([
  "people", "profile.php", "groups", "watch", "marketplace", "events", "photo", "photo.php", "photos", "share", "sharer", "sharer.php", "story.php", "permalink.php", "login",
  "login.php", "public", "hashtag", "posts", "reel", "reels", "videos", "gaming", "stories", "help", "policies", "privacy", "about", "ads", "business", "l.php", "dialog", "plugins", "tr",
  "friends", "notes", "settings", "search", "pg", "media", "live", "fundraisers", "offers", "jobs", "lite", "recover", "r.php", "reg",
]);

function segmentsOf(u: URL): string[] {
  return u.pathname
    .split("/")
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
}

/**
 * True when this path of a social host is a COMPANY page (decision 4): linkedin.com/company/<x> or /school/<x> (also its /about and /life tabs),
 * instagram.com/<handle>, x.com or twitter.com/<handle> (never /status/), facebook.com/<page> (or the old /pages/<name>/<id> form),
 * youtube.com/@handle or /channel/<id>. Everything else (profiles, posts, reels, stories, groups, videos, hashtags ...) is not a company page.
 */
export function isCompanyPage(platform: SocialPlatform, u: URL): boolean {
  const seg = segmentsOf(u);
  const first = (seg[0] ?? "").toLowerCase();
  switch (platform) {
    case "LINKEDIN":
      if (first !== "company" && first !== "school") return false;
      if (seg.length === 2) return seg[1].length > 0;
      return seg.length === 3 && ["about", "life"].includes(seg[2].toLowerCase());
    case "X":
      return seg.length === 1 && X_HANDLE.test(seg[0]) && !X_RESERVED.has(first);
    case "INSTAGRAM":
      return seg.length === 1 && IG_HANDLE.test(seg[0]) && !IG_RESERVED.has(first);
    case "FACEBOOK":
      if (first === "pages") return seg.length >= 3;
      return seg.length === 1 && FB_PAGE.test(seg[0]) && !FB_ALL_DIGITS.test(seg[0]) && !FB_RESERVED.has(first);
    case "YOUTUBE":
      if (seg.length === 1) return YT_HANDLE.test(seg[0]);
      return seg.length === 2 && first === "channel" && seg[1].length > 0;
  }
}

/** The platform and whether the URL is a company page, or null when the URL is not on one of the five platform hosts. */
export function socialPageKind(rawUrl: string): { platform: SocialPlatform; company: boolean } | null {
  const u = parseHttpUrl(rawUrl);
  if (!u) return null;
  const platform = platformOfUrl(rawUrl);
  return platform ? { platform, company: isCompanyPage(platform, u) } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// URL tidy-up and duplicates
// ---------------------------------------------------------------------------------------------------------------------

const TRACKING = /^(?:utm_.*|fbclid|gclid|igshid|mc_cid|mc_eid|ref|ref_src|ref_url|source|trk|trkinfo|originalsubdomain|lipi|lici)$/i;

/** The URL we store: no fragment, no tracking parameters, no query at all on a social page, no trailing slash. */
export function canonicalUrl(rawUrl: string, social: boolean): string | null {
  const u = parseHttpUrl(rawUrl);
  if (!u) return null;
  u.hash = "";
  if (social) u.search = "";
  else for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  let out = u.href;
  if (u.pathname.length > 1 && u.pathname.endsWith("/") && !u.search) out = out.replace(/\/$/, "");
  return out.slice(0, 2000);
}

/** Key for "the same page": host without www (twitter.com is x.com), path without a trailing slash, no query or fragment, social paths case-insensitive. */
export function urlKey(rawUrl: string): string | null {
  const u = parseHttpUrl(rawUrl);
  if (!u) return null;
  const platform = platformOfUrl(rawUrl);
  // a social page is the same page on www., uk., m. and on twitter.com / x.com: key it by the platform's registrable domain
  const host = platform ? (icannDomainOf(hostOfUrl(u))?.domain ?? hostOfUrl(u)).replace(/^twitter\.com$/, "x.com") : hostOfUrl(u).replace(/^www\./, "");
  const path = u.pathname.replace(/\/+$/, "");
  return platform ? `${host}${path.toLowerCase()}` : `${host}${path}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Does the text name the company?
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Words that may follow the company name without turning it into a different, longer name. "Acme Hotels" is another company than "Acme": a
 * capitalised word right after the name that is not in this set marks a longer name, and that occurrence does not count (unless the text also carries the
 * company's own domain). Legal suffixes, announcement words and page words are in the set, so "Acme Raises Funding" and "Acme Overview | LinkedIn" count.
 */
const NAME_FOLLOWERS = new Set(
  (
    "inc incorporated ltd limited llc llp lp plc gmbh ag sa sas srl bv nv pty pvt co corp corporation company group holdings " +
    "and or the a an in at on of for to with by is are was were has have had from as says said say will " +
    "raises raised launches launched announces announced opens opened wins won hires hired appoints appointed acquires acquired expands expanded named " +
    "unveils unveiled partners partnered reports reported secures secured introduces introduced joins joined completes completed closes closed signs signed " +
    "selected receives received celebrates welcomes adds added brings offers takes gets becomes new news " +
    "overview about home official website profile page reviews review contact blog press careers jobs linkedin facebook instagram twitter youtube"
  ).split(" "),
);

type Tok = { raw: string; norm: string; word: boolean };
const TOKEN = /[\p{L}\p{N}]+|[^\p{L}\p{N}\s]/gu;

function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const raw = m[0];
    const norm = normalizeText(raw);
    const word = /[\p{L}\p{N}]/u.test(raw);
    if (word && !norm) continue;
    out.push({ raw, norm, word });
  }
  return out;
}

function isCapitalised(raw: string): boolean {
  const c = raw.charAt(0);
  return c !== c.toLowerCase() && c === c.toUpperCase();
}

const JOINERS = new Set(["&", "-", "(", ")"]);

/** True when the name occurs as whole words and is not just the start of a longer name. All-capitals text cannot show capitalisation, so it is accepted. */
function nameOccurs(text: string, name: string): boolean {
  const needle = normalizeText(name).split(" ").filter(Boolean);
  if (needle.join("").length < 3) return false;
  const toks = tokenize(text);
  const hasLower = /\p{Ll}/u.test(text);
  for (let i = 0; i < toks.length; i++) {
    let n = 0;
    let j = i;
    let lastWord = -1;
    while (n < needle.length && j < toks.length) {
      const t = toks[j];
      if (t.word) {
        if (t.norm !== needle[n]) break;
        n++;
        lastWord = j;
      } else if (!JOINERS.has(t.raw) || n === 0) {
        break;
      }
      j++;
    }
    if (n < needle.length) continue;
    const next = toks[lastWord + 1];
    if (!next || !next.word) return true;
    if (!hasLower || !isCapitalised(next.raw) || NAME_FOLLOWERS.has(next.norm)) return true;
  }
  return false;
}

const DOMAIN_CHAR = /[a-z0-9-]/;

/** True when the registrable domain appears in the text as a domain (not inside notacme.com, not as acme.com.au when the domain is acme.com). */
function domainOccurs(text: string, domain: string): boolean {
  const hay = text.toLowerCase();
  const needle = domain.toLowerCase();
  if (!needle) return false;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    const before = at === 0 ? "" : hay.charAt(at - 1);
    const after = hay.charAt(at + needle.length);
    if (before && DOMAIN_CHAR.test(before)) continue;
    if (after && DOMAIN_CHAR.test(after)) continue;
    if (after === "." && /[a-z]/.test(hay.charAt(at + needle.length + 1))) continue;
    return true;
  }
  return false;
}

/** The keep rule of decision 4: the text names the company (whole word, name of at least 3 characters) or carries its registrable domain. */
export function namesCompany(text: string, company: { name: string; domain: string }): boolean {
  const domain = companyDomainOf(company.domain) ?? "";
  if (domain && domainOccurs(text, domain)) return true;
  return nameOccurs(text, company.name);
}

// ---------------------------------------------------------------------------------------------------------------------
// Snippet and title text
// ---------------------------------------------------------------------------------------------------------------------

/** At most `max` characters, cut at a word boundary, with an ellipsis when cut. Control characters removed. Plain text only. */
export function trimSnippet(text: string, max: number = MENTION_SNIPPET_MAX): string {
  const clean = cleanText(text);
  if (clean.length <= max) return clean;
  const room = max - 1;
  const cut = clean.slice(0, room);
  const space = cut.lastIndexOf(" ");
  const base = space >= Math.floor(room / 2) ? cut.slice(0, space) : cut;
  return `${base.replace(/[\s.,;:!?-]+$/, "")}…`;
}

// ---------------------------------------------------------------------------------------------------------------------
// One result
// ---------------------------------------------------------------------------------------------------------------------

/** Cues of an article or a list that are directories and job pages (not every article: a news story about the company stays). */
const DIRECTORY_CUES = new Set(["directory", "list-of", "jobs-in", "careers-at", "we-are-hiring-page", "top-n", "best-n", "n-best", "snippet-top-n", "snippet-find-best", "snippet-search-jobs", "snippet-list-of"]);

function isDirectoryLike(u: URL, title: string, snippet: string): boolean {
  const host = hostOfUrl(u);
  const d = icannDomainOf(host);
  if (!d) return true;
  if (MENTION_DIRECTORY_DOMAINS.has(d.domain) || MENTION_DIRECTORY_BRANDS.has(d.label)) return true;
  if (hostIsBlocked(host) || isPublicBodyHost(host) || pathIsJobsPage(u.pathname)) return true;
  if (labelLooksLikeNonCompany(d.label) && !labelIsNews(d.label)) return true;
  const cue = articleOrListCue(title, snippet);
  return cue !== null && DIRECTORY_CUES.has(cue);
}

export interface ClassifyContext {
  company: { name: string; domain: string };
  /** URL keys (see urlKey) of the social links the company lists on its own website: those pages are the company's own, so the name check is waived. */
  trustedKeys?: ReadonlySet<string>;
}

/** Decide one raw search result: keep it (with its platform, tidy URL, title and snippet of at most 300 characters) or drop it with a reason. */
export function classifyResult(result: RawSearchResult, ctx: ClassifyContext): Classified {
  const u = parseHttpUrl(result.url);
  if (!u) return { kind: "drop", reason: "invalid_url" };
  const host = hostOfUrl(u);
  const own = companyDomainOf(ctx.company.domain);
  if (own && companyDomainOf(host) === own) return { kind: "drop", reason: "own_domain" };

  const icann = icannDomainOf(host);
  if (!icann) return { kind: "drop", reason: "invalid_url" };
  const social = PLATFORM_BY_DOMAIN.get(icann.domain) ?? null;
  const title = trimSnippet(result.title ?? "", 300);
  const snippet = trimSnippet(result.snippet ?? "");

  let platform: MentionPlatform;
  if (social) {
    if (!isCompanyPage(social, u)) return { kind: "drop", reason: "personal" };
    platform = social;
  } else {
    if (SOCIAL_SET.has(icann.domain)) return { kind: "drop", reason: "personal" };
    if (isDirectoryLike(u, title, snippet)) return { kind: "drop", reason: "directory" };
    platform = NEWS_SET.has(icann.domain) || labelIsNews(icann.label) ? "NEWS" : "WEB";
  }
  if (!snippet) return { kind: "drop", reason: "empty_snippet" };

  const url = canonicalUrl(result.url, social !== null);
  if (!url) return { kind: "drop", reason: "invalid_url" };
  const key = urlKey(result.url);
  const trusted = key !== null && ctx.trustedKeys?.has(key) === true;
  if (!trusted && !namesCompany(cleanText(result.title ?? ""), ctx.company) && !namesCompany(cleanText(result.snippet ?? ""), ctx.company)) return { kind: "drop", reason: "not_about_company" };
  return { kind: "keep", platform, url, title, snippet };
}
