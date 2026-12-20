/**
 * The name to use for a company when its stored name may be a page title (live check 2026-12-01: "B2B VAT Rules in the UAE: A Practical Guide for
 * Businesses" was stored for alaan.com, so the public-mentions search asked for that sentence and found nothing). Pure; no network.
 *
 * Rule: the brand of a site is the first meaningful label of its domain ("alaan.com" -> "Alaan", "bthrust.com.my" -> "Bthrust", "in.sharp" -> "Sharp").
 * A stored name is kept when it is short and looks like a name; it is replaced by the brand when it looks like a title or sentence (many words, a
 * colon or question mark, article words such as "guide", "rules", "how to", "best", "privacy policy", "job board") and does not itself contain the brand.
 */
const PREFIX_LABELS = new Set(["www", "in", "uk", "us", "de", "my", "ae", "app", "web", "m"]);
const TITLE_WORDS = /\b(guide|guides|rules|how to|best|top|tips|privacy policy|terms|job board|jobs|open roles|where to start|why|what is|e-invoicing|reviews?|blog|news|checklist|vs)\b/i;

export function brandLabel(domain: string): string {
  const labels = domain.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  const label = labels.find((l, i) => !(i < labels.length - 1 && PREFIX_LABELS.has(l)) ) ?? labels[0] ?? domain;
  const words = label.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : domain;
}

const compact = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** True when the text carries the domain's brand (spaces and punctuation ignored). */
export function containsBrand(text: string, domain: string): boolean {
  const b = compact(brandLabel(domain));
  return b.length >= 3 && compact(text).includes(b);
}

/** True when a stored name looks like a page title or sentence rather than a company name. */
export function looksLikeTitle(name: string, domain: string): boolean {
  if (containsBrand(name, domain)) return false;
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.length > 5 || name.length > 50 || /[:?]/.test(name) || TITLE_WORDS.test(name) || words.length === 0;
}

/** The company name to use: the stored name, or the brand of its domain when the stored name looks like a title. */
export function companyNameFor(name: string, domain: string): string {
  const n = name.trim();
  return n && !looksLikeTitle(n, domain) ? n : brandLabel(domain);
}

/** The longest company name taken from a page, in characters (a name is short; anything longer is not one). */
const SPOKEN_NAME_MAX = 60;

/**
 * The name a company writes for ITSELF on its own pages (owner report 2026-12-20: the record said "A2bsoftware", the domain's brand, so the LinkedIn people search for it found nobody; the
 * company's pages say "A2B Software"). Pure; no network. Takes the verified text of the company's own pages and looks for one to three words in a row whose letters and digits, with spaces and
 * punctuation ignored, are exactly the domain's brand. The most frequent such wording wins; on a tie the one with more words, then the one that is not all lower case. null when no page says it.
 */
export function spokenBrandName(domain: string, texts: readonly string[]): string | null {
  const target = compact(brandLabel(domain));
  if (target.length < 3) return null;
  const counts = new Map<string, number>();
  for (const text of texts) {
    const words = text.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      for (let n = 1; n <= 3 && i + n <= words.length; n++) {
        const candidate = words.slice(i, i + n).join(" ");
        if (candidate.length <= SPOKEN_NAME_MAX && compact(candidate) === target) counts.set(candidate, (counts.get(candidate) ?? 0) + 1);
      }
    }
  }
  const ranked = [...counts.entries()].sort((a, b) =>
    b[1] - a[1] || b[0].split(" ").length - a[0].split(" ").length || Number(b[0] !== b[0].toLowerCase()) - Number(a[0] !== a[0].toLowerCase()));
  return ranked[0]?.[0] ?? null;
}

/**
 * The name to store instead of `current`, or null. Only a re-spelling of the SAME letters and digits is ever returned ("A2bsoftware" -> "A2B Software"): a name that differs in any letter is
 * never replaced, so research can never swap in another company's name.
 */
export function sameLettersRename(current: string, spoken: string): string | null {
  const next = spoken.trim();
  if (next === "" || next === current.trim() || next.length > SPOKEN_NAME_MAX) return null;
  return compact(current) === compact(next) ? next : null;
}
