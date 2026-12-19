import type { DraftFact, LeadGenContext } from "@/lib/contracts";
import type { ContactRow } from "@/lib/domain/linkedin";
import { reviewDecisionMakerActivity, type ActivityReview } from "@/lib/research/linkedin-activity";
import { createFirecrawlSearch } from "@/lib/research/discovery/firecrawl-search";
import { scoreActivityComparison, type LyaCandidate, type LyaWebsiteExcerpt } from "./lya-gtm-client";

const cache = new Map<string, { expires: number; review: Promise<ActivityReview> }>();
type Company = { id: string; name: string; domain: string; country: string | null };

export async function loadPublicDecisionMakerActivity(
  orgId: string, company: Company, contact: ContactRow | null, at: Date, env = process.env,
): Promise<ActivityReview> {
  if (!contact || contact.company_id !== company.id || contact.do_not_contact || contact.thread_closed_at) {
    return { status: "none_verified", posts: [] };
  }
  const apiKey = env.FIRECRAWL_API_KEY?.trim();
  if (env.DISCOVERY_PROVIDER?.trim().toLowerCase() === "mock" || env.DISCOVERY_ALLOW_REAL === "0" || !apiKey) {
    return { status: "unavailable", posts: [] };
  }
  const key = JSON.stringify([orgId, company.id, contact.id, contact.profile_url, company.name, company.domain]);
  const previous = cache.get(key);
  if (previous && previous.expires > at.getTime()) return previous.review;
  if (cache.size >= 500) cache.delete(cache.keys().next().value!);
  const search = createFirecrawlSearch({ apiKey, fetch: (input, init) => fetch(input, init as RequestInit), timeoutMs: 6_000 });
  const review = reviewDecisionMakerActivity(search, contact.profile_url, company, at);
  cache.set(key, { expires: at.getTime() + 60 * 60 * 1000, review });
  return review;
}

/** Public professional topics steer the question. Company facts and the offer still support every claim. */
export async function prepareActivityForDraft(selected: LeadGenContext, company: Company, facts: readonly DraftFact[], review: ActivityReview) {
  const topics = [...new Set(review.posts.flatMap((post) => post.topics))].slice(0, 4);
  const [first, ...rest] = facts;
  const candidate: LyaCandidate = {
    id: company.id, name: company.name, domain: company.domain, country: company.country,
    quote: first?.snippet ?? "", fit: [], matched_count: 0, checked_count: 0,
  };
  const evidence: LyaWebsiteExcerpt[] = rest.slice(0, 3).map((fact) => ({ source: "research", text: fact.snippet }));
  const scores = await scoreActivityComparison(selected, candidate, evidence, review.posts);
  return {
    topics,
    audit: { status: review.status, matching_posts: review.posts.length, ...scores },
  };
}
