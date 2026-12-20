/**
 * The LinkedIn host and the profile-link rule. With selectors.mjs and test/mock-linkedin/, this is the only place in the companion that names the LinkedIn host.
 *
 * While working a task, the program opens exactly two kinds of address: the profile link the server hands out for a task (it must match the contract's own pattern, LINKEDIN_PROFILE_URL_RE in
 * lib/contracts/linkedin.ts; the copy below is compared with it by companion/test/protocol.test.ts), and, for a FIND_CONTACTS task (CR-018), the one people-search address that
 * `buildPeopleSearchUrl` builds from the company name and the job-title phrases of the task. Anything else is refused and nothing is opened. A profile link read from a search result card is
 * checked by `normalizeProfileLink` (the same rule as the contract's normalizer) before it may leave the program. The separate manual account command only opens the LinkedIn home page.
 *
 * A TEST may point the program at a local stand-in page instead, and only when it is started with an explicit `--allow-origin http://127.0.0.1:<port>` argument. Without that argument
 * the one allowed origin is LinkedIn's own and there is no way to widen it (no setting, no environment variable).
 */

import { FIND_COMPANY_MAX_CHARS, FIND_MAX_TITLES, FIND_TITLE_MAX_CHARS, FIND_TITLE_MIN_CHARS } from "./protocol.mjs";

export const LINKEDIN_ORIGIN = "https://www.linkedin.com";

/** The stored form of a profile link: https, the exact host, /in/<slug>, lower case, no query, no trailing slash. A copy of the contract's pattern. */
export const PROFILE_URL_RE = /^https:\/\/www\.linkedin\.com\/in\/[a-z0-9_%-]{3,100}$/;

/**
 * A slug that holds an encoded dot, slash or backslash (%2e, %2f, %5c) is refused: a browser reads %2e%2e as "go up one folder", so such a link would not open the profile it names.
 * A copy of the contract's LINKEDIN_PROFILE_SLUG_FORBIDDEN_RE (compared with it by companion/test/protocol.test.ts).
 */
export const PROFILE_SLUG_FORBIDDEN_RE = /%(?:2e|2f|5c)/i;

const PROFILE_PREFIX = `${LINKEDIN_ORIGIN}/in/`;

/** The profile link of a slug (used by the tests and by the mock page; the server hands out the same form). */
export const profileUrlFor = (slug) => `${PROFILE_PREFIX}${slug}`;

/**
 * True when this is a personal profile link in the stored form: it matches the contract's pattern, its slug holds no encoded dot, slash or backslash, and the browser reads its path as exactly
 * /in/<slug> (so no part of it is rewritten or dropped when it is opened).
 */
export function isProfileUrl(url) {
  if (typeof url !== "string" || !PROFILE_URL_RE.test(url)) return false;
  const slug = url.slice(PROFILE_PREFIX.length);
  if (PROFILE_SLUG_FORBIDDEN_RE.test(slug)) return false;
  try {
    return new URL(url).pathname === `/in/${slug}`;
  } catch {
    return false;
  }
}

/** The path the browser must be on while the task's profile is worked: /in/<slug>, with or without one trailing slash. Null when the link is not a profile link. */
export function profilePathOf(url) {
  return isProfileUrl(url) ? `/in/${url.slice(PROFILE_PREFIX.length)}` : null;
}

/** True when the browser's page is the task's profile: the exact origin that was opened (LinkedIn's, or the test's stand-in) and the exact path, with or without one trailing slash. */
export function isProfilePage(where, profileUrl, allowOrigin) {
  const path = profilePathOf(profileUrl);
  if (path === null || typeof where?.origin !== "string" || typeof where?.path !== "string") return false;
  if (where.origin !== (allowOrigin ?? LINKEDIN_ORIGIN)) return false;
  return where.path === path || where.path === `${path}/`;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * The origin that `--allow-origin` names, or null when it is not acceptable. Only plain http on this computer (127.0.0.1, localhost or [::1]) with an explicit port is accepted: it can
 * only ever be the local stand-in page of the tests, never another host.
 */
export function parseAllowOrigin(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 60) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname) || url.port === "") return null;
  if (url.username !== "" || url.password !== "" || url.pathname !== "/" || url.search !== "" || url.hash !== "") return null;
  return url.origin;
}

/** The origins the browser may be on: LinkedIn's, plus the local stand-in page when a test named it. */
export function allowedOrigins(allowOrigin) {
  return allowOrigin ? [LINKEDIN_ORIGIN, allowOrigin] : [LINKEDIN_ORIGIN];
}

/** True when a page's origin is one the program may be on. */
export function isAllowedOrigin(origin, allowOrigin) {
  return allowedOrigins(allowOrigin).includes(origin);
}

/**
 * The address to open for a task's profile link, or null when the link is refused (it does not match the contract's pattern). With a local stand-in origin the path is kept and only the
 * origin changes.
 */
export function resolveTarget(profileUrl, allowOrigin) {
  if (!isProfileUrl(profileUrl)) return null;
  if (!allowOrigin) return profileUrl;
  return `${allowOrigin}${new URL(profileUrl).pathname}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// CR-018 phase F2: the people-search address and the check of a profile link read from a result card
// ---------------------------------------------------------------------------------------------------------------------

/** The path of the people-search results page. The program opens exactly one address of this kind per FIND_CONTACTS task. */
export const PEOPLE_SEARCH_PATH = "/search/results/people/";
/** The longest search text and the longest finished address (characters). The claim's own limits (company name 200, six phrases of 60) fit inside them. */
export const PEOPLE_QUERY_MAX_CHARS = 800;
export const PEOPLE_URL_MAX_CHARS = 4000;

/**
 * One piece of the search text: control, zero-width and direction characters, double quotes (straight and curly) and backslashes become spaces (a quote would end the phrase early, and the text
 * is put between quotes), white space is collapsed. Empty when nothing is left.
 */
const searchPiece = (value) =>
  typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff"\u201c\u201d\u201e\u201f\u00ab\u00bb\\]/g, " ").replace(/\s+/g, " ").trim() : "";

/**
 * The search text for one company and its job-title phrases: the company name in quotes, then the phrases in quotes joined with OR in brackets (one phrase needs no bracket):
 *     "Acme Clinics" ("head of people" OR "hr director")
 * Null (nothing is built) when the company name or a phrase is empty, when the company name is longer than 200 characters, when there are no phrases, more than six, a phrase shorter than 2 or longer than
 * 60 characters, or when the text would be longer than PEOPLE_QUERY_MAX_CHARS. A phrase that appears twice (in any case) is used once. Pure.
 * @param {unknown} companyName @param {unknown} titleKeywords
 * @returns {string | null}
 */
export function buildPeopleSearchQuery(companyName, titleKeywords) {
  if (typeof companyName !== "string" || companyName.trim().length > FIND_COMPANY_MAX_CHARS) return null;
  const company = searchPiece(companyName);
  if (company === "" || !Array.isArray(titleKeywords) || titleKeywords.length < 1 || titleKeywords.length > FIND_MAX_TITLES) return null;
  const titles = [];
  for (const raw of titleKeywords) {
    if (typeof raw !== "string" || raw.trim().length > FIND_TITLE_MAX_CHARS) return null;
    const title = searchPiece(raw);
    if (title.length < FIND_TITLE_MIN_CHARS) return null;
    if (!titles.some((t) => t.toLowerCase() === title.toLowerCase())) titles.push(title);
  }
  const quoted = titles.map((t) => `"${t}"`);
  const query = `"${company}" ${quoted.length === 1 ? quoted[0] : `(${quoted.join(" OR ")})`}`;
  return query.length <= PEOPLE_QUERY_MAX_CHARS ? query : null;
}

/**
 * The address of the people-search results page for a company and its job-title phrases, or null when the input is refused (see `buildPeopleSearchQuery`). The search text is percent-encoded as one
 * query value, so nothing in a name or a phrase can add a parameter or change the path. With a local stand-in origin only the origin changes.
 * @param {unknown} companyName @param {unknown} titleKeywords @param {string | null} [allowOrigin]
 * @returns {string | null}
 */
export function buildPeopleSearchUrl(companyName, titleKeywords, allowOrigin = null) {
  const query = buildPeopleSearchQuery(companyName, titleKeywords);
  if (query === null) return null;
  const url = `${allowOrigin ?? LINKEDIN_ORIGIN}${PEOPLE_SEARCH_PATH}?keywords=${encodeURIComponent(query)}`;
  return url.length <= PEOPLE_URL_MAX_CHARS ? url : null;
}

/**
 * True when the browser's page is the people-search results page of the origin that was opened (LinkedIn's, or the test's stand-in): exactly that path, with or without the trailing slash.
 * @param {{ origin?: unknown, path?: unknown } | undefined} where @param {string | null} [allowOrigin]
 */
export function isPeopleSearchPage(where, allowOrigin = null) {
  if (typeof where?.origin !== "string" || typeof where?.path !== "string") return false;
  if (where.origin !== (allowOrigin ?? LINKEDIN_ORIGIN)) return false;
  return where.path === PEOPLE_SEARCH_PATH || where.path === PEOPLE_SEARCH_PATH.slice(0, -1);
}

const PROFILE_PATH_RE = /^\/in\/([A-Za-z0-9_%-]{3,100})\/?$/;

/**
 * Turns the link of a result card (as the page holds it: absolute, or a path of the same site, with or without a query or a trailing slash) into the stored form of a profile link, or null when it is not
 * a personal profile link (a company page, a post, a search, a link to another host, a link with a user name or a port). The same rule as the contract's `normalizeLinkedInProfileUrl`
 * (protocol.test.ts compares the two); a path is read against LinkedIn's origin, or against the stand-in origin of a test. Pure.
 * @param {unknown} href @param {string | null} [allowOrigin]
 * @returns {string | null}
 */
export function normalizeProfileLink(href, allowOrigin = null) {
  if (typeof href !== "string") return null;
  const raw = href.trim();
  if (raw.length === 0 || raw.length > 300) return null;
  let url;
  try {
    url = new URL(raw, allowOrigin ?? LINKEDIN_ORIGIN);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username !== "" || url.password !== "") return null;
  // LinkedIn's own host (no port), or, in a test, exactly the stand-in page's origin
  const onStandIn = typeof allowOrigin === "string" && url.origin === allowOrigin;
  const host = url.hostname.toLowerCase();
  if (!onStandIn && (url.port !== "" || (host !== "linkedin.com" && host !== "www.linkedin.com"))) return null;
  const m = PROFILE_PATH_RE.exec(url.pathname);
  if (!m || PROFILE_SLUG_FORBIDDEN_RE.test(m[1])) return null;
  const stored = profileUrlFor(m[1].toLowerCase());
  return isProfileUrl(stored) ? stored : null;
}
