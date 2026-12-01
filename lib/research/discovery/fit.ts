/**
 * Per-criterion fit, score and ranking (decision 8, FR-DSC-4). Pure. The model is not used.
 *
 * Criteria: industry (any significant ICP industry word in snippet or title), country (name or code in snippet or title, or the domain suffix),
 * size (only when the ICP states a range AND the snippet states an employee number; otherwise it is left out, never counted against the company).
 * fit_score = matched / checked, 2 decimals. Rank: score, then matched count, then the provider's order (never by name).
 */
import { SHORTLIST_SIZE, type FitItem } from "../../contracts/discovery";
import type { IcpInput } from "../../contracts/icp";
import { detectCountry, hostHasCountrySuffix, textNamesCountry } from "./countries";
import type { IcpSignal } from "../../contracts/icp";
import { normalizeSignals, textShowsSignal } from "./signals";
import { cleanText, hasPhrase, industryMatcher, industryWords, matchesIndustry, tokenSet } from "./text";

export interface FitInput {
  title: string;
  snippet: string; // the quote
  host: string;
  criteria: Pick<IcpInput, "industries" | "countries" | "employees_min" | "employees_max"> & { niche?: string };
  /** The buying signals chosen for this run. One fit item per signal; none = no signal criterion. */
  signals?: IcpSignal[];
}

export interface FitResult {
  fit: FitItem[];
  matched_count: number;
  checked_count: number;
  fit_score: number;
  country: string | null;
  /** True when the QUOTE itself (not only the title or the domain) contains an industry word or a country name or code (the provenance rule, decision 7). */
  quote_shows_criterion: boolean;
  /** 0 = no niche chosen or not matched, 1 = some words of the niche matched, 2 = the whole niche phrase matched. Ranks first; not a filter. */
  niche_level: number;
  /** How many of the chosen buying signals the title or snippet shows (0 when none were chosen). Ranks after the niche; never a filter. */
  signal_matches: number;
}

const NUM = "(\\d{1,3}(?:,\\d{3})+|\\d+)";
/** Employee-specific nouns only ("people" is not one: "trusted by 5,000 people" counts customers). */
const NOUN = "(?:full[- ]time\\s+)?(?:employees|staff members|staff|team members)\\b";
/** "1,200 employees", "250+ staff" */
const SIZE_SINGLE = new RegExp(`${NUM}\\s*\\+?\\s*${NOUN}`, "gi");
/** "50-200 employees", "50 to 200 staff" */
const SIZE_RANGE = new RegExp(`${NUM}\\s*(?:-|–|—|to)\\s*${NUM}\\s*${NOUN}`, "gi");
/** "team of 40", "workforce of 1,200" */
const SIZE_TEAM_OF = new RegExp(`\\b(?:team|workforce|staff)\\s+of\\s+(?:about\\s+|around\\s+|over\\s+)?${NUM}`, "gi");
/** "employs 40", "employs over 300" */
const SIZE_EMPLOYS = new RegExp(`\\bemploys\\s+(?:about\\s+|around\\s+|over\\s+|more than\\s+)?${NUM}`, "gi");

/** A number that follows one of these words counts people the company served, not its own staff. */
const CUSTOMER_LEAD_WORDS = new Set(["by", "helped", "helping", "serving", "serves", "supporting", "trained", "training", "for", "trusted"]);

const toNumber = (s: string): number => Number(s.replace(/,/g, ""));

function guardedOut(text: string, index: number): boolean {
  const before = text.slice(0, index).toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const last = before[before.length - 1];
  return last !== undefined && CUSTOMER_LEAD_WORDS.has(last);
}

/** The employee count a snippet states: a single number, or a range as [low, high]; null when it states none. */
export function parseEmployees(text: string): { low: number; high: number } | null {
  const t = cleanText(text);
  for (const m of t.matchAll(SIZE_RANGE)) {
    if (guardedOut(t, m.index ?? 0)) continue;
    const a = toNumber(m[1]);
    const b = toNumber(m[2]);
    return a > 0 && b >= a ? { low: a, high: b } : null; // a malformed range states no size
  }
  for (const pattern of [SIZE_SINGLE, SIZE_TEAM_OF, SIZE_EMPLOYS]) {
    for (const m of t.matchAll(pattern)) {
      if (guardedOut(t, m.index ?? 0)) continue;
      const n = toNumber(m[1]);
      if (n > 0) return { low: n, high: n };
    }
  }
  return null;
}

/**
 * How well a text shows the niche: 2 = the whole niche as a phrase, 1 = ALL of its significant words (stemmed, any order), 0 = otherwise.
 * Some of the words is not enough: a niche narrows the industry, so "dental clinic" does not show "cosmetic dentistry clinics".
 * A niche made only of generic or very short words is matched as a phrase.
 */
export function nicheLevelOf(niche: string, text: string): number {
  if (hasPhrase(text, niche)) return 2;
  const words = industryWords(niche);
  if (words.length === 0) return 0;
  const tokens = tokenSet(text);
  return words.every((w) => tokens.has(w)) ? 1 : 0;
}

const clip = (s: string): string => (s.length > 100 ? s.slice(0, 100) : s);

export function evaluateFit(input: FitInput): FitResult {
  const { criteria } = input;
  const all = `${input.title} ${input.snippet}`;
  const items: FitItem[] = [];

  // industry: every ICP industry is checked; the first that matches (snippet or title) names the chip, and ANY industry matching in the quote satisfies provenance
  const matchers = criteria.industries.map((ind) => ({ ind, m: industryMatcher(ind) }));
  const inQuote = matchers.find((x) => matchesIndustry(x.m, input.snippet));
  const industryHit: string | null = (inQuote ?? matchers.find((x) => matchesIndustry(x.m, all)))?.ind ?? null;
  const industryInQuote = inQuote !== undefined;
  items.push({ criterion: "industry", value: clip(industryHit ?? criteria.industries.join(", ")), matched: industryHit !== null });

  // niche (only when the owner chose one): checked like an industry; the whole niche as a phrase is a stronger match than some of its words
  const niche = (criteria.niche ?? "").trim();
  let nicheLevel = 0;
  let nicheInQuote = false;
  if (niche) {
    nicheLevel = nicheLevelOf(niche, all);
    nicheInQuote = nicheLevelOf(niche, input.snippet) > 0;
    items.push({ criterion: "niche", value: clip(niche), matched: nicheLevel > 0 });
  }

  // country
  let countryHit: string | null = null;
  for (const c of criteria.countries) {
    if (textNamesCountry(all, c) || hostHasCountrySuffix(input.host, c)) {
      countryHit = c.toUpperCase();
      break;
    }
  }
  const countryInQuote = criteria.countries.some((c) => textNamesCountry(input.snippet, c));
  items.push({ criterion: "country", value: clip(countryHit ?? criteria.countries.join(", ")), matched: countryHit !== null });

  // buying signals (chosen for this run): one criterion each, matched when the title or the snippet carries a signal term. Never a filter.
  const signals = normalizeSignals(input.signals);
  let signalMatches = 0;
  for (const sig of signals) {
    const hit = textShowsSignal(sig, all);
    if (hit) signalMatches++;
    items.push({ criterion: "signal", value: sig, matched: hit });
  }

  // size: only with a stated range and a stated number
  const { employees_min: min, employees_max: max } = criteria;
  if (min !== undefined && max !== undefined) {
    const stated = parseEmployees(input.snippet);
    if (stated) items.push({ criterion: "size", value: `${min} to ${max} employees`, matched: stated.low >= min && stated.high <= max });
  }

  const matched = items.filter((i) => i.matched).length;
  const checked = items.length;
  return {
    fit: items,
    matched_count: matched,
    checked_count: checked,
    fit_score: Math.round((matched / checked) * 100) / 100,
    country: detectCountry(all, input.host, criteria.countries),
    quote_shows_criterion: industryInQuote || nicheInQuote || countryInQuote,
    niche_level: nicheLevel,
    signal_matches: signalMatches,
  };
}

export interface Rankable {
  fit_score: number;
  matched_count: number;
  /** Optional: 2 whole niche phrase, 1 some niche words, 0 none (or no niche). */
  niche_level?: number;
  /** Optional: how many chosen buying signals matched. */
  signal_matches?: number;
}

/**
 * Stable rank: niche level desc (a niche match ranks above an industry-only match; all 0 without a niche), score desc, matched count desc,
 * then input order (the provider's order). Returns at most SHORTLIST_SIZE, with `rank` 1.. added.
 */
export function compareRank(a: Rankable, b: Rankable): number {
  return (b.niche_level ?? 0) - (a.niche_level ?? 0) || (b.signal_matches ?? 0) - (a.signal_matches ?? 0) || b.fit_score - a.fit_score || b.matched_count - a.matched_count;
}

/** All candidates in rank order (no cap, no rank number). Stable: ties keep the provider's order. */
export function sortCandidates<T extends Rankable>(list: T[]): T[] {
  return list
    .map((c, order) => ({ c, order }))
    .sort((a, b) => compareRank(a.c, b.c) || a.order - b.order)
    .map(({ c }) => c);
}

export function rankCandidates<T extends Rankable>(list: T[], cap: number = SHORTLIST_SIZE): Array<T & { rank: number }> {
  return sortCandidates(list)
    .slice(0, Math.min(cap, SHORTLIST_SIZE))
    .map((c, i) => ({ ...c, rank: i + 1 }));
}
