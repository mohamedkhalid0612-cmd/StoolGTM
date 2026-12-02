/**
 * Text helpers for discovery (pure). No model, no network. Matching works on normalized, stemmed tokens, never on regexes built from ICP text,
 * so an ICP value (free text) can never become a pattern (ERR-CO-035 safe).
 */

const NON_WORD = /[^\p{L}\p{N}]+/gu;
const COMBINING = /[̀-ͯ]/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const NON_LETTER = /[^\p{L}]+/u;

/** Lower case, accents removed, every run of non letters/digits becomes one space. */
export function normalizeText(s: string): string {
  return (s ?? "").normalize("NFKD").replace(COMBINING, "").toLowerCase().replace(NON_WORD, " ").trim();
}

/** Strip control characters and collapse whitespace. */
export function cleanText(s: string): string {
  return (s ?? "").replace(CONTROL, " ").replace(/\s+/g, " ").trim();
}

/** Derivational endings removed (longest first, repeatedly) when at least four letters remain: dentist/dentistry/dental -> dent, accounting/accountants -> account. */
const DERIVATIONAL = ["istry", "ancy", "ance", "ant", "ist", "ing", "er", "al"];

/** Small stemmer: plurals (ies, sses, xes, ches, shes, s) and the endings above. Enough for "stem-insensitive whole word". */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && (w.endsWith("sses") || w.endsWith("xes") || w.endsWith("ches") || w.endsWith("shes"))) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) w = w.slice(0, -1);
  for (let again = true; again; ) {
    again = false;
    for (const suf of DERIVATIONAL) {
      if (w.endsWith(suf) && w.length - suf.length >= 4) {
        w = w.slice(0, -suf.length);
        again = true;
        break;
      }
    }
  }
  return w;
}

/**
 * Plural-only stemming (companies/company, vacancies/vacancy, careers/career). No derivational endings, so "careers" never becomes "care".
 * Used where a word list must match whole words closely (buying signals).
 */
export function lightStem(word: string): string {
  const w = word;
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}

/** True when the phrase occurs in the text as whole words, plural-insensitive only (see lightStem). */
export function hasPhraseLight(text: string, phrase: string): boolean {
  const tokens = (t: string): string[] => normalizeText(t).split(" ").filter(Boolean).map(lightStem);
  const needle = tokens(phrase);
  const hay = tokens(text);
  if (needle.length === 0) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) {
    if (needle.every((n, j) => hay[i + j] === n)) return true;
  }
  return false;
}

/** Words that say nothing about an industry ("services", "management", "technology"), compared after stemming. */
const GENERIC = new Set([
  "and", "or", "of", "the", "a", "an", "for", "in", "to", "with", "service", "company", "business", "industry", "sector", "firm", "provider", "group",
  "solution", "other", "general", "management", "consult", "technology", "tech", "system",
]);

/** Head nouns that are too broad to match on their own in a multi-word industry ("Dental clinics": a veterinary clinic must not match on "clinic"). */
export const BROAD_HEADS: ReadonlySet<string> = new Set(["clinic", "agency", "shop", "store", "centre", "center", "practice", "office", "studio", "house", "hospital", "club", "school", "network", "lab", "laboratory"]);

/** All stemmed tokens of a text, in order. */
export function stemmedTokens(text: string): string[] {
  return normalizeText(text).split(" ").filter(Boolean).map(stem);
}

/** The significant, stemmed words of an industry value ("Dental clinics" -> ["dent", "clinic"]). Short or generic words are dropped (see industryMatcher). */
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

/**
 * How one ICP industry is matched against a text (decision 8, refined after the M4b audit):
 *  - one significant word: that word as a whole stemmed token;
 *  - several: at least TWO of the words, or the head noun (the last word) alone unless it is a broad noun (clinic, agency, shop ...);
 *  - no significant word (IT, AI, HR, "Business services"): the whole industry as a phrase; a one or two letter industry only as the same UPPER-CASE token.
 */
export interface IndustryMatcher {
  words: string[];
  phrase: string[];
  upperToken: string | null;
}

export function industryMatcher(industry: string): IndustryMatcher {
  const words = industryWords(industry);
  if (words.length > 0) return { words, phrase: [], upperToken: null };
  const tokens = stemmedTokens(industry);
  const raw = normalizeText(industry);
  if (tokens.length === 1 && raw.length <= 2) return { words: [], phrase: [], upperToken: raw.toUpperCase() };
  return { words: [], phrase: tokens, upperToken: null };
}

function containsSeq(hay: string[], needle: string[]): boolean {
  if (needle.length === 0) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) {
    if (needle.every((n, j) => hay[i + j] === n)) return true;
  }
  return false;
}

export function matchesIndustry(m: IndustryMatcher, text: string): boolean {
  if (m.upperToken) return (text ?? "").split(NON_LETTER).includes(m.upperToken);
  const tokens = stemmedTokens(text);
  if (m.words.length === 0) return containsSeq(tokens, m.phrase);
  const set = new Set(tokens);
  if (m.words.length === 1) return set.has(m.words[0]);
  const hits = m.words.filter((w) => set.has(w)).length;
  if (hits >= 2) return true;
  const head = m.words[m.words.length - 1];
  return hits === 1 && set.has(head) && !BROAD_HEADS.has(head);
}

/** The set of stemmed tokens of a text. */
export function tokenSet(text: string): Set<string> {
  return new Set(stemmedTokens(text));
}

/** True when the whole word (stem-insensitive) occurs in the token set. */
export function hasWord(tokens: Set<string>, word: string): boolean {
  return tokens.has(stem(normalizeText(word)));
}

/** True when the phrase (one or more whole words, stem-, accent- and case-insensitive) occurs in the text. Used for exclusions and country names. */
export function hasPhrase(text: string, phrase: string): boolean {
  return containsSeq(stemmedTokens(text), stemmedTokens(phrase));
}

/** The text with every occurrence of the phrase removed (token level). Used for negative contexts such as "New England". */
export function removePhrase(text: string, phrase: string): string {
  const needle = stemmedTokens(phrase);
  const plain = normalizeText(text).split(" ").filter(Boolean);
  const hay = plain.map(stem);
  if (needle.length === 0) return plain.join(" ");
  const out: string[] = [];
  for (let i = 0; i < hay.length; ) {
    if (i + needle.length <= hay.length && needle.every((n, j) => hay[i + j] === n)) i += needle.length;
    else out.push(plain[i++]);
  }
  return out.join(" ");
}

/** Share of upper-case letters among the letters of a text, 0 to 1 (an all-caps snippet gives 1). */
export function upperCaseShare(text: string): number {
  let letters = 0;
  let upper = 0;
  for (const ch of text ?? "") {
    if (ch.toLowerCase() !== ch.toUpperCase()) {
      letters++;
      if (ch === ch.toUpperCase()) upper++;
    }
  }
  return letters === 0 ? 0 : upper / letters;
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
