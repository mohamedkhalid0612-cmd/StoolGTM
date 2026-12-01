/**
 * The searches of the mentions step (CR-008 Phase 1, decision 3). Pure. At most MENTION_SEARCHES_PER_COMPANY per company:
 *  (a) social pages:   `"<name>" <domain>`            restricted to the social hosts with includeDomains;
 *  (b) news and press: `"<name>" <domain> news press`  (social hosts are not excluded by the engine: a social result is classified like any other);
 *  (c) only when (a) and (b) kept nothing: `"<name>" <country name>`.
 * Never `OR`, never `site:`, never a minus operator: the company name is cleaned first, so a name cannot add an operator to the query.
 */
import { MENTION_RESULTS_PER_SEARCH, PLATFORM_HOSTS } from "../../contracts/mentions";
import type { DiscoveryQuery } from "../../contracts/discovery";
import { countryName } from "../discovery/countries";
import { companyDomainOf } from "../discovery/filter";
import { cleanText } from "../discovery/text";

export type MentionStep = "social" | "news" | "country";

export interface PlannedSearch {
  step: MentionStep;
  query: DiscoveryQuery;
  includeDomains?: string[];
  limit: number;
}

/** Every social host, for includeDomains of search (a). */
export const SOCIAL_SEARCH_HOSTS: string[] = Object.values(PLATFORM_HOSTS).flat();

const NAME_MAX = 100;
const OPERATOR_WORDS = new Set(["or", "and", "not", "near", "around", "site", "intitle", "inurl", "intext", "filetype", "inanchor", "allintitle", "allinurl", "cache", "related", "define"]);
const NAME_CHARS = /[^\p{L}\p{N}\s&'.]/gu;

/** The company name as it may appear in a query: letters, digits, spaces, & ' . only; no quote, colon, minus or operator word; at most 100 characters. */
export function queryName(name: string): string {
  const words = cleanText(name ?? "")
    .replace(NAME_CHARS, " ")
    .split(" ")
    .map((w) => w.trim())
    .filter((w) => w.length > 0 && !OPERATOR_WORDS.has(w.toLowerCase()));
  return words.join(" ").slice(0, NAME_MAX).trim();
}

/** ISO code for the provider's `country` field: the company's own when it is a two-letter code, else "US" (the provider default). */
export function searchCountry(country: string | null | undefined): string {
  const c = (country ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) ? c : "US";
}

function make(step: MentionStep, text: string, country: string | null | undefined, includeDomains?: string[]): PlannedSearch {
  const q: DiscoveryQuery = { text: text.slice(0, 300), industry: "mentions", country: searchCountry(country) };
  return { step, query: q, ...(includeDomains ? { includeDomains } : {}), limit: MENTION_RESULTS_PER_SEARCH };
}

/** Search (a), or null when there is neither a usable name nor a domain to search for. */
export function socialQuery(company: { name: string; domain: string; country?: string | null }): PlannedSearch | null {
  const name = queryName(company.name);
  const domain = companyDomainOf(company.domain) ?? "";
  if (name.length < 3 && !domain) return null;
  const text = [name.length >= 3 ? `"${name}"` : "", domain].filter(Boolean).join(" ");
  return make("social", text, company.country, SOCIAL_SEARCH_HOSTS);
}

/** Search (b). */
export function newsQuery(company: { name: string; domain: string; country?: string | null }): PlannedSearch | null {
  const name = queryName(company.name);
  const domain = companyDomainOf(company.domain) ?? "";
  if (name.length < 3 && !domain) return null;
  const text = [name.length >= 3 ? `"${name}"` : "", domain, "news press"].filter(Boolean).join(" ");
  return make("news", text, company.country, undefined);
}

/** Search (c): needs a name and a country we can name in full ("MY" is Malaysia, never "MY"). Null otherwise. */
export function countryQuery(company: { name: string; country?: string | null }): PlannedSearch | null {
  const name = queryName(company.name);
  const code = (company.country ?? "").trim().toUpperCase();
  if (name.length < 3 || !/^[A-Z]{2}$/.test(code)) return null;
  const full = countryName(code);
  if (full === code) return null;
  return make("country", `"${name}" ${full}`, code, undefined);
}
