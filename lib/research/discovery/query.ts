/**
 * Query building (decision 5). Pure. Built ONLY from the ICP's verified customer industries and countries: no free text, no exclusions,
 * no personal data. One industry x one country per query, at most MAX_QUERIES_PER_RUN, round robin so every industry and every country
 * appears before any repeats.
 */
import { MAX_QUERIES_PER_RUN, type DiscoveryQuery } from "../../contracts/discovery";
import type { IcpInput } from "../../contracts/icp";
import { countryName, normalizeCountryCodes } from "./countries";
import type { IcpSignal } from "../../contracts/icp";
import { signalQueryPhrase } from "./signals";
import { cleanText, industryWords, normalizeText, stemmedTokens } from "./text";

/** Letters, digits, spaces and a few harmless marks survive; quotes, colons and other search operators become spaces. */
const UNSAFE_QUERY_CHARS = /[^\p{L}\p{N} &'./,()-]+/gu;

/** A word that starts with "-" is a search operator ("-filetype", "-site"): the hyphens in front of every word are removed. */
const LEADING_HYPHENS = /^-+/;

export function sanitizeQueryPart(s: string): string {
  const words = cleanText(s.replace(UNSAFE_QUERY_CHARS, " "))
    .split(" ")
    .map((w) => w.replace(LEADING_HYPHENS, ""))
    .filter(Boolean);
  return words.join(" ").slice(0, 100).trim();
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The words that start a query. Without a niche: the industry. With a niche (the owner's one chosen focus): the niche, plus the industry only
 * when the niche does not already carry one of the industry's words ("cosmetic dentistry clinics" already says "dental", so no industry is added).
 */
function subjectOf(industry: string, niche: string): string {
  // Live check 2026-11-30: with the niche "B2B software companies" and the broad industry "Startups", "<niche> <industry>" muddled the search. The niche is the
  // owner's chosen, narrower focus, so with a niche the query is the niche alone; the industry is only the fallback (and the fit still counts it).
  return (niche || industry).slice(0, 200);
}

/** Words that make "book a demo" the natural company-site phrase (software and tech companies). */
const SOFTWARE_WORDS = new Set(["software", "saas", "platform", "app", "apps", "tech", "technology", "ai", "analytics", "cloud", "fintech", "startup", "startups", "it", "digital", "data", "cyber", "cybersecurity", "automation", "api"]);
/** Words that make "our story" the natural phrase (shops and consumer brands). */
const CONSUMER_WORDS = new Set(["shop", "shops", "store", "stores", "retail", "retailer", "restaurant", "restaurants", "cafe", "cafes", "food", "fashion", "beauty", "bakery", "bakeries", "clothing", "jewellery", "jewelry", "furniture", "boutique", "brand", "brands", "gifts", "coffee"]);

/**
 * The company-site phrase for the query at this position. A topic query ("startups in Malaysia") returns articles and lists FOR the topic;
 * text written like a company's own pages returns company websites. Three phrasings rotate across the up to four queries, chosen only by
 * position and by the words of the subject (deterministic): about/contact, then demo or story or services, then team/get in touch.
 * Never "hiring", "careers", "jobs" or "vacancies": those attract job boards.
 */
export function companySitePhrase(subject: string, position: number): string {
  const words = new Set(normalizeText(subject).split(" "));
  const special = [...words].some((w) => SOFTWARE_WORDS.has(w)) ? '"book a demo"' : [...words].some((w) => CONSUMER_WORDS.has(w)) ? '"our story"' : '"our services"';
  return [' "about us" "contact us"', ` ${special}`, ' "our team" "get in touch"'][position % 3].trim();
}

export function buildQueries(criteria: Pick<IcpInput, "industries" | "countries"> & { niche?: string }, options: { signals?: IcpSignal[] } = {}): DiscoveryQuery[] {
  const niche = sanitizeQueryPart(criteria.niche ?? "");
  // Buying signals only RANK results (fit.ts). A live check showed that `"new location" OR "now open"` in the query made the engine answer with search-result pages
  // and unrelated news, so no signal wording goes into any query.
  void options;
  const signalPhrase = "";
  const seenIndustry = new Set<string>();
  const industries: Array<{ clean: string }> = [];
  for (const i of criteria.industries) {
    const clean = sanitizeQueryPart(i);
    const key = clean.toLowerCase();
    if (clean.length > 0 && !seenIndustry.has(key)) {
      seenIndustry.add(key);
      industries.push({ clean });
    }
  }
  const countries = normalizeCountryCodes(criteria.countries); // "UK" is sent to the provider as GB
  const nI = industries.length;
  const nC = countries.length;
  if (nI === 0 || nC === 0) return [];

  const want = Math.min(MAX_QUERIES_PER_RUN, nI * nC);
  const block = (nI * nC) / gcd(nI, nC); // lcm: after one block the country shifts by one, so new pairs appear
  const seen = new Set<string>();
  const seenText = new Set<string>(); // with a niche two industries can give the same search: it is asked once
  const out: DiscoveryQuery[] = [];
  for (let i = 0; out.length < want && i < nI * nC * 2; i++) {
    const ind = industries[i % nI];
    const country = countries[(i + Math.floor(i / block)) % nC];
    const key = `${i % nI}|${country}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const subject = subjectOf(ind.clean, niche);
    const text = `${subject} company ${companySitePhrase(subject, out.length)} ${countryName(country)}${signalPhrase ? ` ${signalPhrase}` : ""}`.slice(0, 300);
    const textKey = `${text.toLowerCase()}|${country}`;
    if (seenText.has(textKey)) continue;
    seenText.add(textKey);
    out.push({ text, industry: ind.clean, country });
  }
  return out;
}
