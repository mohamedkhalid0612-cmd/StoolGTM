/**
 * Draft facts and builders (PRD v2.2 FR-DRF-1, FR-DRF-5, FR-APR-3, FR-APR-6; m5-kickoff.md decisions 2, 3, 7, 11, 12). PURE: no database, no network.
 *  - eligibility: which company states refuse a draft, and which findings the AI may be given;
 *  - the evidence SNAPSHOT a draft stores (findings are replaced when a company is researched again);
 *  - the DraftView, the queue and the history, built from stored rows;
 *  - the email copy, the LinkedIn copy and the CSV (formulas neutralised, company level only).
 * Draft text is untrusted data: it is only ever returned as text or written into a CSV cell, never made into HTML here, and never put into audit or logs.
 */
import {
  CITABLE_LABELS,
  DRAFT_CSV_COLUMNS,
  DRAFT_FOOTER_REMINDER,
  DRAFT_MAX_FACTS,
  DraftFact,
  OUTREACH_CLEARING_OUTCOMES,
  type ApprovedVia,
  type CompanyStatus,
  type DraftEvidence,
  type DraftFlag,
  type DraftHistoryItem,
  type DraftOfferContext,
  type DraftPersonaSummary,
  type DraftProposal,
  type DraftQueueItem,
  type DraftSegment,
  type DraftSequence,
  type DraftState,
  type DraftValidation,
  type DraftValidatorFact,
  type DraftView,
  type DraftWarning,
  type Finding,
  type FollowUpOf,
  type Offer,
  type Role,
} from "@/lib/contracts";
import { draftPermissions, NEWER_VERSION_MESSAGE } from "./draft-states";
import { effectiveLabel, type StoredFinding } from "./evidence";
import { isContactField } from "@/lib/research/contact-details";
import { hasInjection } from "@/lib/research/injection";
import { neutralizeCell, toSafeCsvCell } from "@/lib/security/csv";
import { factValue, markConflicts } from "@/lib/research/verify";

// ---------------------------------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------------------------------

/** One cited fact as the draft stores it: the contract's `DraftEvidence` plus the date the source gave, so an edit can re-check the freshness limit. */
export interface StoredDraftEvidence extends DraftEvidence {
  published_on?: string;
}

/** A draft as stored (`drafts` table). `requested_by` and the other user ids never leave the server. */
export interface DraftRow {
  id: string;
  company_id: string;
  version: number;
  /** CR-015 phase D: 1 for a first message, 2 for the follow-up. Versions count per company AND sequence. */
  sequence: DraftSequence;
  /** CR-015 phase D: the first message's draft when `sequence` is 2; null for a first message. Never changes. */
  parent_draft_id: string | null;
  /** CR-018 phase F4: the stored reply this draft answers when `sequence` is 3; null or absent otherwise. One answer per reply. Never changes. */
  reply_to_id?: string | null;
  subject: string | null;
  segments: DraftSegment[];
  validator_result: DraftValidation | null;
  evidence: StoredDraftEvidence[];
  state: DraftState;
  requested_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  /** CR-018: "autopilot" when the system approved this version; null for a person's approval (the view then says "person") and for a draft that is not approved. */
  approved_via?: ApprovedVia | null;
  consent_confirmed_by: string | null;
  consent_confirmed_at: string | null;
  rejection_reason: string | null;
  rejected_by: string | null;
  rejected_at: string | null;
  revoked_at: string | null;
  exported_at: string | null;
  created_at: string;
}

/** What the service decides when it saves a draft; the store adds the time. */
export interface NewDraft {
  id: string;
  company_id: string;
  version: number;
  sequence: DraftSequence;
  parent_draft_id: string | null;
  /** CR-018 phase F4: the reply an answer (sequence 3) is for; null or absent for a first message and a follow-up. */
  reply_to_id?: string | null;
  subject: string;
  segments: DraftSegment[];
  validator_result: DraftValidation;
  evidence: StoredDraftEvidence[];
  state: DraftState;
  /** The person who asked, or null when the Autopilot wrote it (CR-018). */
  requested_by: string | null;
}

/** The company facts a draft view needs. */
export interface DraftCompanyInfo {
  id: string;
  name: string;
  domain: string;
  country: string;
  status: CompanyStatus;
}

/** What the company's research says about its latest FINISHED run that saved findings. */
export interface DraftResearchSignal {
  /** When that run ended; a draft written before it was checked against older findings (RESEARCH_UPDATED). */
  endedAt: string | null;
  injectionFlagged: boolean;
}

const iso = (s: string): string => new Date(s).toISOString();

// ---------------------------------------------------------------------------------------------------------------------
// Eligibility (FR-DRF-1, FR-SUP-2, decision 2)
// ---------------------------------------------------------------------------------------------------------------------

export const NOT_RESEARCHED_MESSAGE = "Research this company first. A draft needs a researched company with verified facts.";
export const NOT_ENOUGH_FACTS_MESSAGE = "This company has fewer than 2 verified facts that can be cited, so there is not enough to write a draft.";

const COMPANY_REFUSAL: Partial<Record<CompanyStatus, string>> = {
  ON_HOLD: "This company is on hold. Release the hold before writing a draft.",
  SUPPRESSED: "This company is on your suppression list, so no draft can be written.",
  BLOCKED_EXISTING_CLIENT: "This company is an existing client, so no draft can be written.",
  DUPLICATE: "This company is a duplicate of another record, so no draft can be written.",
};

/** A plain reason when the company's status refuses a draft (anything but RESEARCHED), or null. */
export function companyRefusal(status: CompanyStatus): string | null {
  if (status === "RESEARCHED") return null;
  return COMPANY_REFUSAL[status] ?? NOT_RESEARCHED_MESSAGE;
}

/** True when the company's status stops an approval: a hold or a block (the draft may still be waiting in the queue). */
export const isCompanyBlocked = (status: CompanyStatus): boolean => status === "ON_HOLD" || status === "SUPPRESSED" || status === "BLOCKED_EXISTING_CLIENT" || status === "DUPLICATE";

export const APPROVE_BLOCKED_MESSAGE = "This company is on hold or blocked, so this draft cannot be approved. Release the hold first.";

/** Germany needs a ticked consent confirmation before Approve (F5, R13). */
export const isConsentRequired = (country: string): boolean => country.toUpperCase() === "DE";

export const CONSENT_REQUIRED_MESSAGE = "Prior consent must be confirmed before you approve a draft for a company in Germany.";

// ---------------------------------------------------------------------------------------------------------------------
// Findings to facts
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Every finding of the company with the label a reader should see: a conflict the reviewer resolved counts again (`effectiveLabel`), and
 * unresolved conflicts are marked. Used for the validator (which must see EVERY finding) and for the evidence snapshot.
 */
export function labelledFindings(rows: readonly StoredFinding[]): Finding[] {
  const effective: Finding[] = rows.map((r) => {
    const { resolution, ...f } = r;
    void resolution;
    return { ...f, label: effectiveLabel(r) };
  });
  return markConflicts(effective, factValue);
}

/**
 * The facts the validator checks a draft against. A contact detail (an email address or a phone number found on the site) is never a fact a draft may
 * cite, so it is given a label that cannot be cited: a draft that cites it fails V1.
 */
export function validatorFactsOf(findings: readonly Finding[], notCitable: ReadonlySet<string> = new Set()): DraftValidatorFact[] {
  return findings.map((f) => ({
    id: f.id,
    label: isContactField(f.field) || notCitable.has(f.id) ? "USER_SUPPLIED" : f.label,
    claim: f.claim,
    ...(f.snippet ? { snippet: f.snippet } : {}),
    ...(f.published_on ? { published_on: f.published_on } : {}),
  }));
}

/**
 * The ids of the findings whose quote (or claim) reads like an instruction to an AI: the injection scan of research (FR-RES-7) flags it (decision 18b).
 * Such a fact is NEVER given to the AI that writes a draft, so a web page cannot talk to it. It is data for the reviewer: the approval view still shows
 * the INJECTION_TEXT_DETECTED warning (AC22). The validator still knows these facts, and treats them as not citable.
 */
export function instructionLikeIds(findings: readonly Pick<Finding, "id" | "claim" | "snippet">[]): Set<string> {
  return new Set(findings.filter((f) => hasInjection(f.snippet ?? "") || hasInjection(f.claim)).map((f) => f.id));
}

/** The facts the AI is given (decision 3): verified or registry, with a quote, a source and a time, at most DRAFT_MAX_FACTS. Anything else is left out. */
export function toDraftFacts(citable: readonly Finding[]): DraftFact[] {
  const out: DraftFact[] = [];
  for (const f of citable) {
    if (out.length >= DRAFT_MAX_FACTS) break;
    if (!f.snippet || !f.source_url || !f.retrieved_at) continue;
    const parsed = DraftFact.safeParse({
      id: f.id,
      claim: f.claim,
      label: f.label,
      snippet: f.snippet,
      source_url: f.source_url,
      retrieved_at: iso(f.retrieved_at),
      ...(f.published_on ? { published_on: f.published_on } : {}),
    });
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

/** The selected offer(s) reduced to what a message may say about the sender (decision 3 of the contract). */
export function offerContextsOf(offers: readonly Offer[]): DraftOfferContext[] {
  return offers.slice(0, 2).map((o) => ({ kind: o.kind, name: o.name, headline: o.headline, description: o.description, cta: o.cta }));
}

// ---------------------------------------------------------------------------------------------------------------------
// The evidence snapshot (decision 7)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The cited facts as they are at the moment the draft is written: claim, label, quote, source and time (and the source's date). The approval view,
 * the CSV and every later check use this snapshot, so the reviewer sees what the draft was checked against even after the company is researched again.
 */
export function evidenceOf(proposal: DraftProposal, findings: readonly Finding[]): StoredDraftEvidence[] {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const out: StoredDraftEvidence[] = [];
  const done = new Set<string>();
  for (const seg of proposal.segments) {
    for (const id of seg.fact_ids) {
      const f = byId.get(id);
      if (!f || done.has(id)) continue;
      done.add(id);
      out.push({
        fact_id: f.id,
        label: isContactField(f.field) ? "USER_SUPPLIED" : f.label,
        claim: f.claim,
        ...(f.snippet ? { snippet: f.snippet } : {}),
        ...(f.source_url ? { source_url: f.source_url } : {}),
        ...(f.retrieved_at ? { retrieved_at: iso(f.retrieved_at) } : {}),
        ...(f.published_on ? { published_on: f.published_on } : {}),
      });
    }
  }
  return out;
}

/** The snapshot as the validator sees it at edit time: the draft may cite only these ids (a reviewer cannot bring in a new fact). */
export function validatorFactsFromEvidence(evidence: readonly StoredDraftEvidence[]): DraftValidatorFact[] {
  return evidence.map((e) => ({
    id: e.fact_id,
    label: e.label,
    claim: e.claim,
    ...(e.snippet ? { snippet: e.snippet } : {}),
    ...(e.published_on ? { published_on: e.published_on } : {}),
  }));
}

/**
 * What an EDIT is checked against: the draft's own snapshot (so a reviewer cannot bring in a fact the draft was not written from), plus the company's current
 * findings that can NOT be cited (guesses, stale, conflicting, user supplied), so an edit that states a guess as a fact still fails V4 and one that cites an
 * out-of-date or conflicting fact fails V2. A current fact that could be cited but is not in the snapshot is left out: citing it fails V1.
 */
export function validatorFactsForEdit(snapshot: readonly StoredDraftEvidence[], current: readonly Finding[]): DraftValidatorFact[] {
  const out = validatorFactsFromEvidence(snapshot);
  const have = new Set(out.map((f) => f.id));
  for (const f of validatorFactsOf(current)) if (!have.has(f.id) && !(CITABLE_LABELS as readonly string[]).includes(f.label)) out.push(f);
  return out;
}

/** The snapshot entries an edited draft cites, in the order it cites them. The edit adds no new evidence. */
export function evidenceSubset(proposal: DraftProposal, snapshot: readonly StoredDraftEvidence[]): StoredDraftEvidence[] {
  const byId = new Map(snapshot.map((e) => [e.fact_id, e]));
  const out: StoredDraftEvidence[] = [];
  const done = new Set<string>();
  for (const seg of proposal.segments) {
    for (const id of seg.fact_ids) {
      const e = byId.get(id);
      if (!e || done.has(id)) continue;
      done.add(id);
      out.push(e);
    }
  }
  return out;
}

/** The snapshot entry as the API shows it: the contract's fields only (the stored source date stays inside). */
export function viewEvidence(e: StoredDraftEvidence): DraftEvidence {
  return {
    fact_id: e.fact_id,
    label: e.label,
    claim: e.claim,
    ...(e.snippet ? { snippet: e.snippet } : {}),
    ...(e.source_url ? { source_url: e.source_url } : {}),
    ...(e.retrieved_at ? { retrieved_at: e.retrieved_at } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------

export interface ViewContext {
  roles: readonly Role[];
  /** True when the signed-in person requested this draft (never a user id). */
  requestedByYou: boolean;
  isNewest: boolean;
  company: DraftCompanyInfo;
  research: DraftResearchSignal;
  /** CR-014: the persona-score summary of this version (advisory); null or absent when it was never scored. */
  persona?: DraftPersonaSummary | null;
  /**
   * CR-015 phase D, for a follow-up (sequence 2): the first message it follows (ids, sent date, channel and outcome; never text). `null`: it could not be found; `undefined`: not read
   * (the view then leaves `follow_up_to` out and does not claim the follow-up is unneeded). Ignored for a first message.
   */
  followUpTo?: FollowUpOf | null;
}

/**
 * CR-015 phase D: a reply, a meeting or a bounce was recorded for the first message a follow-up follows, so the follow-up is not needed any more (approve, edit, copy and export are
 * refused; reject works). False when the outcome is unknown (`undefined`/`null`) or none yet or NO_REPLY.
 */
export const followUpNotNeeded = (followUpTo: Pick<FollowUpOf, "outcome"> | null | undefined): boolean =>
  !!followUpTo && followUpTo.outcome !== null && OUTREACH_CLEARING_OUTCOMES.includes(followUpTo.outcome);

/** Warnings the reviewer sees beside the draft (FR-APR-3). */
export function warningsOf(row: DraftRow, c: ViewContext, canApprove: boolean): DraftWarning[] {
  const out: DraftWarning[] = [];
  if (c.research.injectionFlagged) out.push("INJECTION_TEXT_DETECTED");
  if (c.company.status === "ON_HOLD") out.push("COMPANY_ON_HOLD");
  if (isConsentRequired(c.company.country)) out.push("DE_CONSENT_REQUIRED");
  if (c.requestedByYou && canApprove) out.push("SELF_APPROVAL");
  if (c.research.endedAt && new Date(c.research.endedAt).getTime() > new Date(row.created_at).getTime()) out.push("RESEARCH_UPDATED");
  if (row.sequence === 2 && followUpNotNeeded(c.followUpTo)) out.push("FOLLOW_UP_NOT_NEEDED");
  return out;
}

/** GET /api/drafts/[id]. Every sentence comes with the evidence it cites, taken from the snapshot. */
export function toDraftView(row: DraftRow, c: ViewContext): DraftView {
  const can = draftPermissions({ roles: c.roles, state: row.state, isNewest: c.isNewest, companyBlocked: isCompanyBlocked(c.company.status), followUpNotNeeded: row.sequence === 2 && followUpNotNeeded(c.followUpTo), isAnswer: row.sequence === 3 });
  const byId = new Map(row.evidence.map((e) => [e.fact_id, e]));
  return {
    id: row.id,
    company_id: row.company_id,
    company_name: c.company.name,
    domain: c.company.domain,
    country: c.company.country,
    version: row.version,
    state: row.state,
    subject: row.subject && row.subject.trim() !== "" ? row.subject : "(no subject)",
    segments: row.segments.map((s) => ({ ...s, evidence: s.fact_ids.map((id) => byId.get(id)).filter((e): e is StoredDraftEvidence => !!e).map(viewEvidence) })),
    footer: DRAFT_FOOTER_REMINDER,
    validation: row.validator_result,
    warnings: warningsOf(row, c, can.approve),
    consent_required: isConsentRequired(c.company.country),
    consent_confirmed: row.consent_confirmed_at !== null,
    requested_by_you: c.requestedByYou,
    approved_at: row.approved_at ? iso(row.approved_at) : null,
    approved_via: row.approved_via === "autopilot" ? "autopilot" : row.approved_at ? "person" : null,
    rejection_reason: row.rejection_reason,
    can,
    persona: c.persona ?? null,
    sequence: row.sequence,
    ...(row.sequence === 2 && c.followUpTo !== undefined ? { follow_up_to: c.followUpTo } : {}),
    ...(row.sequence === 3 ? { reply_to_id: row.reply_to_id ?? null } : {}),
    created_at: iso(row.created_at),
  };
}

export function toHistoryItem(row: DraftRow): DraftHistoryItem {
  return { id: row.id, version: row.version, state: row.state, sequence: row.sequence, approved_via: row.approved_via === "autopilot" ? "autopilot" : row.approved_at ? "person" : null, created_at: iso(row.created_at) };
}

/** One row of the approval queue. `score` is the company's stored summary (null when it has none). */
export function toQueueItem(
  row: DraftRow,
  c: {
    company: DraftCompanyInfo;
    research: DraftResearchSignal;
    score: { met: number; not_met: number; unknown: number } | null;
    persona?: DraftPersonaSummary | null;
    /** CR-015 phase D: the follow-up's first message now has a reply, a meeting or a bounce (the same warning the approval view shows). */
    followUpNotNeeded?: boolean;
  },
): DraftQueueItem {
  const flags: DraftFlag[] = [];
  const researchUpdated = !!c.research.endedAt && new Date(c.research.endedAt).getTime() > new Date(row.created_at).getTime();
  if (c.research.injectionFlagged) flags.push("INJECTION");
  if (isConsentRequired(c.company.country)) flags.push("DE_CONSENT");
  if (c.research.injectionFlagged || c.company.status === "ON_HOLD" || researchUpdated || (row.sequence === 2 && c.followUpNotNeeded === true)) flags.push("WARNINGS");
  return {
    id: row.id,
    company_id: row.company_id,
    company_name: c.company.name,
    domain: c.company.domain,
    country: c.company.country,
    version: row.version,
    state: row.state,
    score: c.score,
    flags,
    persona: c.persona ?? null,
    sequence: row.sequence,
    waiting_since: iso(row.revoked_at ?? row.created_at),
  };
}

export { NEWER_VERSION_MESSAGE };

// ---------------------------------------------------------------------------------------------------------------------
// Copy and CSV (decision 12)
// ---------------------------------------------------------------------------------------------------------------------

/** The message body: the sentences in order, one paragraph. */
export const messageOf = (segments: readonly DraftSegment[]): string => segments.map((s) => s.text.trim()).filter(Boolean).join(" ");

/** Copy for email: subject, message and the footer reminder (the server adds the footer; the AI never writes it). */
export function emailCopyText(row: Pick<DraftRow, "subject" | "segments">): string {
  return `Subject: ${row.subject ?? ""}\n\n${messageOf(row.segments)}\n\n${DRAFT_FOOTER_REMINDER}`;
}

/** Copy for LinkedIn: the message only. No subject, no footer, and no length cutting: the PRD names no limit, so none is invented. */
export const linkedinCopyText = (row: Pick<DraftRow, "segments">): string => messageOf(row.segments);

/**
 * A cell that starts with = + - @ (or a tab or carriage return), also behind leading spaces (SEC-F07), would be run as a formula by a spreadsheet: a leading
 * apostrophe makes it text. WS-SEC owns the rule (`lib/security/csv.ts`); this file only uses it, so there is one rule for every export.
 */
export const neutraliseCell = (value: string): string => neutralizeCell(value);

/** RFC 4180 quoting after neutralising (the shared helper does both). */
export const csvCell = (value: string): string => toSafeCsvCell(value);

export interface CsvDraft {
  row: DraftRow;
  company: Pick<DraftCompanyInfo, "name" | "domain" | "country">;
}

/**
 * The CSV of chosen approved drafts (FR-APR-6). Exactly `DRAFT_CSV_COLUMNS`, in order; company level only: no name, email address or phone number of a
 * person. `cited_facts` lists the source pages of the cited facts, never their claims. The footer reminder is on every row.
 */
export function buildDraftsCsv(items: readonly CsvDraft[]): string {
  const lines: string[] = [DRAFT_CSV_COLUMNS.join(",")];
  for (const { row, company } of items) {
    const sources = [...new Set(row.evidence.map((e) => e.source_url).filter((u): u is string => !!u))];
    const cells: Record<(typeof DRAFT_CSV_COLUMNS)[number], string> = {
      company: company.name,
      domain: company.domain,
      country: company.country,
      draft_version: String(row.version),
      subject: row.subject ?? "",
      message: messageOf(row.segments),
      footer_reminder: DRAFT_FOOTER_REMINDER,
      approved_at: row.approved_at ? iso(row.approved_at) : "",
      cited_facts: sources.join("; "),
    };
    lines.push(DRAFT_CSV_COLUMNS.map((c) => csvCell(cells[c])).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export const csvFilename = (now: Date): string => `drafts-${now.toISOString().slice(0, 10)}.csv`;
