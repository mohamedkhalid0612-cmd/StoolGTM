/**
 * Public mentions contract (CR-008 Phase 1). Owner: coordinator.
 *
 * Besides the company's own website, research now also collects PUBLIC MENTIONS of the company from open sources, automatically:
 *  - SOCIAL LINKS: the LinkedIn, Instagram, X, Facebook and YouTube links the company itself lists on its own website (links only);
 *  - MENTIONS: the title and short snippet a search engine shows (the approved Firecrawl search, D-15) for the company's PUBLIC social pages and for
 *    news, press and blog pages that name the company.
 *
 * Rules that live in CODE (the model is not used for this step):
 *  - NO scraping of any social platform or other site by us: only the search provider's own snippet is read. No login, no cookies, no browser automation.
 *  - Company level only. A personal profile or a post by a person (linkedin.com/in/, /pub/, x.com/<name>/status/..., instagram /p/ and /reel/ posts, any
 *    result whose text is about a person rather than the company) is DROPPED, never stored.
 *  - A mention is kept only when its title or snippet names the company (its name or its domain). Otherwise it is dropped.
 *  - Mentions are CONTEXT, not facts: they are labelled "From a public search result, not verified", never decide a score, and a draft may not cite them
 *    as a verified statement (the provenance labels of M4 are unchanged).
 *  - A cap per company; a failure of this step never fails the website research (a warning only).
 *  - The audit and the run log carry counts only (no snippet, title or URL beyond the host).
 */
import { z } from "zod";

export const MentionPlatform = z.enum(["LINKEDIN", "INSTAGRAM", "X", "FACEBOOK", "YOUTUBE", "NEWS", "WEB"]);
export type MentionPlatform = z.infer<typeof MentionPlatform>;

/** The social platforms whose COMPANY pages are looked for (everything else is NEWS or WEB). */
export const SOCIAL_PLATFORMS: readonly MentionPlatform[] = ["LINKEDIN", "INSTAGRAM", "X", "FACEBOOK", "YOUTUBE"];

/** Hosts per social platform, used for `includeDomains` and to classify a result (registrable domains). */
export const PLATFORM_HOSTS: Record<Exclude<MentionPlatform, "NEWS" | "WEB">, string[]> = {
  LINKEDIN: ["linkedin.com"],
  INSTAGRAM: ["instagram.com"],
  X: ["x.com", "twitter.com"],
  FACEBOOK: ["facebook.com"],
  YOUTUBE: ["youtube.com"],
};

/** At most this many search calls per company (cost control: 2 credits per 10 results, about 6 credits per company). */
export const MENTION_SEARCHES_PER_COMPANY = 3;
/** At most this many results asked per search, and kept per company. */
export const MENTION_RESULTS_PER_SEARCH = 10;
export const MAX_MENTIONS_PER_COMPANY = 12;
export const MENTION_SNIPPET_MAX = 300;

/** Shown above the mentions: what they are and what they are not. */
export const MENTIONS_NOTICE =
  "Found automatically from public search results. Not checked against the page, so they are context, not verified facts, and are never used for the score.";

/** A social link the company lists on its own website. Links only; the platform page itself is never read. */
export const SocialLink = z.object({
  platform: z.enum(["LINKEDIN", "INSTAGRAM", "X", "FACEBOOK", "YOUTUBE"]),
  url: z.string().min(1).max(2000),
  /** The page of the company's own website that listed the link. */
  found_on: z.string().min(1).max(2000),
});
export type SocialLink = z.infer<typeof SocialLink>;

export const Mention = z.object({
  id: z.string(),
  company_id: z.string(),
  run_id: z.string(),
  platform: MentionPlatform,
  source_url: z.string().min(1).max(2000),
  title: z.string().max(300),
  /** The text the search engine shows for the page. At most 300 characters. */
  snippet: z.string().max(MENTION_SNIPPET_MAX),
  retrieved_at: z.string(),
});
export type Mention = z.infer<typeof Mention>;

/** GET /api/companies/[id]/mentions (all roles; 404 for another organization): what the latest finished run collected. */
export const MentionList = z.object({
  run_id: z.string().nullable(),
  /** False when this step was not run for the run (no search set up, or an older run). */
  searched: z.boolean(),
  social_links: z.array(SocialLink).max(20),
  mentions: z.array(Mention).max(MAX_MENTIONS_PER_COMPANY),
  /** Plain-English line when the step was skipped or failed, for example "Public search is not set up yet". Null otherwise. */
  message: z.string().max(300).nullable(),
});
export type MentionList = z.infer<typeof MentionList>;

/** Counts only: for the run log, the audit event and the page ("12 results, 5 personal profiles removed ..."). */
export const MentionCounts = z.object({
  searches: z.number().int().min(0).max(MENTION_SEARCHES_PER_COMPANY),
  raw: z.number().int().min(0),
  personal_removed: z.number().int().min(0),
  not_about_company: z.number().int().min(0),
  duplicates: z.number().int().min(0),
  kept: z.number().int().min(0).max(MAX_MENTIONS_PER_COMPANY),
  social_links: z.number().int().min(0),
});
export type MentionCounts = z.infer<typeof MentionCounts>;
