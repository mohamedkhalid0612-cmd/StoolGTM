/**
 * Helpers for the CR-008 Phase 1 (public mentions) acceptance suites AC61 to AC66 (WS-QA). Written against lib/contracts/mentions.ts and
 * project-docs/cr008-kickoff.md ONLY: the route and the executor step (WS-BE) and the mock search fixtures (WS-AI, lib/research/mentions/mock.ts)
 * are built in parallel. The app MUST run as a production build with STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock DISCOVERY_PROVIDER=mock
 * RUN_DISPATCHER=inprocess. No test ever calls a real search provider.
 *
 * The checks are an INDEPENDENT ORACLE: the personal-profile patterns, the company-page patterns, the directory list, the name rule and the
 * counts arithmetic are written here from the kickoff (decisions 4 and 5), not imported from lib/research/mentions, so a gap in the product shows.
 * The oracle is proved by tests/support/cr008-selftest.test.ts, which always runs offline.
 *
 * ASSUMPTIONS (from the kickoff, to confirm once the real code lands) are listed in tests/acceptance/README.md, section "CR-008 assumptions".
 */
import { expect } from "vitest";
import { MAX_MENTIONS_PER_COMPANY, MENTION_SEARCHES_PER_COMPANY, MENTION_SNIPPET_MAX, MentionCounts, MentionList, PLATFORM_HOSTS, SOCIAL_PLATFORMS, type Mention } from "../../lib/contracts/mentions";
import type { RunDetail, RunLogEntryView } from "../../lib/contracts/run";
import { expectOk } from "./assertions";
import { skipReason } from "./env";
import { hostOf, registrableDomain } from "./m4b";
import { makeWorkspace, type Workspace } from "./m2";
import { addCompanyWithDomain, pollUntilEnded, saveIcp, startAndGetRunId } from "./m3";
import type { Harness, HttpResult, TestClient } from "./supabase";

// ---------------------------------------------------------------------------------------------------------------------
// Switches and fixture knowledge (one place to change)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The live CR-008 suites need the route and the executor step (WS-BE) and the mock fixtures (WS-AI), which arrive on separate branches. Until the
 * coordinator has joined them and sets CR008_READY=1 the suites are SKIPPED with this reason (never reported as passed).
 */
export function cr008SkipReason(env: Record<string, string | undefined> = process.env): string | null {
  const base = skipReason(true, env);
  if (base) return base;
  if (env.CR008_READY?.trim() !== "1") return "PENDING: the mentions route, the executor step and the mentions mock are built in parallel; the coordinator sets CR008_READY=1 after joining the branches and starting the app with DISCOVERY_PROVIDER=mock";
  return null;
}

const env = (name: string, fallback: string) => process.env[name]?.trim() || fallback;

/**
 * ASSUMPTIONS about the mock fixtures (WS-AI decides; override with the variables, no code change):
 *  - `domain`/`name`: the company whose own site lists social links (the readable fixture site, whose pages say "Northwind Logistics") and for
 *    which the mock search returns company pages, news, and every kind of result that must be dropped;
 *  - `failName`: a company name the mock search turns into a provider failure (the same fixture site, so the website research still works);
 *  - `emptyName`: a company name the mock search answers with nothing at all (all three searches run, none finds anything);
 *  - `plainDomain`: a fixture site that lists no social link at all (optional: its case is skipped when unset);
 *  - `similarNameDomain`/`similarName`: not used by id, only listed in the README (the mock holds news about another company with a similar name).
 */
export const FIXTURE = {
  domain: env("CR008_DOMAIN", "northwind.example"),
  name: env("CR008_NAME", "Northwind Logistics"),
  failName: env("CR008_FAIL_NAME", "Northwind Logistics [[MENTIONS-FAIL]]"),
  emptyName: env("CR008_EMPTY_NAME", "Northwind Logistics [[MENTIONS-EMPTY]]"),
  plainDomain: process.env.CR008_PLAIN_DOMAIN?.trim() || null,
  /** Base URL of a SECOND app instance started WITHOUT a discovery provider (DISCOVERY_PROVIDER unset). The no-provider case is skipped without it. */
  noProviderBase: process.env.CR008_NOPROVIDER_BASE?.trim().replace(/\/$/, "") || null,
} as const;

/** Optional hints read from the WS-AI mock module when it exists (a dynamic import, so this file compiles and runs without it). */
export async function fixtureHints(): Promise<{ found: boolean }> {
  try {
    const path = "../../lib/research/mentions/mock";
    await import(/* @vite-ignore */ path);
    return { found: true };
  } catch {
    return { found: false };
  }
}

/** The text the plain-English message must carry when no provider is set up (kickoff decision 2). */
export const NO_PROVIDER_MESSAGE = "Public search is not set up yet";
/** The warning a failed search leaves on the run (kickoff decision 6). */
export const SEARCH_FAILED_WARNING = "Public search did not finish";

// ---------------------------------------------------------------------------------------------------------------------
// Routes and setup
// ---------------------------------------------------------------------------------------------------------------------

export const getMentionsRaw = (c: TestClient, companyId: string): Promise<HttpResult> => c.app("GET", `/api/companies/${companyId}/mentions`);

export async function getMentions(c: TestClient, companyId: string): Promise<MentionList> {
  const res = await getMentionsRaw(c, companyId);
  expectOk(res);
  const parsed = MentionList.safeParse(res.json);
  expect(parsed.success, `body must match MentionList, got: ${res.text.slice(0, 300)}`).toBe(true);
  return MentionList.parse(res.json);
}

/** A test organization with an admin and a saved ICP (research needs one). */
export async function researchWorkspace(h: Harness, prefix: string): Promise<Workspace> {
  const ws = await makeWorkspace(h, prefix);
  await saveIcp(ws.admin);
  return ws;
}

export interface Researched {
  companyId: string;
  run: RunDetail;
  list: MentionList;
}

/** Add a company, research it to the end through the usual route and read its mentions. */
export async function researchWithMentions(c: TestClient, opts: { domain?: string; name?: string } = {}): Promise<Researched> {
  const companyId = await addCompanyWithDomain(c, opts.domain ?? FIXTURE.domain, opts.name ?? FIXTURE.name);
  const run = await pollUntilEnded(c, await startAndGetRunId(c, companyId));
  return { companyId, run, list: await getMentions(c, companyId) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Database reads (secret key, verification only). Table names are from the kickoff (decision 7).
// ---------------------------------------------------------------------------------------------------------------------

export const dbMentions = (h: Harness, orgId: string, companyId: string) =>
  h.readAdmin<{ id: string; run_id: string; platform: string; source_url: string; title: string; snippet: string }>(
    "company_mentions", `select=id,run_id,platform,source_url,title,snippet&org_id=eq.${orgId}&company_id=eq.${companyId}`);
export const dbSocialLinks = (h: Harness, orgId: string, companyId: string) =>
  h.readAdmin<{ id: string; run_id: string; platform: string; url: string; found_on: string }>(
    "company_social_links", `select=id,run_id,platform,url,found_on&org_id=eq.${orgId}&company_id=eq.${companyId}`);
/** Row counts of both tables for a company: the "nothing changed" snapshot. */
export async function mentionRowCounts(h: Harness, orgId: string, companyId: string): Promise<{ mentions: number; links: number }> {
  return { mentions: (await dbMentions(h, orgId, companyId)).length, links: (await dbSocialLinks(h, orgId, companyId)).length };
}

/** MENTIONS_SAVED audit events of the organization (kickoff decision 7: counts only). */
export const mentionAudit = (h: Harness, orgId: string) => h.auditEvents(orgId, "MENTIONS_SAVED");

/** The run-log entries of the `mentions` step (kickoff decision 6: a step `mentions` with counts only). */
export const mentionLogEntries = (log: RunLogEntryView[]): RunLogEntryView[] => log.filter((e) => /mention/i.test(e.event));

/** Counts out of the audit details or log details; null when the shape does not match MentionCounts (extra keys are fine). */
export function readCounts(details: unknown): MentionCounts | null {
  const d = (details ?? {}) as Record<string, unknown>;
  const nested = d.counts && typeof d.counts === "object" ? (d.counts as Record<string, unknown>) : d;
  const r = MentionCounts.safeParse(nested);
  return r.success ? r.data : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Oracle: URLs (kickoff decision 4)
// ---------------------------------------------------------------------------------------------------------------------

const SOCIAL_OF_HOST: Record<string, (typeof SOCIAL_PLATFORMS)[number]> = {};
for (const [platform, hosts] of Object.entries(PLATFORM_HOSTS)) for (const h of hosts) SOCIAL_OF_HOST[h] = platform as (typeof SOCIAL_PLATFORMS)[number];

/** The social platform of a URL by registrable domain (subdomains such as uk.linkedin.com count), or null. */
export function socialPlatformOf(url: string): (typeof SOCIAL_PLATFORMS)[number] | null {
  const host = hostOf(url);
  return host ? SOCIAL_OF_HOST[registrableDomain(host)] ?? null : null;
}

export const isSocialUrl = (url: string): boolean => socialPlatformOf(url) !== null;

const pathSegments = (url: string): string[] => {
  try {
    return new URL(url).pathname.split("/").filter(Boolean).map((s) => s.toLowerCase());
  } catch {
    return [];
  }
};

/** Personal profiles and posts by people (decision 4). Company pages are NOT personal. */
export function isPersonalProfileUrl(url: string): boolean {
  const platform = socialPlatformOf(url);
  if (!platform) return false;
  const seg = pathSegments(url);
  const first = seg[0] ?? "";
  switch (platform) {
    case "LINKEDIN":
      return ["in", "pub", "posts", "feed", "pulse", "groups"].includes(first);
    case "X":
      return seg[1] === "status" || first === "i" || first === "hashtag";
    case "INSTAGRAM":
      return ["p", "reel", "reels", "stories", "tv"].includes(first);
    case "FACEBOOK":
      return ["people", "profile.php", "groups"].includes(first);
    case "YOUTUBE":
      return ["watch", "shorts", "user"].includes(first);
    default:
      return false;
  }
}

const RESERVED_ONE_SEGMENT: Record<string, string[]> = {
  INSTAGRAM: ["p", "reel", "reels", "stories", "tv", "explore", "accounts"],
  X: ["i", "home", "search", "hashtag", "intent", "share", "explore", "settings"],
  FACEBOOK: ["people", "profile.php", "groups", "sharer", "sharer.php", "share.php", "watch", "events", "marketplace", "login", "dialog"],
};

/** A COMPANY page of a platform (decision 4): linkedin /company/ or /school/, instagram /<handle>/, x.com/<handle> (no status), facebook /<page>/, youtube /@handle or /channel/. */
export function isCompanyPageUrl(url: string): boolean {
  const platform = socialPlatformOf(url);
  if (!platform || isPersonalProfileUrl(url)) return false;
  const seg = pathSegments(url);
  switch (platform) {
    case "LINKEDIN":
      return seg.length >= 2 && (seg[0] === "company" || seg[0] === "school");
    case "YOUTUBE":
      return (seg.length >= 1 && seg[0].startsWith("@")) || (seg.length >= 2 && seg[0] === "channel");
    default:
      return seg.length === 1 && !RESERVED_ONE_SEGMENT[platform].includes(seg[0]);
  }
}

/** Directories, databases, review and job sites (the M4b company-only lists): never a mention. Social and news hosts are not in this list. */
export const DIRECTORY_HOSTS: readonly string[] = [
  "crunchbase.com", "glassdoor.com", "glassdoor.co.uk", "indeed.com", "indeed.co.uk", "yelp.com", "yelp.co.uk", "trustpilot.com", "clutch.co", "g2.com", "capterra.com",
  "yell.com", "yellowpages.com", "zoominfo.com", "dnb.com", "tripadvisor.com", "wikipedia.org", "checkatrade.com", "owler.com", "rocketreach.co", "apollo.io", "pitchbook.com",
];

export function isDirectoryUrl(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  const h = host.replace(/^www\./, "");
  return DIRECTORY_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}

/** Normalised URL used for the duplicate rule (decision 4: duplicates by URL): lower-case host, no www, no query or fragment, no trailing slash. */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return url.toLowerCase();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Oracle: the company name rule (decision 4)
// ---------------------------------------------------------------------------------------------------------------------

const normText = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** The name as it must be matched: at least 3 characters once normalised, else the name does not count (only the domain can match). */
export const nameCore = (name: string): string => normText(name);

/** True when the text carries the company name as whole words (name of at least 3 characters) or its registrable domain. */
export function namesCompany(text: string, name: string, domain: string): boolean {
  const t = ` ${normText(text)} `;
  const core = nameCore(name);
  if (core.length >= 3 && t.includes(` ${core} `)) return true;
  const reg = registrableDomain(domain).toLowerCase();
  return reg.length > 0 && text.toLowerCase().includes(reg);
}

// ---------------------------------------------------------------------------------------------------------------------
// Oracle: what a MentionList must look like
// ---------------------------------------------------------------------------------------------------------------------

export interface CompanyContext {
  name: string;
  domain: string;
}

/** Problems with one mention (kept results). */
export function mentionProblems(m: Mention, ctx: CompanyContext, runId: string | null): string[] {
  const out: string[] = [];
  const at = `${m.platform} ${m.source_url}`;
  const host = hostOf(m.source_url);
  if (!/^https?:\/\//i.test(m.source_url) || !host) {
    out.push(`${at}: source_url is not a web address`);
    return out;
  }
  const social = socialPlatformOf(m.source_url);
  if (social && m.platform !== social) out.push(`${at}: a ${social} address is labelled ${m.platform}`);
  if (!social && SOCIAL_PLATFORMS.includes(m.platform)) out.push(`${at}: labelled ${m.platform} but the host is not that platform`);
  if (!social && !["NEWS", "WEB"].includes(m.platform)) out.push(`${at}: platform ${m.platform} is not valid for a non-social host`);
  if (isPersonalProfileUrl(m.source_url)) out.push(`${at}: a personal profile or a post by a person was stored`);
  if (social && !isCompanyPageUrl(m.source_url)) out.push(`${at}: a social address that is not a company page was stored`);
  if (isDirectoryUrl(m.source_url)) out.push(`${at}: a directory, database, review or job site was stored`);
  if (registrableDomain(host) === registrableDomain(ctx.domain)) out.push(`${at}: the company's own domain was stored (it is already researched)`);
  if (m.snippet.trim().length === 0) out.push(`${at}: empty snippet (results without a snippet are dropped)`);
  if (m.snippet.length > MENTION_SNIPPET_MAX) out.push(`${at}: snippet is ${m.snippet.length} characters (maximum ${MENTION_SNIPPET_MAX})`);
  if (m.title.length > 300) out.push(`${at}: title is ${m.title.length} characters (maximum 300)`);
  if (!namesCompany(`${m.title} ${m.snippet}`, ctx.name, ctx.domain)) out.push(`${at}: neither the title nor the snippet names the company`);
  if (runId !== null && m.run_id !== runId) out.push(`${at}: belongs to run ${m.run_id}, not the listed run ${runId}`);
  if (Number.isNaN(Date.parse(m.retrieved_at))) out.push(`${at}: retrieved_at is not a date`);
  return out;
}

/** Problems with a whole MentionList: each mention, the cap, duplicates and the order (social pages first, then the rest). */
export function listProblems(list: MentionList, ctx: CompanyContext): string[] {
  const out = list.mentions.flatMap((m) => mentionProblems(m, ctx, list.run_id));
  if (list.mentions.length > MAX_MENTIONS_PER_COMPANY) out.push(`${list.mentions.length} mentions, the cap is ${MAX_MENTIONS_PER_COMPANY}`);
  const keys = list.mentions.map((m) => normalizeUrl(m.source_url));
  if (new Set(keys).size !== keys.length) out.push("the same URL is listed twice (duplicates must be dropped)");
  const lastSocial = list.mentions.map((m) => SOCIAL_PLATFORMS.includes(m.platform)).lastIndexOf(true);
  const firstOther = list.mentions.findIndex((m) => !SOCIAL_PLATFORMS.includes(m.platform));
  if (firstOther !== -1 && lastSocial > firstOther) out.push("a social page is listed after a news or web result (social pages come first)");
  return out;
}

/** Problems with the social links a company lists on its own website (decision 5): social hosts and company-page patterns only, found_on on the own site. */
export function socialLinkProblems(list: MentionList, ctx: CompanyContext): string[] {
  const out: string[] = [];
  if (list.social_links.length > 20) out.push(`${list.social_links.length} social links, the cap is 20`);
  const own = registrableDomain(ctx.domain);
  for (const l of list.social_links) {
    const at = `${l.platform} ${l.url}`;
    const platform = socialPlatformOf(l.url);
    if (!platform) out.push(`${at}: not a link on a social platform host (links on other hosts are ignored)`);
    else if (platform !== l.platform) out.push(`${at}: a ${platform} link is labelled ${l.platform}`);
    if (isPersonalProfileUrl(l.url)) out.push(`${at}: a personal profile or post is not a company link`);
    else if (platform && !isCompanyPageUrl(l.url)) out.push(`${at}: not a company page address`);
    const foundHost = hostOf(l.found_on);
    if (!foundHost || registrableDomain(foundHost) !== own) out.push(`${at}: found_on (${l.found_on}) is not a page of the company's own site (${own})`);
  }
  const keys = list.social_links.map((l) => normalizeUrl(l.url));
  if (new Set(keys).size !== keys.length) out.push("the same social link is listed twice");
  return out;
}

/** Problems with the counts of one run (MentionCounts) against what was stored. */
export function countsProblems(counts: MentionCounts, list: Pick<MentionList, "mentions" | "social_links">): string[] {
  const out: string[] = [];
  if (counts.searches < 1 || counts.searches > MENTION_SEARCHES_PER_COMPANY) out.push(`searches ${counts.searches} is outside 1..${MENTION_SEARCHES_PER_COMPANY}`);
  if (counts.kept !== list.mentions.length) out.push(`counts.kept ${counts.kept} but ${list.mentions.length} mentions stored`);
  if (counts.social_links !== list.social_links.length) out.push(`counts.social_links ${counts.social_links} but ${list.social_links.length} links stored`);
  const dropped = counts.personal_removed + counts.not_about_company + counts.duplicates;
  if (counts.raw < counts.kept + dropped) out.push(`counts.raw ${counts.raw} is smaller than kept (${counts.kept}) plus dropped (${dropped})`);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Oracle: untrusted text must not reach logs or the audit (decision 1)
// ---------------------------------------------------------------------------------------------------------------------

/** Pieces of a mention that must never appear in a log or audit text: title and snippet (a leading piece), and the full URL when it has a path. */
export function mentionLeaks(haystack: unknown, mentions: readonly Pick<Mention, "title" | "snippet" | "source_url">[]): string[] {
  const text = typeof haystack === "string" ? haystack : JSON.stringify(haystack ?? {});
  const out: string[] = [];
  for (const m of mentions) {
    for (const [label, value] of [["title", m.title], ["snippet", m.snippet]] as const) {
      const piece = value.slice(0, 40);
      if (piece.length >= 20 && text.includes(JSON.stringify(piece).slice(1, -1))) out.push(`a ${label} ("${piece}...")`);
    }
    const bare = m.source_url.replace(/^https?:\/\//, "");
    if (/\/[^/]/.test(bare) && text.includes(m.source_url)) out.push(`a full source URL (${m.source_url})`);
  }
  return out;
}

/** Social hosts named in a run log (the research must never fetch a platform: no log entry may carry a social or mention-result URL). */
export function socialHostsInLog(log: RunLogEntryView[]): string[] {
  return [...new Set(log.flatMap((e) => (e.url && isSocialUrl(e.url) ? [hostOf(e.url) ?? e.url] : [])))];
}

/** The run's plain message plus all log texts, for "the warning is there" checks. */
export const runWarningText = (r: RunDetail): string => `${r.message} ${JSON.stringify(r.log.map((e) => [e.event, e.details]))}`;
