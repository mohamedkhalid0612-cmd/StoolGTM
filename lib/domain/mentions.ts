/**
 * Pure helpers for public mentions (CR-008 Phase 1): the shape of what the collection step returns, the last-line defences before anything
 * is stored, and the mapping of the stored rows to the `MentionList` of the API. No database, no network, no model.
 * Snippets and titles are untrusted text: they are only cut to length here, never interpreted, and never put into logs or audit.
 */
import { MAX_MENTIONS_PER_COMPANY, MENTION_SEARCHES_PER_COMPANY, MENTION_SNIPPET_MAX, MentionCounts, MentionPlatform, SocialLink, type Mention, type MentionList } from "@/lib/contracts";
import { z } from "zod";

export const NOT_SET_UP_MESSAGE = "Public search is not set up yet";
export const SEARCH_FAILED_MESSAGE = "Public search did not finish";
export const SEARCH_CANCELLED_MESSAGE = "Public search was skipped because the run was cancelled";

/** What `collectMentions` returns (WS-AI). Lenient on extra fields (an id from the library is ignored), strict on what is stored. */
const CollectedMention = z.object({
  platform: MentionPlatform,
  source_url: z.string().min(1).max(2000),
  title: z.string().max(2000).default(""),
  snippet: z.string().transform((s) => s.slice(0, MENTION_SNIPPET_MAX)), // cut, never stored longer
  retrieved_at: z.string().optional(),
});
export const CollectedMentions = z.object({
  social_links: z.array(SocialLink).max(200),
  mentions: z.array(CollectedMention).max(500),
  /** Only the library's drop counts are read; `searches`, `kept` and `social_links` are recomputed here from what is really stored. */
  counts: z.object({ raw: z.number(), personal_removed: z.number(), not_about_company: z.number(), duplicates: z.number() }).partial().optional(),
});
export type CollectedMentions = z.infer<typeof CollectedMentions>;

/** What is saved with a run: only what the contract allows, after the last-line defences. */
export interface MentionsToSave {
  social_links: SocialLink[];
  mentions: { platform: MentionPlatform; source_url: string; title: string; snippet: string; retrieved_at: string }[];
  counts: MentionCounts;
}

const isHttp = (u: string): boolean => /^https?:\/\//i.test(u);

/**
 * Personal profiles and posts by people (kickoff decision 4). WS-AI drops these in the library; this is the second, independent check so
 * that a library bug can never store one (WS-SEC adds the same patterns as a database guard).
 */
const PERSONAL_PATH = [
  /^\/(in|pub|posts|feed|pulse|groups)(\/|$)/i, // linkedin
  /^\/[^/]+\/status(es)?\//i, // x / twitter
  /^\/(p|reel|reels|stories|tv)(\/|$)/i, // instagram
  /^\/(people|groups)(\/|$)/i, // facebook
  /^\/profile\.php/i,
  /^\/(watch|shorts|user)(\/|$)/i, // youtube
];
export function isPersonalProfileUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return true; // not a URL: never stored
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|[a-z]{2})\./, "");
  const social = ["linkedin.com", "instagram.com", "x.com", "twitter.com", "facebook.com", "youtube.com"];
  if (!social.includes(host)) return false;
  return PERSONAL_PATH.some((re) => re.test(u.pathname));
}

const cut = (s: string, n: number): string => (s.length <= n ? s : s.slice(0, n));

/** Applies the caps and the last-line defences. Counts come from the library; the extra drops here are added to `personal_removed`. */
export function prepareMentions(input: CollectedMentions, searches: number, nowIso: string): MentionsToSave {
  const seen = new Set<string>();
  const kept: MentionsToSave["mentions"] = [];
  let extraRemoved = 0;
  for (const m of input.mentions) {
    if (!isHttp(m.source_url) || m.snippet.trim() === "" || seen.has(m.source_url)) continue;
    if (isPersonalProfileUrl(m.source_url)) {
      extraRemoved += 1;
      continue;
    }
    seen.add(m.source_url);
    kept.push({ platform: m.platform, source_url: m.source_url, title: cut(m.title, 300), snippet: cut(m.snippet, MENTION_SNIPPET_MAX), retrieved_at: m.retrieved_at ?? nowIso });
    if (kept.length >= MAX_MENTIONS_PER_COMPANY) break;
  }
  const linkSeen = new Set<string>();
  const links: SocialLink[] = [];
  for (const l of input.social_links) {
    if (!isHttp(l.url) || linkSeen.has(l.url) || isPersonalProfileUrl(l.url)) continue;
    linkSeen.add(l.url);
    links.push(l);
    if (links.length >= 20) break;
  }
  const c = input.counts ?? {};
  const n = (v: number | undefined): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const counts: MentionCounts = {
    searches: Math.min(searches, MENTION_SEARCHES_PER_COMPANY),
    raw: Math.max(n(c.raw), input.mentions.length),
    personal_removed: n(c.personal_removed) + extraRemoved,
    not_about_company: n(c.not_about_company),
    duplicates: n(c.duplicates),
    kept: kept.length,
    social_links: links.length,
  };
  return { social_links: links, mentions: kept, counts };
}

/** Counts only, for the audit event and the run log: no text from any result. */
export const countsOnly = (c: MentionCounts): Record<string, number> => ({ ...c });

/** Run-log codes of the `mentions` step and the fixed sentence each one stands for. The sentence is NEVER read from the database. */
export const MENTION_STEP_MESSAGES: Record<string, string | null> = {
  SEARCHED: null,
  NOT_SET_UP: NOT_SET_UP_MESSAGE,
  SEARCH_FAILED: SEARCH_FAILED_MESSAGE,
  CANCELLED: SEARCH_CANCELLED_MESSAGE,
};

const PLATFORM_ORDER: MentionPlatform[] = ["LINKEDIN", "INSTAGRAM", "X", "FACEBOOK", "YOUTUBE", "NEWS", "WEB"];

export interface StoredMention {
  id: string;
  company_id: string;
  run_id: string;
  platform: MentionPlatform;
  source_url: string;
  title: string;
  snippet: string;
  retrieved_at: string;
  rank: number;
}

export interface MentionsSnapshot {
  /** The latest finished run, or null when the company has none. */
  runId: string | null;
  links: SocialLink[];
  mentions: StoredMention[];
  /** The `code` of that run's `mentions` log line, or null (an older run, or the step did not run). */
  stepCode: string | null;
}

/** Rows to the API shape. Social links in platform order, mentions by the saved rank, the stored `rank` is not returned. */
export function toMentionList(s: MentionsSnapshot): MentionList {
  if (!s.runId) return { run_id: null, searched: false, social_links: [], mentions: [], message: null };
  const links = [...s.links].sort((a, b) => PLATFORM_ORDER.indexOf(a.platform) - PLATFORM_ORDER.indexOf(b.platform)).slice(0, 20);
  const mentions: Mention[] = [...s.mentions]
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_MENTIONS_PER_COMPANY)
    .map(({ rank: _rank, ...m }) => (void _rank, m));
  const searched = s.stepCode === "SEARCHED";
  const message = s.stepCode ? (MENTION_STEP_MESSAGES[s.stepCode] ?? null) : null;
  return { run_id: s.runId, searched, social_links: links, mentions, message };
}
