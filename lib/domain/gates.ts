/**
 * Gate checks for one company row (PRD v2.2 §17.6 step S4). Pure: the caller supplies a snapshot of the
 * organization's lists and companies; nothing here reads a database or the network.
 * The gates run in code, never in the AI, and the same way for every row.
 *
 * Order (first stop wins): duplicate -> suppression -> existing client -> hold (personal data, then region).
 * The duplicate check runs first because a domain that already exists in the organization can never get a second
 * record (database unique index); if the original is suppressed, the row is a duplicate of a suppressed company.
 */
import { emailDomain, EMAIL_REGEX } from "@/lib/contracts/email";
import type { CompanyStatus, EmailStatus, HoldReason, ImportRowResult } from "@/lib/contracts/status";
import type { RowFlag } from "@/lib/contracts/company";
import { nameTokens, namesAreSimilar } from "./normalize";

/** Markets whose rules the product has researched (PRD §14.2: UK, US, Germany). Any other country is held. */
// IN, AE and MY were added on 2026-11-30 at the owner's request (P-39): research reads company websites only, no personal data.
export const KNOWN_REGIONS: ReadonlySet<string> = new Set(["GB", "US", "DE", "IN", "AE", "MY"]);

/** `shop.marigold.example` -> [`shop.marigold.example`, `marigold.example`, `example`]. */
export function domainSuffixes(domain: string): string[] {
  const labels = domain.toLowerCase().split(".").filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < labels.length; i++) out.push(labels.slice(i).join("."));
  return out;
}

/** The list entry that `domain` equals or is a subdomain of (label boundary), else null. */
export function matchDomainList(domain: string, entries: ReadonlySet<string>): string | null {
  for (const s of domainSuffixes(domain)) if (entries.has(s)) return s;
  return null;
}

export const SOLE_TRADER_NOTE = /\bsole[\s-]*(trader|proprietor)s?\b/i;

export interface KnownCompany {
  id: string;
  name: string;
  domain: string;
  companyNumber: string | null;
}

/** Everything the gates need to know about the organization. Built once per import and kept up to date row by row. */
export class GateContext {
  readonly suppressedDomains: Set<string>;
  readonly suppressedEmails: Set<string>;
  readonly clientDomains: Set<string>;
  readonly freemail: Set<string>;
  private readonly byDomain = new Map<string, string>();
  private readonly byNumber = new Map<string, string>();
  private readonly names: { id: string; domain: string; tokens: string[] }[] = [];

  constructor(init: { suppressedDomains: Iterable<string>; suppressedEmails: Iterable<string>; clientDomains: Iterable<string>; freemail: Iterable<string>; companies: Iterable<KnownCompany> }) {
    this.suppressedDomains = new Set(init.suppressedDomains);
    this.suppressedEmails = new Set(init.suppressedEmails);
    this.clientDomains = new Set(init.clientDomains);
    this.freemail = new Set(init.freemail);
    for (const c of init.companies) this.addCompany(c);
  }

  addCompany(c: KnownCompany): void {
    this.byDomain.set(c.domain, c.id);
    if (c.companyNumber) this.byNumber.set(c.companyNumber, c.id);
    this.names.push({ id: c.id, domain: c.domain, tokens: nameTokens(c.name) });
  }

  idByDomain(domain: string): string | undefined {
    return this.byDomain.get(domain);
  }

  idByNumber(number: string): string | undefined {
    return this.byNumber.get(number);
  }

  /** First company with a similar name and a DIFFERENT domain (FR-DUP-4). */
  similarNameId(name: string, domain: string): string | undefined {
    const t = nameTokens(name);
    for (const n of this.names) if (n.domain !== domain && namesAreSimilar(t, n.tokens)) return n.id;
    return undefined;
  }
}

export interface GateInput {
  name: string;
  domain: string; // already normalized and valid
  country: string; // upper-case 2 letters
  companyNumber: string | null;
  notes: string | null;
  contactEmail: string | null; // trimmed, lower-case, or null
}

export interface GateDecision {
  result: Exclude<ImportRowResult, "REJECTED_INVALID">;
  /** Null when no company record is created (duplicates). */
  status: CompanyStatus | null;
  holdReason: HoldReason | null;
  reason?: string;
  /** DUPLICATE: the company this row repeats. */
  duplicateOfId?: string;
  possibleDuplicateOfId?: string;
  flags: RowFlag[];
  /** Status of the contact email for the contact record (null when there is no usable email). */
  emailStatus: EmailStatus | null;
}

/** Email facts independent of the company-level result (AC20, AC21). */
export function classifyEmail(email: string | null, companyDomain: string, freemail: ReadonlySet<string>): { status: EmailStatus | null; flags: RowFlag[] } {
  if (!email) return { status: null, flags: [] };
  if (!EMAIL_REGEX.test(email)) return { status: "INVALID_SYNTAX", flags: ["EMAIL_INVALID_SYNTAX"] };
  const d = emailDomain(email);
  if (d && freemail.has(d)) return { status: "FREEMAIL", flags: ["EMAIL_FREEMAIL"] };
  // Same organization website or one of its subdomains is fine; anything else is a mismatch (never "verified").
  if (d && d !== companyDomain && !d.endsWith(`.${companyDomain}`)) return { status: "DOMAIN_MISMATCH", flags: ["DOMAIN_MISMATCH"] };
  return { status: "UNCHECKED", flags: [] };
}

export function evaluateGates(input: GateInput, ctx: GateContext): GateDecision {
  const email = classifyEmail(input.contactEmail, input.domain, ctx.freemail);
  const flags: RowFlag[] = [...email.flags];
  const soleTrader = input.notes !== null && SOLE_TRADER_NOTE.test(input.notes);
  if (soleTrader) flags.push("SOLE_TRADER_NOTE");
  const base = { flags, emailStatus: email.status === "INVALID_SYNTAX" ? null : email.status };

  const dupDomain = ctx.idByDomain(input.domain);
  if (dupDomain) return { ...base, result: "DUPLICATE", status: null, holdReason: null, reason: `duplicate of ${input.domain}`, duplicateOfId: dupDomain };
  if (input.companyNumber) {
    const dupNumber = ctx.idByNumber(input.companyNumber);
    if (dupNumber) return { ...base, result: "DUPLICATE", status: null, holdReason: null, reason: `duplicate: company number ${input.companyNumber} already exists`, duplicateOfId: dupNumber };
  }

  const possible = ctx.similarNameId(input.name, input.domain);
  if (possible) flags.push("POSSIBLE_DUPLICATE");
  const withPossible = { ...base, possibleDuplicateOfId: possible };

  const sup = matchDomainList(input.domain, ctx.suppressedDomains);
  if (sup) return { ...withPossible, result: "SUPPRESSED", status: "SUPPRESSED", holdReason: null, reason: `domain matches suppression list entry ${sup}` };
  if (input.contactEmail) {
    if (ctx.suppressedEmails.has(input.contactEmail)) return { ...withPossible, result: "SUPPRESSED", status: "SUPPRESSED", holdReason: null, reason: "contact email is on the suppression list" };
    const ed = emailDomain(input.contactEmail);
    const edHit = ed ? matchDomainList(ed, ctx.suppressedDomains) : null;
    if (edHit) return { ...withPossible, result: "SUPPRESSED", status: "SUPPRESSED", holdReason: null, reason: `contact email domain matches suppression list entry ${edHit}` };
  }

  const client = matchDomainList(input.domain, ctx.clientDomains);
  if (client) return { ...withPossible, result: "BLOCKED_EXISTING_CLIENT", status: "BLOCKED_EXISTING_CLIENT", holdReason: null, reason: `domain matches existing client ${client}` };

  const personal: string[] = [];
  if (email.status === "FREEMAIL") personal.push("free-mail contact address");
  if (soleTrader) personal.push("sole-trader note");
  if (personal.length > 0) return { ...withPossible, result: "ON_HOLD", status: "ON_HOLD", holdReason: "PERSONAL_DATA_RISK", reason: `on hold: ${personal.join(" and ")}` };
  if (!KNOWN_REGIONS.has(input.country)) return { ...withPossible, result: "ON_HOLD", status: "ON_HOLD", holdReason: "REGION_RULES_UNKNOWN", reason: `on hold: rules for country ${input.country} are not researched yet` };

  return { ...withPossible, result: "ACCEPTED", status: "IMPORTED", holdReason: null };
}
