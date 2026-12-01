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
