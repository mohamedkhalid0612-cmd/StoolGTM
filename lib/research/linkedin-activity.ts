import type { RawSearchResult } from "@/lib/contracts/discovery";
import type { DiscoverySearch } from "@/lib/research/discovery/provider";
import { hasInjection } from "@/lib/research/injection";
import { redactForModel } from "./discovery/contact";
import { cleanText } from "./discovery/text";

const DAY = 86_400_000;
const MAX_AGE_DAYS = 90;
const RECENT_DAYS = 60;

/** Controlled professional topics drive draft personalization. LAYA also gets a bounded post excerpt. */
const TOPICS = [
  ["presales and RFPs", /\b(?:pre[- ]?sales|sales engineering|rfps?|proposals?|solutions engineers?)\b/i],
  ["sales discovery and demos", /\b(?:discovery calls?|sales demos?|personalized demos?|sales discovery|sales coaching)\b/i],
  ["developer intent", /\b(?:developer intent|developer activity|technical buyers|developer[- ]first|devgtm|developer marketing)\b/i],
  ["finance and expense management", /\b(?:expense management|spend management|corporate (?:expense )?cards?|finance teams?|month[- ]end close|payroll|reconcil(?:e|iation))\b/i],
  ["payroll and HR workflows", /\b(?:payroll|hrms|human resources|employee onboarding|hr software|workforce management)\b/i],
  ["buyer discovery and marketing", /\b(?:go[- ]to[- ]market|demand generation|product positioning|search visibility|customer acquisition|marketing strategy|(?:digital |growth |b2b )?marketing (?:agenc(?:y|ies)|partners?)|branding agenc(?:y|ies)|brand visibility|inbound leads?|organic (?:search|growth)|seo|aeo|pipeline)\b/i],
  ["product updates", /\b(?:product (?:launch|update|roadmap)|launch(?:ed|ing) (?:our|the)|public launch|live on product hunt|new feature)\b/i],
] as const;

export type ActivityTopic = typeof TOPICS[number][0];
export interface DecisionMakerPost {
  url: string;
  day: string;
  topics: ActivityTopic[];
  details: string;
}

export type ActivityReview = { status: "found" | "none_verified" | "unavailable"; posts: DecisionMakerPost[] };

function linkedinUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
      !/^(?:[a-z0-9-]+\.)?linkedin\.com$/i.test(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

function profileSlug(value: string): string | null {
  return /^\/in\/([a-z\d-]{2,100})\/?$/i.exec(linkedinUrl(value)?.pathname ?? "")?.[1]?.toLowerCase() ?? null;
}

function normalized(text: string): string {
  return text.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function matchesCompany(text: string, name: string, domain: string): boolean {
  const reference = " " + normalized(text) + " ";
  const brands = [normalized(name), normalized(domain.split(".")[0] ?? "")];
  return brands.some((brand) => brand.length >= 4 && reference.includes(" " + brand + " "));
}

/** Only dated direct posts from the saved profile's own slug count. Activity-ID timestamps reflect publication, not a crawl date or an event date. */
export function verifyPublicLinkedinPosts(profileUrl: string, company: { name: string; domain: string }, hits: readonly RawSearchResult[], at: Date): DecisionMakerPost[] {
  const slug = profileSlug(profileUrl);
  if (!slug) return [];
  const today = Date.parse(at.toISOString().slice(0, 10));
  const accepted = new Map<string, DecisionMakerPost>();
  for (const hit of hits.slice(0, 25)) {
    const url = linkedinUrl(hit.url);
    if (!url) continue;
    const path = /^\/posts\/([a-z\d-]+)_[^/]+-activity-(\d{18,20})(?:-[a-z\d_-]+)?\/?$/i.exec(url.pathname);
    if (!path || path[1]!.toLowerCase() !== slug || accepted.has(path[2]!)) continue;
    const timestamp = Number(BigInt(path[2]!) >> BigInt(22));
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime()) || timestamp <= 0 || timestamp > at.getTime()) continue;
    const day = date.toISOString().slice(0, 10);
    if (today - Date.parse(day) > MAX_AGE_DAYS * DAY) continue;
    const excerpt = `${hit.title}\n${hit.snippet}`;
    if (!hit.snippet || hasInjection(excerpt) || !matchesCompany(excerpt, company.name, company.domain)) continue;
    const details = redactForModel(cleanText(hit.snippet).replace(/https?:\/\/\S+/gi, " ")).slice(0, 400).trim();
    if (!details) continue;
    const topics = TOPICS.filter(([, match]) => match.test(excerpt)).map(([topic]) => topic);
    url.hostname = "www.linkedin.com";
    url.search = "";
    url.hash = "";
    accepted.set(path[2]!, { url: url.href, day, topics, details });
  }
  return [...accepted.values()].sort((a, b) => {
    const recent = (post: DecisionMakerPost) => today - Date.parse(post.day) <= RECENT_DAYS * DAY;
    return Number(recent(b)) - Number(recent(a)) || b.topics.length - a.topics.length || b.day.localeCompare(a.day);
  }).slice(0, 3);
}

export async function reviewDecisionMakerActivity(
  search: DiscoverySearch,
  profileUrl: string,
  company: { name: string; domain: string; country: string | null },
  at: Date,
): Promise<ActivityReview> {
  const slug = profileSlug(profileUrl);
  if (!slug) return { status: "none_verified", posts: [] };
  const after = new Date(at.getTime() - MAX_AGE_DAYS * DAY).toISOString().slice(0, 10);
  const country = /^[A-Z]{2}$/.test(company.country ?? "") ? company.country! : "US";
  try {
    const hits = await search.search({
      text: `site:linkedin.com/posts ${slug} "${normalized(company.name).slice(0, 90)}" after:${after}`,
      country,
      industry: "Professional activity",
    }, { includeDomains: ["linkedin.com"], limit: 12 });
    const posts = verifyPublicLinkedinPosts(profileUrl, company, hits, at);
    return { status: posts.length ? "found" : "none_verified", posts };
  } catch {
    return { status: "unavailable", posts: [] };
  }
}
