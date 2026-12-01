/**
 * runDiscovery: the seam the backend calls (M4b). Pure apart from the injected search port. No AI.
 *
 * queries (code) -> search each query in order -> cap raw results -> per result, first matching step wins:
 *   not_a_company -> own_domain -> excluded -> no_quote -> (kept) -> duplicates_in_run (a domain already kept) -> rank -> top SHORTLIST_SIZE.
 * Titles, snippets and URLs are untrusted data: they are only compared and counted here, never run, never sent to a model, never put in an error.
 * Any failure of the search throws a DiscoveryError with a plain message; nothing partial is returned.
 */
import {
  MAX_RAW_RESULTS,
  SEARCH_RESULTS_PER_QUERY,
  SHORTLIST_SIZE,
  RawSearchResult,
  type Candidate,
  type DiscoveryCounts,
  type DiscoveryQuery,
} from "../../contracts/discovery";
import type { LeadGenContext } from "../../contracts/offers";
import { normalizeCountryCodes } from "./countries";
import { DiscoveryError } from "./errors";
import { articleOrListCue } from "./sites";
import { companyNameFor } from "./brand";
import { classifyUrl, companyDomainOf, matchesExclusion, normalizeOwnDomains } from "./filter";
import { compareRank, evaluateFit, rankCandidates } from "./fit";
import type { DiscoverySearch } from "./provider";
import { buildQueries } from "./query";
import { normalizeSignals } from "./signals";
import type { IcpSignal } from "../../contracts/icp";
import { cleanText, normalizeText, trimAtWord } from "./text";

/** A shortlist entry before the server gives it an id and the confirm-time fields. */
export type DiscoveryCandidate = Pick<Candidate, "rank" | "name" | "domain" | "country" | "source_url" | "quote" | "fit" | "fit_score" | "matched_count" | "checked_count">;

export interface DiscoveryOutcome {
  queries: DiscoveryQuery[];
  /** Ranked, rank 1 first, at most SHORTLIST_SIZE. Empty is a valid outcome (the page suggests widening the ICP). */
  candidates: DiscoveryCandidate[];
  counts: DiscoveryCounts;
}

export interface RunDiscoveryOptions {
  /** The buying signals the owner chose for THIS run (0 to 2). They add a phrase to every query and rank matching companies higher; they never drop a company. */
  signals?: IcpSignal[];
  /** Registrable domains (or URLs) of the client's own sites. The domains of the ICP's own verified profile pages are added automatically. */
  ownDomains?: string[];
}

const RAW_SNIPPET_MAX = 1000;
const QUOTE_MAX = 500;
const QUOTE_MIN = 10;
/** A first title segment that is a page label, not a company name: the domain's first label is used instead. */
const GENERIC_TITLES = new Set(["home", "homepage", "home page", "welcome", "index", "main page", "official site", "official website", "about", "about us", "contact", "contact us", "untitled", "website"]);
const LEADING_SEPARATORS =/^[|\-–—·»:\s]+/;
const NAME_SPLIT =/\s+[|\-–—·»:]\s+/;

/** The company name: the part of the title before the first separator, else the domain's first label. */
export function nameFrom(title: string, domain: string): string {
  const first = cleanText(title).replace(LEADING_SEPARATORS, "").split(NAME_SPLIT)[0]?.trim() ?? "";
  // "BThrust: Best Digital Marketing Agency in Malaysia" -> "BThrust": a colon part that carries the brand is the name; a title or sentence that does not is replaced by the domain's brand
  const beforeColon = first.split(/:\s/)[0]?.trim() ?? first;
  const candidate = beforeColon.length >= 2 && beforeColon.length < first.length && companyNameFor(beforeColon, domain) === beforeColon ? beforeColon : first;
  if (candidate.length >= 2 && candidate.length <= 120 && !GENERIC_TITLES.has(normalizeText(candidate))) return companyNameFor(candidate, domain).slice(0, 200);
  return companyNameFor("", domain).slice(0, 200);
}

/** Domains of the client's own site, taken from the verified profile items (they carry the page they were read from). */
function profileDomains(context: LeadGenContext): string[] {
  const out: string[] = [];
  const profile = context.profile as unknown as Record<string, unknown>;
  for (const value of Object.values(profile ?? {})) {
    const items = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
    for (const it of items) {
      const u = (it as { source_url?: unknown } | null)?.source_url;
      if (typeof u === "string") {
        const d = companyDomainOf(u);
        if (d) out.push(d);
      }
    }
  }
  return out;
}

function toRaw(item: unknown): RawSearchResult | null {
  if (!item || typeof item !== "object") return null;
  const r = item as Record<string, unknown>;
  if (typeof r.url !== "string") return null;
  // The raw search snippet (contract limit RAW_SNIPPET_MAX) is the provider's text, not a research finding snippet; it is clipped to the contract limit, never kept longer.
  const clip = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
  const parsed = RawSearchResult.safeParse({ url: clip(r.url, 2000), title: clip(r.title, 300), snippet: clip(r.snippet, RAW_SNIPPET_MAX) });
  return parsed.success ? parsed.data : null;
}

function plainFailure(e: unknown): DiscoveryError {
  if (e instanceof DiscoveryError) return e;
  return new DiscoveryError("PROVIDER_FAILED", "The company search could not be completed. Try again later.");
}

export async function runDiscovery(context: LeadGenContext, search: DiscoverySearch, opts: RunDiscoveryOptions = {}): Promise<DiscoveryOutcome> {
  const criteria = context.criteria;
  const signals = normalizeSignals(opts.signals);
  const queries = buildQueries(criteria, { signals });
  if (queries.length === 0) throw new DiscoveryError("NO_QUERIES", "Your ICP needs at least one industry and one country before companies can be searched.");

  // 1. search, one query after the other (deterministic order, a failure stops the run before more credits are used)
  const perQuery: RawSearchResult[][] = [];
  for (const q of queries) {
    let results: unknown;
    try {
      results = await search.search(q);
    } catch (e) {
      throw plainFailure(e);
    }
    if (!Array.isArray(results)) throw new DiscoveryError("BAD_RESPONSE", "The company search returned an answer we could not read.");
    const mapped: RawSearchResult[] = [];
    for (const item of results.slice(0, SEARCH_RESULTS_PER_QUERY)) {
      const r = toRaw(item);
      if (r) mapped.push(r);
    }
    perQuery.push(mapped);
  }
  // Round robin across the queries before the cap, so the last query is never the one that is cut (4 x 20 results, 60 looked at).
  const looked: RawSearchResult[] = [];
  for (let i = 0; looked.length < MAX_RAW_RESULTS && perQuery.some((l) => i < l.length); i++) {
    for (const l of perQuery) if (i < l.length && looked.length < MAX_RAW_RESULTS) looked.push(l[i]);
  }

  // 2. filter
  const own = normalizeOwnDomains([...(opts.ownDomains ?? []), ...profileDomains(context)]);
  const counts: DiscoveryCounts = { raw: looked.length, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted: 0 };
  const seen = new Map<string, number>(); // domain -> index in `kept`
  const kept: Array<Omit<DiscoveryCandidate, "rank"> & { niche_level: number; signal_matches: number }> = [];
  const fitCriteria = { ...criteria, countries: normalizeCountryCodes(criteria.countries) };

  for (const r of looked) {
    const verdict = classifyUrl(r.url, own);
    if (verdict.kind === "not_a_company") {
      counts.not_a_company++;
      continue;
    }
    if (verdict.kind === "own_domain") {
      counts.own_domain++;
      continue;
    }
    const title = cleanText(r.title);
    if (articleOrListCue(title, r.snippet)) {
      counts.not_a_company++; // an article, a ranking or a jobs listing, not a company page
      continue;
    }
    if (matchesExclusion(`${title} ${r.snippet}`, criteria.exclusions)) {
      counts.excluded++;
      continue;
    }
    const quote = trimAtWord(r.snippet, QUOTE_MAX);
    const fit = evaluateFit({ title, snippet: quote, host: verdict.host, criteria: fitCriteria, signals });
    if (quote.length < QUOTE_MIN || !fit.quote_shows_criterion) {
      counts.no_quote++;
      continue;
    }
    const entry = {
      name: nameFrom(title, verdict.domain),
      domain: verdict.domain,
      country: fit.country,
      source_url: verdict.url.slice(0, 2000),
      quote,
      fit: fit.fit,
      fit_score: fit.fit_score,
      matched_count: fit.matched_count,
      checked_count: fit.checked_count,
      niche_level: fit.niche_level,
      signal_matches: fit.signal_matches,
    };
    const at = seen.get(verdict.domain);
    if (at === undefined) {
      seen.set(verdict.domain, kept.length);
      kept.push(entry);
      continue;
    }
    counts.duplicates_in_run++;
    // The best-fitting page of a domain represents it; on a tie the first page seen stays. The company keeps its first-seen position.
    const old = kept[at];
    if (compareRank(entry, old) < 0) kept[at] = entry;
  }

  // 3. rank and cap
  const candidates: DiscoveryCandidate[] = rankCandidates(kept, SHORTLIST_SIZE).map(({ niche_level, signal_matches, ...c }) => {
    void niche_level; // used for the order only: the contract has no niche level or signal count field
    void signal_matches;
    return c;
  });
  counts.shortlisted = candidates.length;
  return { queries, candidates, counts };
}

/** Plain-English line for a run that finished with nothing to show, or null when there is a shortlist. */
export function emptyOutcomeMessage(outcome: DiscoveryOutcome): string | null {
  if (outcome.candidates.length > 0) return null;
  if (outcome.counts.raw === 0) return "The search returned no results. Try widening your ICP: add an industry or a country.";
  return "No company matched your ICP in the search results. Try widening your ICP: add an industry or a country, or remove an exclusion.";
}
