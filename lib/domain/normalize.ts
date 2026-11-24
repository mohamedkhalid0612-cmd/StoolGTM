/**
 * Normalization for imported company data (PRD v2.2 FR-DUP-1, FR-REC-3). Pure functions, no I/O.
 * Always normalize BEFORE validating, so `HTTPS://WWW.Acme.Example:8080/About` becomes `acme.example`.
 * Imported text is DATA: nothing here interprets it as an instruction (FR-IMP-7).
 */
import { normalizeAndValidateDomain } from "@/lib/research/domain";

export type DomainCheck = { ok: true; domain: string } | { ok: false; reason: string };

/** Short, safe echo of imported text inside a reason (reasons are capped at 300 characters by the contract). */
function echo(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57)}...` : t;
}

/** Canonical duplicate key (FR-DUP-1): lower-case; no scheme, `www.`, credentials, path, port or trailing dot. */
export function normalizeCompanyDomain(input: string): DomainCheck {
  const v = normalizeAndValidateDomain(input ?? "");
  if (v.ok) return { ok: true, domain: v.domain };
  switch (v.reason) {
    case "EMPTY":
      return { ok: false, reason: "domain missing" };
    case "IP_ADDRESS":
      return { ok: false, reason: "domain is an IP address; use the company's website name" };
    case "NO_REGISTRABLE_DOMAIN":
      return { ok: false, reason: `domain "${echo(input)}" is not a company website name` };
    default:
      return { ok: false, reason: `domain "${echo(input)}" is not valid` };
  }
}

export function normalizeEmail(input: string): string {
  return (input ?? "").trim().toLowerCase();
}

/** UK-style company number: letters and digits, spaces removed, upper-case. Null when blank or not plausible. */
export function normalizeCompanyNumber(input: string | undefined | null): { ok: true; value: string | null } | { ok: false } {
  const s = (input ?? "").replace(/\s+/g, "").toUpperCase();
  if (!s) return { ok: true, value: null };
  return /^[A-Z0-9]{6,10}$/.test(s) ? { ok: true, value: s } : { ok: false };
}

const LEGAL_WORDS = new Set([
  "ltd", "limited", "inc", "incorporated", "llc", "llp", "plc", "gmbh", "ag", "co", "company", "corp", "corporation", "sa", "srl", "bv", "nv", "oy", "ab", "as", "the", "and",
]);

/** Lower-case words of a company name without punctuation, accents and legal-form words (Ltd, GmbH, Inc ...). */
export function nameTokens(name: string): string[] {
  const words = (name ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);
  const core = words.filter((w) => !LEGAL_WORDS.has(w));
  return core.length > 0 ? core : words;
}

/**
 * FR-DUP-4: "Bluefin Freight" and "Bluefin Freight Group" are similar. Rule: the word sets are equal, or the
 * smaller set has at least two words and all of them appear in the larger set. Used only to FLAG, never to merge.
 */
export function namesAreSimilar(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) return false;
  const [small, large] = a.length <= b.length ? [a, b] : [b, a];
  const largeSet = new Set(large);
  const contained = small.every((w) => largeSet.has(w));
  if (!contained) return false;
  return small.length === large.length || small.length >= 2;
}
