/**
 * Company stage lookup (owner decision 2026-12-20). The ICP asks for startups, but many startups never state their funding round or founding year on
 * their own site, so research found no stage and the outreach gate failed them by default. This reads PUBLIC search snippets (title and description
 * only, no page is fetched) for a sentence that names the company together with a recent early funding round or a recent founding year.
 *
 * Rules, all fail-closed: no model reads the text (patterns only); the SAME sentence must name the company; a funding round counts only when the
 * snippet also names a year within the last 3 years, and never when a later round (Series B or above) is named; text that looks like an instruction
 * is ignored; an unknown stage stays unknown. The result is a short claim we write ourselves ("Founded in 2024", "Seed funding"), never the page text.
 */
import type { RawSearchResult } from "../contracts/discovery";
import type { DiscoveryQuery } from "../contracts/discovery";
import { COUNTRIES, textNamesCountry } from "./discovery/countries";
import { hasPhrase } from "./discovery/text";
import { queryName, searchCountry } from "./mentions/queries";
import { hasInjection } from "./injection";

export type StageEvidence = { field: "company_stage" | "founding_year"; claim: string; source_url: string };

const SENTENCE = /(?<=[.!?;])\s+|\s+[·|•–—]\s+/;
const ROUND = /\b(pre[- ]seed|seed|series a)\b/i;
const LATER_ROUND = /\bseries\s+[b-z]\b/i;
const RAISE = /\b(?:raised|raises|secured|secures|closed|closes|bagged|bags|announced|announces|received|lands?|landed)\b/i;
const FOUNDED = /\b(?:founded|incorporated|established|launched)(?: in)?\s+(20\d{2})\b/i;
const YEAR = /\b(20\d{2})\b/g;

/** The one search for this company. No operators and no social host, so it stays a plain query. */
export function stageQuery(company: { name: string; country?: string | null }): DiscoveryQuery | null {
  const name = queryName(company.name);
  if (name.length < 3) return null;
  return { text: `"${name}" startup funding raised seed "Series A" founded`.slice(0, 300), industry: "stage", country: searchCountry(company.country) };
}

/** A different company can share the name (a "NextOrbit" in Hyderabad is not the one in Dubai): refuse a result that names another country and not ours. */
function namesOtherCountry(text: string, country: string | null | undefined): boolean {
  const own = (country ?? "").toUpperCase();
  if (!own) return false;
  if (textNamesCountry(text, own)) return false;
  return Object.keys(COUNTRIES).some((code) => code !== own && textNamesCountry(text, code));
}

/** First sentence-level proof that this company is an early-stage startup, or null. `at` fixes "the last 3 years". */
export function extractStageEvidence(hits: readonly RawSearchResult[], company: { name: string; country?: string | null }, at: Date): StageEvidence | null {
  const year = at.getUTCFullYear();
  for (const hit of hits) {
    const text = `${hit.title ?? ""}. ${hit.snippet ?? ""}`;
    if (!hit.url || hasInjection(text) || namesOtherCountry(text, company.country)) continue;
    const years = [...text.matchAll(YEAR)].map((m) => Number(m[1])).filter((y) => y <= year);
    for (const sentence of text.split(SENTENCE)) {
      if (!hasPhrase(sentence, company.name)) continue;
      const founded = FOUNDED.exec(sentence);
      if (founded && Number(founded[1]) >= year - 3 && Number(founded[1]) <= year) {
        return { field: "founding_year", claim: `Founded in ${founded[1]}`, source_url: hit.url };
      }
      const round = ROUND.exec(sentence);
      if (round && RAISE.test(sentence) && !LATER_ROUND.test(text) && years.some((y) => y >= year - 3)) {
        return { field: "company_stage", claim: /pre/i.test(round[1]!) ? "Pre-seed funding" : /series/i.test(round[1]!) ? "Series A funding" : "Seed funding", source_url: hit.url };
      }
    }
  }
  return null;
}
