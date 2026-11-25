/**
 * Narrowing of the automatic ICP (CR-005). PURE CODE, no AI, no network: the model proposes every candidate the website states
 * (each with a quote); this file counts how often the pages mention each candidate and keeps the few that matter most.
 * The ranking is reproducible: the same pages always give the same counts, and the counts are shown to the user.
 * Relative imports only (this folder also runs in Deno).
 */

export const ICP_TOP_INDUSTRIES = 3;
export const ICP_TOP_COUNTRIES = 3;

export interface Counted {
  /** How many times the pages mention the value: the lowest total among its key words (see countMentions). */
  mentions: number;
  /** On how many pages the value appears. */
  pages: number;
}

const STOP = new Set(["and", "the", "for", "with", "our", "your", "from", "that", "this", "are", "all", "any"]);

const norm = (s: string): string => s.toLowerCase().replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').replace(/\s+/g, " ");
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole-word occurrences of `phrase` in `text` (both already normalized). */
function occurrences(text: string, phrase: string): number {
  if (!phrase) return 0;
  const re = new RegExp(`(?<![a-z0-9])${escapeRe(phrase)}(?![a-z0-9])`, "g");
  return text.match(re)?.length ?? 0;
}

/** Words every company writes about itself; they say nothing about WHICH service or customer it is, so they must not decide the ranking. */
const GENERIC = new Set(["solutions", "solution", "services", "service", "products", "product", "custom", "digital", "business", "businesses", "software", "enterprise", "enterprises", "global", "modern", "quality", "premium", "customer", "customers", "client", "clients", "company", "companies", "team", "teams"]);

const keyWords = (name: string): string[] => {
  const all = (norm(name).match(/[a-z0-9]{2,}/g) ?? []).filter((w) => !STOP.has(w));
  const distinctive = all.filter((w) => !GENERIC.has(w));
  return distinctive.length > 0 ? distinctive : all;
};

/** True when a name is made only of generic words ("Enterprise solutions"): it can still be kept, but only when nothing more specific is stated. */
const onlyGeneric = (name: string): boolean => {
  const all = (norm(name).match(/[a-z0-9]{2,}/g) ?? []).filter((w) => !STOP.has(w));
  return all.length > 0 && all.every((w) => GENERIC.has(w));
};

/**
 * Mentions of a service or industry across the pages read: how often ALL of its key words appear on the site, counted as the
 * lowest total among its key words (so "SEO and content marketing" counts as often as its rarest key word is written, and a common word
 * like "AI" cannot inflate it). A one-word name is simply its own count. `pages` = pages where every key word appears.
 * Pure counting: the same pages always give the same numbers.
 */
export function countMentions(name: string, pageTexts: readonly string[]): Counted {
  const words = keyWords(name);
  if (words.length === 0) return { mentions: 0, pages: 0 };
  const texts = pageTexts.map(norm);
  const totals = words.map((w) => texts.reduce((sum, t) => sum + occurrences(t, w), 0));
  const mentions = onlyGeneric(name) ? 0 : Math.min(...totals);
  const pages = texts.filter((t) => words.every((w) => occurrences(t, w) > 0)).length;
  return { mentions, pages };
}

// ---------- countries ----------

const ALIASES: Record<string, string[]> = {
  GB: ["united kingdom", "uk", "u.k.", "britain", "great britain", "england", "scotland", "wales", "northern ireland"],
  US: ["united states", "united states of america", "usa", "u.s.", "u.s.a.", "america"],
  AE: ["united arab emirates", "uae", "u.a.e.", "dubai", "abu dhabi"],
  KR: ["south korea", "korea"],
  CZ: ["czech republic", "czechia"],
  NL: ["netherlands", "holland"],
};

/** Codes that Intl answers for but that are not countries (UK is a reserved alias of GB; EU, UN and the like are not countries). */
const NOT_COUNTRIES = new Set(["UK", "EU", "UN", "EZ", "AC", "CP", "DG", "EA", "IC", "TA", "XA", "XB"]);

let namesByCode: Map<string, string[]> | null = null;
let codeByName: Map<string, string> | null = null;

function buildCountryIndex(): void {
  namesByCode = new Map();
  codeByName = new Map();
  let display: Intl.DisplayNames | null = null;
  try {
    display = new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    display = null;
  }
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      if (NOT_COUNTRIES.has(code)) continue;
      let name: string | undefined;
      try {
        name = display?.of(code);
      } catch {
        name = undefined;
      }
      if (!name || name === code || /unknown region/i.test(name)) continue;
      const list = [norm(name), ...(ALIASES[code] ?? [])];
      namesByCode.set(code, [...new Set(list)]);
      for (const n of list) if (!codeByName.has(n)) codeByName.set(n, code);
    }
  }
}

/** Names this country is called on a website (English name plus common aliases). Empty when the code is unknown. */
export function countryNames(code: string): string[] {
  if (!namesByCode) buildCountryIndex();
  return namesByCode!.get(code.toUpperCase()) ?? [];
}

/** ISO 3166-1 alpha-2 code from a code or an English country name as written on a site; null when it is not a country. */
export function countryCodeFrom(input: string): string | null {
  if (!codeByName) buildCountryIndex();
  const t = input.trim();
  if (/^uk$/i.test(t)) return "GB"; // the common everyday code for the United Kingdom
  if (/^[A-Za-z]{2}$/.test(t) && namesByCode!.has(t.toUpperCase())) return t.toUpperCase();
  return codeByName!.get(norm(t)) ?? null;
}

/** Does this text name the country (by its name or a common alias, not by its two-letter code)? */
export function countryMentioned(text: string, code: string): boolean {
  const t = norm(text);
  return countryNames(code).some((n) => occurrences(t, n) > 0);
}

export function countCountryMentions(code: string, pageTexts: readonly string[]): Counted {
  const names = countryNames(code);
  let mentions = 0;
  let pages = 0;
  for (const raw of pageTexts) {
    const t = norm(raw);
    const n = names.reduce((sum, name) => sum + occurrences(t, name), 0);
    if (n > 0) {
      mentions += n;
      pages += 1;
    }
  }
  return { mentions, pages };
}

// ---------- ranking ----------

/** Most mentioned first; then on more pages; then the order the model listed them (the order of the site's text). */
export function rankByMentions<T extends Counted & { order: number }>(items: readonly T[], limit: number): T[] {
  return [...items].sort((a, b) => b.mentions - a.mentions || b.pages - a.pages || a.order - b.order).slice(0, limit);
}
