/**
 * Homepage check (owner request 2026-12-01). A search snippet is too thin to show that a company fits, so the best HOMEPAGE_CHECKS_PER_RUN candidates
 * get their own homepage read once and the criteria are checked on that text too. Pure: the page text comes through an injected `PageReader`
 * (the backend builds the real one from the research fetch layer: robots.txt first, basic proxy, one request per second) and it never leaves this
 * module: only matches are kept, the text is never stored, returned or logged.
 *
 * The same stemmed whole-word rules as fit.ts: industry words, the niche (the whole phrase counts more), country (name, demonym, phone prefix in a
 * contact line, domain suffix), size (employee words only, never customer counts), the chosen buying signals.
 */
import type { FitItem } from "../../contracts/discovery";
import type { IcpInput, IcpSignal } from "../../contracts/icp";
import { hostHasCountrySuffix, textNamesCountry } from "./countries";
import { nicheLevelOf, parseEmployees } from "./fit";
import { normalizeSignals, textShowsSignal } from "./signals";
import { hasPhrase, industryMatcher, matchesIndustry } from "./text";

/** The most characters of a homepage that are looked at (the reader truncates too; runDiscovery truncates again). */
export const PAGE_TEXT_MAX = 20000;

export type PageSkipReason = "ROBOTS" | "BLOCKED" | "FAILED";
export type PageReadResult = { text: string } | { skipped: PageSkipReason };

/**
 * Reads the homepage of a company once. `url` is the company's homepage (origin and "/"). The text is the page as markdown, at most PAGE_TEXT_MAX
 * characters. ROBOTS = robots.txt disallows it, BLOCKED = a bot wall, login wall or a redirect to another site, FAILED = anything else.
 * A reader must not store or log the text, and must not throw (runDiscovery treats a throw as FAILED).
 */
export interface PageReader {
  read(url: string): Promise<PageReadResult>;
}

/** Words that name the people of a country, for the countries search is most likely to run in. */
const DEMONYMS: Record<string, string[]> = {
  GB: ["British", "English", "Scottish", "Welsh"], US: ["American"], DE: ["German"], FR: ["French"], ES: ["Spanish"], IT: ["Italian"], NL: ["Dutch"],
  IE: ["Irish"], CA: ["Canadian"], AU: ["Australian"], NZ: ["New Zealand"], SE: ["Swedish"], NO: ["Norwegian"], DK: ["Danish"], FI: ["Finnish"],
  BE: ["Belgian"], CH: ["Swiss"], AT: ["Austrian"], PT: ["Portuguese"], PL: ["Polish"], IN: ["Indian"], SG: ["Singaporean"], AE: ["Emirati"],
  ZA: ["South African"], JP: ["Japanese"], MY: ["Malaysian"], SA: ["Saudi"], QA: ["Qatari"], KW: ["Kuwaiti"], BH: ["Bahraini"], OM: ["Omani"],
  ID: ["Indonesian"], TH: ["Thai"], VN: ["Vietnamese"], PH: ["Filipino"], HK: ["Hong Kong"], CN: ["Chinese"], KR: ["Korean"], BR: ["Brazilian"],
  MX: ["Mexican"], NG: ["Nigerian"], KE: ["Kenyan"], EG: ["Egyptian"], TR: ["Turkish"], IL: ["Israeli"], PK: ["Pakistani"], BD: ["Bangladeshi"], LK: ["Sri Lankan"],
};

/** International dialling prefixes. A prefix counts only as "+NN" followed by the number. */
const DIAL_CODES: Record<string, string> = {
  GB: "44", US: "1", CA: "1", DE: "49", FR: "33", ES: "34", IT: "39", NL: "31", IE: "353", AU: "61", NZ: "64", SE: "46", NO: "47", DK: "45", FI: "358",
  BE: "32", CH: "41", AT: "43", PT: "351", PL: "48", IN: "91", SG: "65", AE: "971", ZA: "27", JP: "81", MY: "60", SA: "966", QA: "974", KW: "965",
  BH: "973", OM: "968", ID: "62", TH: "66", VN: "84", PH: "63", HK: "852", CN: "86", KR: "82", BR: "55", MX: "52", NG: "234", KE: "254", EG: "20",
  TR: "90", IL: "972", PK: "92", BD: "880", LK: "94",
};

const PHONE_PATTERNS: Array<[string, RegExp]> = Object.entries(DIAL_CODES).map(([code, dial]) => [
  code,
  new RegExp(String.raw`(?:^|[^\d+])\+\s?${dial}${dial.length === 1 ? String.raw`[\s\-.(]+` : String.raw`[\s\-.(]*`}\d`),
]);

/** The dialling prefix of a country code, or null. */
export function dialCodeOf(code: string): string | null {
  return DIAL_CODES[code.toUpperCase()] ?? null;
}

/** "+91 98765 43210", "+971-4-123", "+60(3)1234", "+44 20 7946": the prefix then a separator or the first digit of the number. A one-digit prefix needs a separator. */
export function phonePrefixCountries(text: string): string[] {
  return PHONE_PATTERNS.filter(([, re]) => re.test(text)).map(([code]) => code);
}

function showsCountry(text: string, host: string, code: string): boolean {
  const c = code.toUpperCase();
  if (textNamesCountry(text, c) || hostHasCountrySuffix(host, c)) return true;
  if ((DEMONYMS[c] ?? []).some((d) => hasPhrase(text, d))) return true;
  return phonePrefixCountries(text).includes(c);
}

export interface HomepageCriteria {
  industries: readonly string[];
  countries: readonly string[];
  niche?: string;
  employees_min?: number;
  employees_max?: number;
}

/** What the homepage text showed. Only booleans and small values: no page text. */
export interface HomepageEvidence {
  industry: string | null;
  nicheLevel: number;
  country: string | null;
  /** "inside" the ICP range, "outside" it, or "absent" (no range in the ICP, or the page states no staff number). */
  size: "inside" | "outside" | "absent";
  signals: Partial<Record<IcpSignal, boolean>>;
}

export function evaluateHomepage(text: string, host: string, criteria: HomepageCriteria, signalsChosen?: readonly IcpSignal[]): HomepageEvidence {
  const t = (text ?? "").slice(0, PAGE_TEXT_MAX);
  const industry = criteria.industries.find((ind) => matchesIndustry(industryMatcher(ind), t)) ?? null;
  const niche = (criteria.niche ?? "").trim();
  const nicheLevel = niche ? nicheLevelOf(niche, t) : 0;
  const country = criteria.countries.map((c) => c.toUpperCase()).find((c) => showsCountry(t, host, c)) ?? null;
  let size: HomepageEvidence["size"] = "absent";
  const { employees_min: min, employees_max: max } = criteria;
  if (min !== undefined && max !== undefined) {
    const stated = parseEmployees(t);
    if (stated) size = stated.low >= min && stated.high <= max ? "inside" : "outside";
  }
  const signals: HomepageEvidence["signals"] = {};
  for (const s of normalizeSignals(signalsChosen as string[] | undefined)) signals[s] = textShowsSignal(s, t);
  return { industry, nicheLevel, country, size, signals };
}

export interface MergedFit {
  fit: FitItem[];
  matched_count: number;
  checked_count: number;
  fit_score: number;
  niche_level: number;
  signal_matches: number;
  /** An ICP country the homepage showed that the snippet did not, else null (the caller keeps its own country then). */
  country: string | null;
}

const clip = (s: string): string => (s.length > 100 ? s.slice(0, 100) : s);

/**
 * Merge the snippet's fit with the homepage evidence, per criterion: a match seen in the snippet stays `via: "snippet"`; a match first seen on the
 * homepage is `via: "homepage"`. Size is added when only the homepage states a number. With no evidence (page not read) only the snippet counts.
 * Recomputes the counts and the score. Every matched item carries `via`.
 */
export function mergeFit(snippetFit: FitItem[], snippetNicheLevel: number, evidence: HomepageEvidence | null, criteria: HomepageCriteria): MergedFit {
  const items: FitItem[] = snippetFit.map((i) => ({ ...i }));
  let nicheLevel = snippetNicheLevel;
  let country: string | null = null;
  if (evidence) {
    for (const item of items) {
      if (item.criterion === "industry" && !item.matched && evidence.industry) Object.assign(item, { value: clip(evidence.industry), matched: true, via: "homepage" });
      else if (item.criterion === "niche" && !item.matched && evidence.nicheLevel > 0) {
        Object.assign(item, { matched: true, via: "homepage" });
        nicheLevel = Math.max(nicheLevel, evidence.nicheLevel);
      } else if (item.criterion === "niche" && item.matched) nicheLevel = Math.max(nicheLevel, evidence.nicheLevel);
      else if (item.criterion === "country" && !item.matched && evidence.country) {
        Object.assign(item, { value: evidence.country, matched: true, via: "homepage" });
        country = evidence.country;
      } else if (item.criterion === "signal" && !item.matched && evidence.signals[item.value as IcpSignal]) Object.assign(item, { matched: true, via: "homepage" });
      else if (item.criterion === "size" && !item.matched && evidence.size === "inside") Object.assign(item, { matched: true, via: "homepage" });
    }
    const { employees_min: min, employees_max: max } = criteria;
    if (min !== undefined && max !== undefined && !items.some((i) => i.criterion === "size") && evidence.size !== "absent") {
      items.push(evidence.size === "inside" ? { criterion: "size", value: `${min} to ${max} employees`, matched: true, via: "homepage" } : { criterion: "size", value: `${min} to ${max} employees`, matched: false });
    }
  }
  for (const item of items) if (item.matched && !item.via) item.via = "snippet";
  const matched = items.filter((i) => i.matched).length;
  const checked = items.length;
  return {
    fit: items,
    matched_count: matched,
    checked_count: checked,
    fit_score: Math.round((matched / checked) * 100) / 100,
    niche_level: nicheLevel,
    signal_matches: items.filter((i) => i.criterion === "signal" && i.matched).length,
    country,
  };
}
