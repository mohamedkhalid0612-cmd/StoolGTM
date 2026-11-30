/**
 * Text helpers for discovery (pure). No model, no network. Matching works on normalized tokens, never on regexes built from ICP text,
 * so an ICP value (free text) can never become a pattern (ERR-CO-035 safe).
 */

const NON_WORD = /[^\p{L}\p{N}]+/gu;
const COMBINING = /[̀-ͯ]/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** Lower case, accents removed, every run of non letters/digits becomes one space. */
export function normalizeText(s: string): string {
  return (s ?? "").normalize("NFKD").replace(COMBINING, "").toLowerCase().replace(NON_WORD, " ").trim();
}

/** Strip control characters and collapse whitespace. */
export function cleanText(s: string): string {
  return (s ?? "").replace(CONTROL, " ").replace(/\s+/g, " ").trim();
}

/** Very small plural stemmer: clinics/clinic, companies/company, glasses/glass. Enough for "stem-insensitive whole word". */
export function stem(word: string): string {
  const w = word;
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith("sses")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  return w;
}

/** Words that say nothing about an industry ("services", "companies", "and"). */
const GENERIC = new Set(["and", "or", "of", "the", "a", "an", "for", "in", "to", "with", "service", "company", "business", "industry", "sector", "firm", "provider", "group", "solution", "other", "general"]);

/** The significant, stemmed words of an industry value ("Dental clinics" -> ["dental", "clinic"]). */
export function industryWords(industry: string): string[] {
  const out: string[] = [];
  for (const raw of normalizeText(industry).split(" ")) {
    if (raw.length < 3) continue;
    const s = stem(raw);
    if (GENERIC.has(s) || out.includes(s)) continue;
    out.push(s);
  }
  return out;
}

/** The set of stemmed tokens of a text. */
export function tokenSet(text: string): Set<string> {
  const set = new Set<string>();
  for (const t of normalizeText(text).split(" ")) if (t) set.add(stem(t));
  return set;
}

/** True when the whole word (stem-insensitive) occurs in the token set. */
export function hasWord(tokens: Set<string>, word: string): boolean {
  return tokens.has(stem(normalizeText(word)));
}

/** True when the phrase (one or more words, whole words, accent and case insensitive) occurs in the text. Used for exclusions and country names. */
export function hasPhrase(text: string, phrase: string): boolean {
  const p = normalizeText(phrase);
  if (!p) return false;
  return ` ${normalizeText(text)} `.includes(` ${p} `);
}

/** Trim to at most `max` characters at a word boundary; adds an ellipsis when it cut (the ellipsis counts toward the limit). */
export function trimAtWord(s: string, max: number): string {
  const t = cleanText(s);
  if (t.length <= max) return t;
  const room = max - 1;
  let cut = t.slice(0, room);
  const space = cut.lastIndexOf(" ");
  if (space > room * 0.5 && t[room] !== " ") cut = cut.slice(0, space);
  return `${cut.trimEnd()}…`;
}
