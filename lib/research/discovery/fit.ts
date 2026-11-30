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
import { cleanText, hasWord, industryWords, tokenSet } from "./text";

export interface FitInput {
  title: string;
  snippet: string; // the quote
  host: string;
  criteria: Pick<IcpInput, "industries" | "countries" | "employees_min" | "employees_max">;
}

export interface FitResult {
  fit: FitItem[];
  matched_count: number;
  checked_count: number;
  fit_score: number;
  country: string | null;
  /** True when the QUOTE itself (not only the title or the domain) contains an industry word or a country name or code (the provenance rule, decision 7). */
  quote_shows_criterion: boolean;
}

const NUM = "(\\d{1,3}(?:,\\d{3})+|\\d+)";
/** "1,200 employees", "250+ staff", "about 40 people" */
const SIZE_SINGLE = new RegExp(`${NUM}\\s*\\+?\\s*(?:full[- ]time\\s+)?(?:employees|staff|team members|people)\\b`, "i");
/** "50-200 employees", "50 to 200 staff", "50–200 people" */
const SIZE_RANGE = new RegExp(`${NUM}\\s*(?:-|–|—|to)\\s*${NUM}\\s*(?:full[- ]time\\s+)?(?:employees|staff|team members|people)\\b`, "i");

const toNumber = (s: string): number => Number(s.replace(/,/g, ""));

/** The employee count a snippet states: a single number, or a range as [low, high]; null when it states none. */
export function parseEmployees(text: string): { low: number; high: number } | null {
  const t = cleanText(text);
  const r = SIZE_RANGE.exec(t);
  if (r) {
    const a = toNumber(r[1]);
    const b = toNumber(r[2]);
    return a > 0 && b >= a ? { low: a, high: b } : null; // a malformed range states no size
  }
  const s = SIZE_SINGLE.exec(t);
  if (s) {
    const n = toNumber(s[1]);
    if (n > 0) return { low: n, high: n };
  }
  return null;
}

const clip = (s: string): string => (s.length > 100 ? s.slice(0, 100) : s);

export function evaluateFit(input: FitInput): FitResult {
  const { criteria } = input;
  const all = `${input.title} ${input.snippet}`;
  const allTokens = tokenSet(all);
  const quoteTokens = tokenSet(input.snippet);
  const items: FitItem[] = [];

  // industry
  let industryHit: string | null = null;
  let industryInQuote = false;
  for (const ind of criteria.industries) {
    const words = industryWords(ind);
    if (words.some((w) => hasWord(allTokens, w))) {
      industryHit = ind;
      industryInQuote = words.some((w) => hasWord(quoteTokens, w));
      break;
    }
  }
  items.push({ criterion: "industry", value: clip(industryHit ?? criteria.industries.join(", ")), matched: industryHit !== null });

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
    quote_shows_criterion: industryInQuote || countryInQuote,
  };
}

export interface Rankable {
  fit_score: number;
  matched_count: number;
}

/** Stable rank: score desc, matched count desc, then input order (the provider's order). Returns at most SHORTLIST_SIZE, with `rank` 1.. added. */
export function rankCandidates<T extends Rankable>(list: T[], cap: number = SHORTLIST_SIZE): Array<T & { rank: number }> {
  return list
    .map((c, order) => ({ c, order }))
    .sort((a, b) => b.c.fit_score - a.c.fit_score || b.c.matched_count - a.c.matched_count || a.order - b.order)
    .slice(0, Math.min(cap, SHORTLIST_SIZE))
    .map(({ c }, i) => ({ ...c, rank: i + 1 }));
}
