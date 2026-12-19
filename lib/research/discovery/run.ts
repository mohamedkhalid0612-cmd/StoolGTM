/**
 * runDiscovery: the seam the backend calls (M4b). Pure apart from the injected search port. No AI.
 *
 * queries (code) -> search each query in order -> cap raw results -> per result, first matching step wins:
 *   not_a_company -> own_domain -> excluded -> no_quote -> (kept) -> duplicates_in_run (a domain already kept) -> rank -> top SHORTLIST_SIZE.
 * Titles, snippets and URLs are untrusted data: they are only compared and counted here, never run, never sent to a model, never put in an error.
 * Any failure of the search throws a DiscoveryError with a plain message; nothing partial is returned.
 */
import {
  HOMEPAGE_CHECKS_PER_RUN,
  MAX_RAW_RESULTS,
  MIN_FILL_CRITERIA,
  MIN_MATCHED_CRITERIA,
  SEARCH_RESULTS_PER_QUERY,
  SHORTLIST_SIZE,
  RawSearchResult,
  type Candidate,
  type DiscoveryCounts,
  type DiscoveryQuery,
  type FitItem,
} from "../../contracts/discovery";
import type { LeadGenContext } from "../../contracts/offers";
import { normalizeCountryCodes } from "./countries";
import { DiscoveryError } from "./errors";
import { articleOrListCue } from "./sites";
import { companyNameFor } from "./brand";
import { LAYA_DISPLAY_CUTOFF, detectContact, redactForModel, type ContactKind, type ReachabilityEstimator } from "./contact";
import { classifyUrl, companyDomainOf, matchesExclusion, normalizeOwnDomains } from "./filter";
import { compareRank, evaluateFit, rankCandidates, sortCandidates } from "./fit";
import { PAGE_TEXT_MAX, evaluateHomepage, homepageQuote, markHomepageVia, mergeFit, type PageReader } from "./homepage";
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
  /**
   * Reads a company's own homepage (the best HOMEPAGE_CHECKS_PER_RUN candidates, one after the other). Without one, no homepage is read and a company
   * must reach the minimum from the search snippet alone (so the list is short or empty).
   */
  pageReader?: PageReader;
  /** CR-009: the Laya model (or any estimator) of "can this company be reached"; shown as a labelled estimate, never decides alone. Absent = no estimate. */
  reachability?: ReachabilityEstimator;
  /** Default true: with homepage checks on, the best companies below the strong bar fill the list up to SHORTLIST_SIZE (owner request 2026-12-03). false = strong ones only. */
  fillShortlist?: boolean;
  /** Checked before every homepage read: true stops reading (the run goes on with what it has). */
  isCancelled?: () => boolean | Promise<boolean>;
  /** The fewest matched criteria a company needs to be shortlisted. Default MIN_MATCHED_CRITERIA (3); lower only in tests. */
  minMatchedCriteria?: number;
  /** The longest the whole homepage phase may take, in milliseconds (default HOMEPAGE_BUDGET_MS = 240 seconds). Past it no more pages are read; the rest count as not read. */
  homepageBudgetMs?: number;
  /** The clock for the budget (tests). Default Date.now. */
  now?: () => number;
}

/** The overall budget of the homepage phase. */
export const HOMEPAGE_BUDGET_MS = 240_000; // 90 s -> 150 s -> 240 s on 2026-12-03: the Firecrawl plan allows 10 scrapes a minute, so 25 reads need about 150 s of pacing

/** Homepage reads stop after this many failures in a row (a site that blocks us, a network that is down). */
export const MAX_CONSECUTIVE_PAGE_FAILURES = 8; // raised from 3 to 5 and to 8 on 2026-12-03 (a real run stopped after 10 of 25 reads); robots and bot walls do not count
/** Extra /about reads per run, only for companies that show enough criteria but no size on the homepage. */
export const ABOUT_CHECKS_PER_RUN = 15;
/** Extra /contact reads per run, only for companies that show enough criteria but no contact route on the homepage (the homepage text is the main content only). */
export const CONTACT_CHECKS_PER_RUN = 15;

/** The homepage of a result: its origin and "/". Null for anything that is not an http(s) URL. */
export function homepageUrlOf(sourceUrl: string): string | null {
  try {
    const u = new URL(sourceUrl);
    return u.protocol === "http:" || u.protocol === "https:" ? `${u.origin}/` : null;
  } catch {
    return null;
  }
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
  const kept: Array<Omit<DiscoveryCandidate, "rank"> & { niche_level: number; signal_matches: number; host: string; snippet_ok: boolean }> = [];
  const fitCriteria = {
    ...criteria,
    countries: normalizeCountryCodes(criteria.countries),
    ...(criteria.employee_size_mode === "role_selection" ? { employees_min: undefined, employees_max: undefined } : {}),
  };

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
    // The snippet is the quote when it shows a criterion. With a page reader a company whose snippet shows nothing still gets its homepage read (the quote
    // then comes from the page); without one, or when the page cannot be read, it is dropped as no_quote.
    const snippetOk = quote.length >= QUOTE_MIN && fit.quote_shows_criterion;
    if (!snippetOk && !opts.pageReader) {
      counts.no_quote++;
      continue;
    }
    const entry = {
      name: nameFrom(title, verdict.domain),
      domain: verdict.domain,
      country: fit.country,
      source_url: verdict.url.slice(0, 2000),
      quote: snippetOk ? quote : "",
      snippet_ok: snippetOk,
      fit: fit.fit,
      fit_score: fit.fit_score,
      matched_count: fit.matched_count,
      checked_count: fit.checked_count,
      niche_level: fit.niche_level,
      signal_matches: fit.signal_matches,
      host: verdict.host,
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

  // 3. homepage checks: the best HOMEPAGE_CHECKS_PER_RUN by the snippet fit, one read after the other. The text is turned into matches at once and dropped.
  counts.pages_read = 0;
  counts.pages_failed = 0;
  counts.weak_match = 0;
  const minMatched = opts.minMatchedCriteria ?? MIN_MATCHED_CRITERIA;
  const evidenceBy = new Map<(typeof kept)[number], ReturnType<typeof evaluateHomepage>>();
  const contactBy = new Map<(typeof kept)[number], ContactKind[]>();
  const layaBy = new Map<(typeof kept)[number], number>();
  const viaLlms = new Set<(typeof kept)[number]>(); // companies whose text came from llms.txt (the page itself was stopped)
  const quoteBy = new Map<(typeof kept)[number], string>(); // one sentence per company, only when its snippet showed nothing
  if (opts.pageReader) {
    let failuresInARow = 0;
    const clock = opts.now ?? Date.now;
    const startedAt = clock();
    const budget = opts.homepageBudgetMs ?? HOMEPAGE_BUDGET_MS;
    for (const entry of sortCandidates(kept).slice(0, HOMEPAGE_CHECKS_PER_RUN)) {
      if (clock() - startedAt >= budget) break; // out of time: the rest are not read
      if (opts.isCancelled && (await opts.isCancelled())) break;
      const url = homepageUrlOf(entry.source_url);
      let text: string | null = null;
      let robots = false;
      if (url) {
        try {
          const res = await opts.pageReader.read(url);
          if ("text" in res && typeof res.text === "string") {
            text = res.text.slice(0, PAGE_TEXT_MAX);
            if (res.via === "llms.txt") viaLlms.add(entry);
          } else if ("skipped" in res && (res.skipped === "ROBOTS" || res.skipped === "BLOCKED")) robots = true;
        } catch {
          text = null; // a reader that throws is a failed read
        }
      }
      if (text === null) {
        counts.pages_failed++;
        // a site that forbids or blocks reading (robots.txt, bot wall) is a normal answer, not a sign that the reader is down: it does not count toward the early stop
        if (!robots && ++failuresInARow >= MAX_CONSECUTIVE_PAGE_FAILURES) break;
        continue;
      }
      failuresInARow = 0;
      counts.pages_read++;
      evidenceBy.set(entry, evaluateHomepage(text, entry.host, fitCriteria, signals));
      contactBy.set(entry, detectContact(text));
      if (opts.reachability) {
        try {
          const p = await opts.reachability.estimate(redactForModel(text));
          if (typeof p === "number" && p >= 0 && p <= 1) layaBy.set(entry, p);
        } catch {
          // no estimate: the company is shown without it
        }
      }
      if (!entry.snippet_ok) {
        const q = homepageQuote(text, entry.host, fitCriteria, signals);
        if (q) quoteBy.set(entry, q);
      }
    }
  }

  // 3b. size is rarely on a homepage: a company that already shows enough other criteria but no size gets one more read, its /about page (owner rule 2026-12-02).
  const sizeRange = fitCriteria.employees_min !== undefined && fitCriteria.employees_max !== undefined;
  if (opts.pageReader && sizeRange) {
    let failures = 0;
    let reads = 0;
    const clock = opts.now ?? Date.now;
    const startedAt = clock();
    const budget = opts.homepageBudgetMs ?? HOMEPAGE_BUDGET_MS;
    for (const entry of sortCandidates(kept)) {
      if (reads >= ABOUT_CHECKS_PER_RUN || failures >= MAX_CONSECUTIVE_PAGE_FAILURES || clock() - startedAt >= budget) break;
      if (opts.isCancelled && (await opts.isCancelled())) break;
      const ev = evidenceBy.get(entry);
      if (!ev || ev.size !== "absent" || entry.fit.some((i) => i.criterion === "size" && i.matched)) continue;
      if (mergeFit(entry.fit, entry.niche_level, ev, fitCriteria).matched_count < minMatched) continue;
      const home = homepageUrlOf(entry.source_url);
      if (!home) continue;
      reads++;
      let text: string | null = null;
      try {
        const res = await opts.pageReader.read(new URL("/about", home).toString());
        if ("text" in res && typeof res.text === "string") text = res.text.slice(0, PAGE_TEXT_MAX);
      } catch {
        text = null;
      }
      if (text === null) {
        failures++;
        continue;
      }
      failures = 0;
      const about = evaluateHomepage(text, entry.host, fitCriteria, signals);
      if (about.size !== "absent") evidenceBy.set(entry, { ...ev, size: about.size });
    }
  }

  // 3c. contact route: a company that shows enough criteria but no contact route on its homepage gets one more read, its /contact page.
  if (opts.pageReader) {
    let failures = 0;
    let reads = 0;
    const clock = opts.now ?? Date.now;
    const startedAt = clock();
    const budget = opts.homepageBudgetMs ?? HOMEPAGE_BUDGET_MS;
    for (const entry of sortCandidates(kept)) {
      if (reads >= CONTACT_CHECKS_PER_RUN || failures >= MAX_CONSECUTIVE_PAGE_FAILURES || clock() - startedAt >= budget) break;
      if (opts.isCancelled && (await opts.isCancelled())) break;
      const ev = evidenceBy.get(entry);
      if (!ev || (contactBy.get(entry)?.length ?? 0) > 0) continue;
      if (mergeFit(entry.fit, entry.niche_level, ev, fitCriteria).matched_count < minMatched) continue;
      const home = homepageUrlOf(entry.source_url);
      if (!home) continue;
      reads++;
      // the main-content read of the homepage drops header and footer, where most contact details sit: read the whole homepage first, then /contact
      const tries = [opts.pageReader.readFull ? () => opts.pageReader!.readFull!(home) : null, () => opts.pageReader!.read(new URL("/contact", home).toString())];
      let text: string | null = null;
      let found: ReturnType<typeof detectContact> = [];
      for (const attempt of tries) {
        if (!attempt) continue;
        try {
          const res = await attempt();
          if ("text" in res && typeof res.text === "string") {
            const t = res.text.slice(0, 300_000); // detection only (the text is dropped at once); a whole page keeps contact details found in its middle
            text = t;
            found = detectContact(t);
            if (found.length > 0 && res.via === "llms.txt") viaLlms.add(entry);
          }
        } catch {
          // this page could not be read
        }
        if (found.length > 0) break;
      }
      if (text === null) {
        failures++;
        continue;
      }
      failures = 0;
      contactBy.set(entry, found);
    }
  }

  // 4. merge the snippet and homepage matches per criterion. STRONG = at least minMatched criteria and a contact route (homepage read, size not outside the range).
  // Owner rule 2026-12-03: the list should show up to SHORTLIST_SIZE (25) options, so when there are fewer strong companies the best of the others fill it,
  // each marked by its own rows (fewer than 3 criteria matched, or "Contact route: none found / page could not be read"). A size outside the range never fills.
  const survivors: typeof kept = [];
  const fillers: typeof kept = [];
  for (const entry of kept) {
    const evidence = evidenceBy.get(entry) ?? null;
    if (!evidence && !entry.snippet_ok) {
      counts.no_quote++; // no page was read and the snippet shows nothing: no quote, no provenance
      continue;
    }
    if (opts.pageReader && evidence?.size === "outside") {
      counts.weak_match++; // its page states a size outside the ICP range: a clear mismatch, never shown
      continue;
    }
    const merged = mergeFit(entry.fit, entry.niche_level, evidence, fitCriteria);
    const contact = contactBy.get(entry) ?? [];
    const strong = merged.matched_count >= minMatched && (!opts.pageReader || (evidence !== null && contact.length > 0));
    const fillable = !!opts.pageReader && opts.fillShortlist !== false && merged.matched_count >= MIN_FILL_CRITERIA;
    if (!strong && !fillable) {
      counts.weak_match++;
      continue;
    }
    let quote = entry.quote;
    let fit = merged.fit;
    if (!entry.snippet_ok) {
      const q = quoteBy.get(entry);
      if (!q || !evidence) {
        counts.no_quote++; // enough matches, but no sentence of the page shows one of them
        continue;
      }
      quote = q;
      fit = markHomepageVia(fit, evidence);
    }
    if (opts.pageReader) {
      const value = contact.join(", ") || (evidence ? "none found" : "page could not be read");
      const extra: FitItem[] = [{ criterion: "contact", value, matched: contact.length > 0, via: "homepage" }];
      const p = layaBy.get(entry);
      if (p !== undefined) extra.push({ criterion: "laya", value: `${Math.round(p * 100)}% reachable (model estimate)`, matched: p >= LAYA_DISPLAY_CUTOFF, via: "homepage" });
      fit = [...fit, ...extra];
    }
    if (viaLlms.has(entry)) fit = fit.map((i) => (i.via === "homepage" ? { ...i, via: "llms" as const } : i));
    (strong ? survivors : fillers).push({ ...entry, quote, fit, fit_score: merged.fit_score, matched_count: merged.matched_count, checked_count: merged.checked_count, niche_level: merged.niche_level, signal_matches: merged.signal_matches, country: entry.country ?? merged.country });
  }
  const strongRanked = rankCandidates(survivors, SHORTLIST_SIZE);
  const fillRanked = rankCandidates(fillers, SHORTLIST_SIZE - strongRanked.length);
  counts.weak_match += fillers.length - fillRanked.length; // the fillers that did not fit in the list
  const ordered = [...strongRanked, ...fillRanked].map((c, i) => ({ ...c, rank: i + 1 }));
  const candidates: DiscoveryCandidate[] = ordered.map(({ niche_level, signal_matches, host, snippet_ok, ...c }) => {
    void niche_level; // used for the order only: the contract has no niche level or signal count field
    void signal_matches;
    void host;
    void snippet_ok;
    return c;
  });
  counts.shortlisted = candidates.length;
  return { queries, candidates, counts };
}

/** Plain-English line for a run that finished with nothing to show, or null when there is a shortlist. */
export function emptyOutcomeMessage(outcome: DiscoveryOutcome): string | null {
  if (outcome.candidates.length > 0) return null;
  const weak = outcome.counts.weak_match ?? 0;
  if (weak > 0) {
    const unread = (outcome.counts.pages_read ?? 0) === 0 ? " Their homepages could not be checked." : "";
    return `${weak} companies were found, but none matched any of your criteria.${unread} Try widening your ICP: add an industry or a country, or remove a criterion.`;
  }
  if (outcome.counts.raw === 0) return "The search returned no results. Try widening your ICP: add an industry or a country.";
  return "No company matched your ICP in the search results. Try widening your ICP: add an industry or a country, or remove an exclusion.";
}
