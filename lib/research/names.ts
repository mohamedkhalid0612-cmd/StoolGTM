/**
 * Company-name check (AC18): the name in the user's file against the name a verified page states for the company.
 * Pure, portable. Never decides which name is right: a mismatch makes BOTH sides CONFLICTING and the company needs a reviewer.
 */
import type { Finding } from "../contracts/research";

const LEGAL_WORDS = new Set(["ltd", "limited", "llp", "plc", "inc", "incorporated", "gmbh", "ag", "llc", "co", "corp", "corporation", "company", "the", "and", "uk"]);

/** Lower-case words of a name without punctuation and legal-form words ("Pinecrest Logistics Ltd" -> pinecrest, logistics). */
export function nameWords(name: string): string[] {
  return (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !LEGAL_WORDS.has(w));
}

/** The file name matches a source when every word of it appears in the source text (so "Northwind Logistics Ltd" matches "Northwind Logistics"). */
export function nameAppearsIn(fileName: string, sourceText: string): boolean {
  const have = new Set(nameWords(sourceText));
  const want = nameWords(fileName);
  return want.length === 0 || want.every((w) => have.has(w));
}

/**
 * If a usable `company_name` finding names a different company than the file does, both become CONFLICTING:
 * the page fact keeps its source, and a "Name in your file" fact (no source, no snippet) is added next to it.
 * Returns the findings unchanged when nothing disagrees.
 */
export function markNameConflict(findings: Finding[], fileName: string, newId: () => string): Finding[] {
  const named = findings.filter((f) => f.field === "company_name" && (f.label === "VERIFIED_SOURCE" || f.label === "REGISTRY"));
  if (named.length === 0 || named.every((f) => nameAppearsIn(fileName, `${f.claim} ${f.snippet ?? ""}`))) return findings;
  const clash = new Set(named.filter((f) => !nameAppearsIn(fileName, `${f.claim} ${f.snippet ?? ""}`)).map((f) => f.id));
  const marked = findings.map((f) => (clash.has(f.id) ? { ...f, label: "CONFLICTING" as const } : f));
  const mine: Finding = { id: newId(), claim: `Name in your file: ${fileName}`.slice(0, 280), field: "company_name", label: "CONFLICTING" };
  return [...marked, mine];
}
