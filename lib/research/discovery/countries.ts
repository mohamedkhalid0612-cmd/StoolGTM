/**
 * Fixed country table for discovery: name used in a query, names that count as a match in a snippet, and the country's domain suffix.
 * A code that is not in the table is used as-is in the query and matches only as an upper-case whole word and by its ccTLD.
 */
import { hasPhrase } from "./text";

interface CountryInfo {
  name: string;
  aliases: string[];
  tld: string;
}

export const COUNTRIES: Record<string, CountryInfo> = {
  GB: { name: "United Kingdom", aliases: ["UK", "Great Britain", "Britain", "England", "Scotland", "Wales", "Northern Ireland"], tld: "uk" },
  US: { name: "United States", aliases: ["USA", "United States of America", "America"], tld: "us" },
  DE: { name: "Germany", aliases: ["Deutschland"], tld: "de" },
  FR: { name: "France", aliases: [], tld: "fr" },
  ES: { name: "Spain", aliases: ["Espana"], tld: "es" },
  IT: { name: "Italy", aliases: ["Italia"], tld: "it" },
  NL: { name: "Netherlands", aliases: ["Holland", "The Netherlands"], tld: "nl" },
  IE: { name: "Ireland", aliases: ["Republic of Ireland"], tld: "ie" },
  CA: { name: "Canada", aliases: [], tld: "ca" },
  AU: { name: "Australia", aliases: [], tld: "au" },
  NZ: { name: "New Zealand", aliases: [], tld: "nz" },
  SE: { name: "Sweden", aliases: [], tld: "se" },
  NO: { name: "Norway", aliases: [], tld: "no" },
  DK: { name: "Denmark", aliases: [], tld: "dk" },
  FI: { name: "Finland", aliases: [], tld: "fi" },
  BE: { name: "Belgium", aliases: [], tld: "be" },
  CH: { name: "Switzerland", aliases: [], tld: "ch" },
  AT: { name: "Austria", aliases: [], tld: "at" },
  PT: { name: "Portugal", aliases: [], tld: "pt" },
  PL: { name: "Poland", aliases: [], tld: "pl" },
  IN: { name: "India", aliases: [], tld: "in" },
  SG: { name: "Singapore", aliases: [], tld: "sg" },
  AE: { name: "United Arab Emirates", aliases: ["UAE"], tld: "ae" },
  ZA: { name: "South Africa", aliases: [], tld: "za" },
  JP: { name: "Japan", aliases: [], tld: "jp" },
};

/** Two-letter codes that are also ordinary English words or units: never matched as a bare code in a snippet. */
const AMBIGUOUS_CODES = new Set(["US", "IT", "IN", "BE", "NO", "DE", "AT", "ME", "SO", "TO", "OR", "AS", "IS", "ID", "GB", "MY", "AM", "AN", "DO", "GO", "HE", "PL", "CA", "NL"]);

const UPPER_TOKEN = /\b[A-Z]{2}\b/g;

export function countryName(code: string): string {
  return COUNTRIES[code.toUpperCase()]?.name ?? code.toUpperCase();
}

export function countrySuffix(code: string): string {
  const c = code.toUpperCase();
  return COUNTRIES[c]?.tld ?? c.toLowerCase();
}

/** True when the host is on the country's domain suffix (acme.co.uk, acme.de). */
export function hostHasCountrySuffix(host: string, code: string): boolean {
  return host.toLowerCase().endsWith(`.${countrySuffix(code)}`);
}

/** True when the text names the country: its name or an alias as whole words, or (for codes that are not ordinary words) the code in upper case. */
export function textNamesCountry(text: string, code: string): boolean {
  const c = code.toUpperCase();
  const info = COUNTRIES[c];
  if (info && [info.name, ...info.aliases].some((n) => hasPhrase(text, n))) return true;
  if (AMBIGUOUS_CODES.has(c)) return false;
  const tokens: string[] = text.match(UPPER_TOKEN) ?? [];
  return tokens.includes(c);
}

/** Which country a result points to: the first ICP country that matches, else any table country the text or domain shows, else null. */
export function detectCountry(text: string, host: string, preferred: string[]): string | null {
  const shows = (code: string): boolean => textNamesCountry(text, code) || hostHasCountrySuffix(host, code);
  for (const c of preferred) if (shows(c)) return c.toUpperCase();
  for (const c of Object.keys(COUNTRIES)) if (shows(c)) return c;
  return null;
}
