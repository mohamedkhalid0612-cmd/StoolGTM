/**
 * Fixed country table for discovery: name used in a query, names that count as a match in a snippet, and the country's domain suffix.
 * A code that is not in the table is used as-is in the query and matches only as an upper-case whole word and by its ccTLD.
 */
import { hasPhrase, removePhrase, upperCaseShare } from "./text";

interface CountryInfo {
  name: string;
  aliases: string[];
  tld: string;
}

export const COUNTRIES: Record<string, CountryInfo> = {
  GB: { name: "United Kingdom", aliases: ["UK", "Great Britain", "Britain", "England", "Scotland", "Wales", "Northern Ireland"], tld: "uk" },
  US: { name: "United States", aliases: ["USA", "United States of America"], tld: "us" },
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
  // the most likely other markets (company search runs in these): a full name in the query, never a bare code
  MY: { name: "Malaysia", aliases: [], tld: "my" },
  SA: { name: "Saudi Arabia", aliases: [], tld: "sa" },
  QA: { name: "Qatar", aliases: [], tld: "qa" },
  KW: { name: "Kuwait", aliases: [], tld: "kw" },
  BH: { name: "Bahrain", aliases: [], tld: "bh" },
  OM: { name: "Oman", aliases: [], tld: "om" },
  ID: { name: "Indonesia", aliases: [], tld: "id" },
  TH: { name: "Thailand", aliases: [], tld: "th" },
  VN: { name: "Vietnam", aliases: [], tld: "vn" },
  PH: { name: "Philippines", aliases: [], tld: "ph" },
  HK: { name: "Hong Kong", aliases: [], tld: "hk" },
  CN: { name: "China", aliases: [], tld: "cn" },
  KR: { name: "South Korea", aliases: [], tld: "kr" },
  TW: { name: "Taiwan", aliases: [], tld: "tw" },
  BR: { name: "Brazil", aliases: [], tld: "br" },
  MX: { name: "Mexico", aliases: [], tld: "mx" },
  AR: { name: "Argentina", aliases: [], tld: "ar" },
  CL: { name: "Chile", aliases: [], tld: "cl" },
  CO: { name: "Colombia", aliases: [], tld: "co" },
  NG: { name: "Nigeria", aliases: [], tld: "ng" },
  KE: { name: "Kenya", aliases: [], tld: "ke" },
  EG: { name: "Egypt", aliases: [], tld: "eg" },
  TR: { name: "Turkey", aliases: [], tld: "tr" },
  IL: { name: "Israel", aliases: [], tld: "il" },
  UA: { name: "Ukraine", aliases: [], tld: "ua" },
  CZ: { name: "Czech Republic", aliases: [], tld: "cz" },
  RO: { name: "Romania", aliases: [], tld: "ro" },
  HU: { name: "Hungary", aliases: [], tld: "hu" },
  GR: { name: "Greece", aliases: [], tld: "gr" },
  LU: { name: "Luxembourg", aliases: [], tld: "lu" },
  BD: { name: "Bangladesh", aliases: [], tld: "bd" },
  PK: { name: "Pakistan", aliases: [], tld: "pk" },
  LK: { name: "Sri Lanka", aliases: [], tld: "lk" },
};

/** Two-letter codes that are also ordinary English words or units: never matched as a bare code in a snippet. */
const AMBIGUOUS_CODES = new Set(["US", "IT", "IN", "BE", "NO", "DE", "AT", "ME", "SO", "TO", "OR", "AS", "IS", "ID", "GB", "MY", "CO", "IL", "AM", "AN", "DO", "GO", "HE", "PL", "CA", "NL"]);

const UPPER_TOKEN = /\b[A-Z]{2}\b/g;

/** Phrases that contain a country name but name another place: removed from the text before that country's names are looked for. */
const NEGATIVE_CONTEXT: Record<string, string[]> = {
  GB: ["New England", "New South Wales", "New Britain"],
  IE: ["Northern Ireland"],
  NL: ["New Holland"],
};

/** A text that is mostly upper case ("OFFICES IN SE AND PT") says nothing about bare two-letter codes. */
const MOSTLY_UPPER = 0.5;

/** Normalizes ICP country codes: upper case, "UK" becomes "GB", duplicates removed, only two-letter codes kept. */
export function normalizeCountryCodes(codes: string[]): string[] {
  const out: string[] = [];
  for (const raw of codes) {
    let c = (raw ?? "").trim().toUpperCase();
    if (c === "UK") c = "GB";
    if (c.length === 2 && !out.includes(c)) out.push(c);
  }
  return out;
}

let displayNames: Intl.DisplayNames | null | undefined;

/** The English name of any ISO region code from the runtime's locale data, or null when it knows none ("ZZ", a code it does not have). */
export function intlCountryName(code: string): string | null {
  const c = code.toUpperCase();
  if (displayNames === undefined) {
    try {
      displayNames = new Intl.DisplayNames(["en"], { type: "region" });
    } catch {
      displayNames = null;
    }
  }
  try {
    const n = displayNames?.of(c);
    return n && n !== c && n !== "Unknown Region" ? n : null;
  } catch {
    return null;
  }
}

/** Full country name for a code: the table, then the runtime's region names, then the code itself. "MY" is Malaysia in a query, never "MY". */
export function countryName(code: string): string {
  const c = code.toUpperCase();
  return COUNTRIES[c]?.name ?? intlCountryName(c) ?? c;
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
  const names = info ? [info.name, ...info.aliases] : [intlCountryName(c)].filter((n): n is string => n !== null);
  if (names.length > 0) {
    let scan = text;
    for (const neg of NEGATIVE_CONTEXT[c] ?? []) scan = removePhrase(scan, neg);
    if (names.some((n) => hasPhrase(scan, n))) return true;
  }
  if (AMBIGUOUS_CODES.has(c) || upperCaseShare(text) > MOSTLY_UPPER) return false;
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
