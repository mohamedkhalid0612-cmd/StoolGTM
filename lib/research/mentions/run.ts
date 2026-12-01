/**
 * collectMentions (CR-008 Phase 1, decision 6): the pure, injectable mentions step the executor calls after the website pages are fetched.
 *
 *   collectMentions(company, pages, search, opts?) -> { social_links, mentions, counts }   or throws MentionsError
 *
 * What it does: (1) reads the social links the company lists on its own website from the pages it is given (no request); (2) runs at most
 * MENTION_SEARCHES_PER_COMPANY searches through the DiscoverySearch port, snippets only; (3) keeps only results that pass classify.ts; (4) orders social
 * pages first, then the rest in search order, and caps at MAX_MENTIONS_PER_COMPANY.
 *
 * It never fetches a page and never sends text to a model. Search results are untrusted text: it only compares and counts them. A failure of any
 * search throws a MentionsError with a plain message (the caller catches it, finishes the run with its website findings and a warning); the error carries
 * the social links already read, which need no search. No title, snippet or URL goes into an error, a count or anything the caller logs.
 */
import {
  MAX_MENTIONS_PER_COMPANY,
  MENTION_SEARCHES_PER_COMPANY,
  MENTION_RESULTS_PER_SEARCH,
  SOCIAL_PLATFORMS,
  type Mention,
  type MentionCounts,
  type SocialLink,
} from "../../contracts/mentions";
import type { RawSearchResult } from "../../contracts/discovery";
import type { DiscoverySearch } from "../discovery/provider";
import { classifyResult, urlKey } from "./classify";
import { MentionsError, toMentionsError } from "./errors";
import { countryQuery, newsQuery, socialQuery, type PlannedSearch } from "./queries";
import { extractSocialLinks, type FetchedPage } from "./social-links";

export interface MentionCompany {
  name: string;
  domain: string;
  /** ISO 3166 alpha-2 code of the company, when known. Used for the search country and the optional third search. */
  country?: string | null;
}

export interface CollectMentionsOptions {
  /** The clock for `retrieved_at`. Defaults to the real clock; tests pass a fixed one. */
  now?: () => Date;
}

export type CollectedMention = Omit<Mention, "id" | "company_id" | "run_id">;

export interface CollectedMentions {
  social_links: SocialLink[];
  mentions: CollectedMention[];
  counts: MentionCounts;
}

function validResults(list: unknown): RawSearchResult[] {
  if (!Array.isArray(list)) return [];
  const out: RawSearchResult[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = item as { url?: unknown; title?: unknown; snippet?: unknown };
    if (typeof r.url !== "string" || !r.url.trim()) continue;
    out.push({ url: r.url.trim().slice(0, 2000), title: typeof r.title === "string" ? r.title : "", snippet: typeof r.snippet === "string" ? r.snippet : "" });
  }
  return out;
}

export async function collectMentions(
  company: MentionCompany,
  pages: readonly FetchedPage[],
  search: DiscoverySearch,
  opts: CollectMentionsOptions = {},
): Promise<CollectedMentions> {
  const now = opts.now ?? (() => new Date());
  const social_links = extractSocialLinks(pages);
  const trustedKeys = new Set<string>();
  for (const l of social_links) {
    const k = urlKey(l.url);
    if (k) trustedKeys.add(k);
  }

  const counts: MentionCounts = { searches: 0, raw: 0, personal_removed: 0, not_about_company: 0, duplicates: 0, kept: 0, social_links: social_links.length };
  const kept: CollectedMention[] = [];
  const seen = new Set<string>();

  const runOne = async (planned: PlannedSearch): Promise<void> => {
    counts.searches += 1;
    let raw: unknown;
    try {
      raw = await search.search(planned.query, { ...(planned.includeDomains ? { includeDomains: planned.includeDomains } : {}), limit: planned.limit });
    } catch (e) {
      throw toMentionsError(e, { social_links, searches: counts.searches });
    }
    if (!Array.isArray(raw)) throw new MentionsError("BAD_RESPONSE", { social_links, searches: counts.searches });
    const retrievedAt = now().toISOString();
    for (const r of validResults(raw).slice(0, MENTION_RESULTS_PER_SEARCH)) {
      counts.raw += 1;
      const key = urlKey(r.url);
      if (key !== null && seen.has(key)) {
        counts.duplicates += 1;
        continue;
      }
      if (key !== null) seen.add(key);
      const c = classifyResult(r, { company, trustedKeys });
      if (c.kind === "drop") {
        if (c.reason === "personal") counts.personal_removed += 1;
        else counts.not_about_company += 1;
        continue;
      }
      kept.push({ platform: c.platform, source_url: c.url, title: c.title, snippet: c.snippet, retrieved_at: retrievedAt });
    }
  };

  const first = socialQuery(company);
  const second = newsQuery(company);
  // The cap of decision 3 is a hard bound whatever the plan above holds.
  const budget = MENTION_SEARCHES_PER_COMPANY;
  if (first) await runOne(first);
  if (second && counts.searches < budget) await runOne(second);
  if (kept.length === 0 && counts.searches < budget) {
    const third = countryQuery(company);
    if (third) await runOne(third);
  }

  // Social pages first, then everything else, each group in search order (Array.sort is stable), then the cap.
  const isSocial = (m: CollectedMention): boolean => (SOCIAL_PLATFORMS as readonly string[]).includes(m.platform);
  const ordered = [...kept.filter(isSocial), ...kept.filter((m) => !isSocial(m))].slice(0, MAX_MENTIONS_PER_COMPANY);
  counts.kept = ordered.length;
  return { social_links, mentions: ordered, counts };
}
