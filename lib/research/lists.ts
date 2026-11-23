/**
 * Subdomain-aware matching for suppression and existing-client lists (FR-SUP-1, FR-RES-1).
 * Rule: a list entry `marigold.example` matches `marigold.example` AND `shop.marigold.example`,
 * but an entry `shop.marigold.example` does NOT match the parent `marigold.example`, and
 * `notmarigold.example` never matches (label boundary).
 * Safety: an entry that is a bare public suffix (e.g. `co.uk`) only matches exactly, never as a wildcard.
 */
import { getRegistrableDomain, isSameOrSubdomain, normalizeDomain } from "./domain";

/** Returns the matching list entry (normalized) or null. */
export function matchDomainList(domain: string, entries: readonly string[]): string | null {
  const host = normalizeDomain(domain);
  if (!host) return null;
  for (const raw of entries) {
    const entry = normalizeDomain(raw);
    if (!entry) continue;
    if (host === entry) return entry;
    if (getRegistrableDomain(entry) === null) continue; // public suffix / garbage: exact match only
    if (isSameOrSubdomain(host, entry)) return entry;
  }
  return null;
}

export const isSuppressedDomain = (domain: string, suppressed: readonly string[]): boolean =>
  matchDomainList(domain, suppressed) !== null;

export const isExistingClientDomain = (domain: string, clients: readonly string[]): boolean =>
  matchDomainList(domain, clients) !== null;
