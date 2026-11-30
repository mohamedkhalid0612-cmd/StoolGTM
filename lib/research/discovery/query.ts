/**
 * Query building (decision 5). Pure. Built ONLY from the ICP's verified customer industries and countries: no free text, no exclusions,
 * no personal data. One industry x one country per query, at most MAX_QUERIES_PER_RUN, round robin so every industry and every country
 * appears before any repeats.
 */
import { MAX_QUERIES_PER_RUN, type DiscoveryQuery } from "../../contracts/discovery";
import type { IcpInput } from "../../contracts/icp";
import { countryName } from "./countries";
import { cleanText } from "./text";

/** Letters, digits, spaces and a few harmless marks survive; quotes, colons and other search operators become spaces. */
const UNSAFE_QUERY_CHARS = /[^\p{L}\p{N} &'./,()-]+/gu;

export function sanitizeQueryPart(s: string): string {
  return cleanText(s.replace(UNSAFE_QUERY_CHARS, " ")).slice(0, 100).trim();
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export function buildQueries(criteria: Pick<IcpInput, "industries" | "countries">): DiscoveryQuery[] {
  const industries = criteria.industries.map((i) => ({ raw: i, clean: sanitizeQueryPart(i) })).filter((i) => i.clean.length > 0);
  const seenCountry = new Set<string>();
  const countries: string[] = [];
  for (const c of criteria.countries) {
    const code = c.trim().toUpperCase();
    if (code.length === 2 && !seenCountry.has(code)) {
      seenCountry.add(code);
      countries.push(code);
    }
  }
  const nI = industries.length;
  const nC = countries.length;
  if (nI === 0 || nC === 0) return [];

  const want = Math.min(MAX_QUERIES_PER_RUN, nI * nC);
  const block = (nI * nC) / gcd(nI, nC); // lcm: after one block the country shifts by one, so new pairs appear
  const seen = new Set<string>();
  const out: DiscoveryQuery[] = [];
  for (let i = 0; out.length < want && i < nI * nC * 2; i++) {
    const ind = industries[i % nI];
    const country = countries[(i + Math.floor(i / block)) % nC];
    const key = `${i % nI}|${country}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text: `${ind.clean} companies in ${countryName(country)}`.slice(0, 300), industry: ind.clean, country });
  }
  return out;
}
