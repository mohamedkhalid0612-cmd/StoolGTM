/**
 * Domain normalization and checks (PRD v2.2 FR-RES-2, FR-RES-5, FR-IMP domain rules; §7.5 steps 4 and 6).
 * Pure functions on plain strings: no Node-only APIs, safe for Deno Edge Functions and for WS-BE import.
 *
 * Order matters: ALWAYS normalize first, then validate (`acme..example`, spaces and empty strings are
 * rejected AFTER normalization so that `HTTPS://WWW.Acme.Example:8080/About` is accepted).
 */
import { parse } from "tldts";

export type DomainInvalidReason = "EMPTY" | "INVALID_SYNTAX" | "IP_ADDRESS" | "NO_REGISTRABLE_DOMAIN";

export type DomainValidation =
  | { ok: true; domain: string; registrable: string }
  | { ok: false; reason: DomainInvalidReason; normalized: string };

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;
const LABEL_OK = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const TLD_OK = /^(xn--[a-z0-9-]{1,59}|[a-z]{2,63})$/;

/**
 * Normalize user/CSV input to a bare lower-case hostname: strips scheme, credentials, path/query/fragment,
 * port, a single leading `www.` and trailing dots; converts IDN (unicode) labels to punycode.
 * Does NOT validate; internal spaces and empty labels are kept so `validateDomain` can reject them.
 */
export function normalizeDomain(input: string): string {
  let s = (input ?? "").trim().toLowerCase();
  s = s.replace(SCHEME, "");
  s = s.replace(/^\/\//, "");
  const cut = s.search(/[/?#]/);
  if (cut >= 0) s = s.slice(0, cut);
  const at = s.lastIndexOf("@");
  if (at >= 0) s = s.slice(at + 1);
  s = s.replace(/:\d*$/, "");
  s = s.replace(/\.+$/, "");
  s = s.replace(/^www\./, "");
  if (/[^\x00-\x7f]/.test(s) && !/\s/.test(s)) {
    try {
      s = new URL(`http://${s}`).hostname; // WHATWG URL converts IDN labels to punycode
    } catch {
      /* leave as is; validation rejects it */
    }
  }
  return s;
}

/** Strict syntax validation of an already-normalized hostname. */
export function validateNormalizedDomain(normalized: string): DomainValidation {
  if (!normalized) return { ok: false, reason: "EMPTY", normalized };
  if (normalized.length > 253) return { ok: false, reason: "INVALID_SYNTAX", normalized };
  const info = parse(normalized);
  if (info.isIp) return { ok: false, reason: "IP_ADDRESS", normalized };
  const labels = normalized.split(".");
  if (labels.length < 2) return { ok: false, reason: "INVALID_SYNTAX", normalized };
  for (const l of labels) if (!LABEL_OK.test(l)) return { ok: false, reason: "INVALID_SYNTAX", normalized };
  if (!TLD_OK.test(labels[labels.length - 1])) return { ok: false, reason: "INVALID_SYNTAX", normalized };
  if (!info.domain) return { ok: false, reason: "NO_REGISTRABLE_DOMAIN", normalized };
  return { ok: true, domain: normalized, registrable: info.domain };
}

/** Normalize THEN validate. This is the function WS-BE (import, company create) should call. */
export function normalizeAndValidateDomain(input: string): DomainValidation {
  return validateNormalizedDomain(normalizeDomain(input));
}

/** Registrable domain (eTLD+1) of a host or URL; null when none (IP, public suffix, garbage). */
export function getRegistrableDomain(hostOrUrl: string): string | null {
  const host = hostOf(hostOrUrl);
  if (!host) return null;
  const info = parse(host);
  if (info.isIp) return null;
  return info.domain ?? null;
}

/** Lower-case hostname of a URL or bare host; null if unparseable. */
export function hostOf(hostOrUrl: string): string | null {
  const s = (hostOrUrl ?? "").trim();
  if (!s) return null;
  try {
    const u = new URL(SCHEME.test(s.toLowerCase()) ? s : `http://${s}`);
    return u.hostname.replace(/\.+$/, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

/** True when both hosts/URLs share the same registrable domain. */
export function isSameSite(a: string, b: string): boolean {
  const ra = getRegistrableDomain(a);
  const rb = getRegistrableDomain(b);
  return ra !== null && ra === rb;
}

/** `host` equals `parent` or is a subdomain of it (label boundary, so `notacme.example` does not match `acme.example`). */
export function isSameOrSubdomain(host: string, parent: string): boolean {
  const h = normalizeDomain(host);
  const p = normalizeDomain(parent);
  if (!h || !p) return false;
  return h === p || h.endsWith(`.${p}`);
}

export type RedirectCheck = { redirected: false } | { redirected: true; code: "DOMAIN_REDIRECT"; finalHost: string | null };

/** FR-RES-5: a final URL on a different registrable domain than the requested one is a DOMAIN_REDIRECT. */
export function checkRedirect(requestedUrl: string, finalUrl: string): RedirectCheck {
  if (isSameSite(requestedUrl, finalUrl)) return { redirected: false };
  return { redirected: true, code: "DOMAIN_REDIRECT", finalHost: hostOf(finalUrl) };
}
