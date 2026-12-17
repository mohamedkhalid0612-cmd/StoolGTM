/**
 * Pure helpers of the approval screens (Milestone 5, PRD §6.5 and §6.6, m5-kickoff decisions 10, 11, 12 and 16). No React here, so every rule that
 * decides what a button does is tested without a browser. Owner: WS-FE.
 *
 * What the server decides, the screen only shows: `view.can` says what this person may do right now, `view.warnings` says what the reviewer
 * must see, `view.consent_required` says Germany. This file turns those answers into words and into "is this button on, and if not, why".
 * All draft text is shown as text by the components (React escaping), never as HTML.
 */
import { DRAFT_RULE_TEXT, type DraftEvidence, type DraftFlag, type DraftQueueItem, type DraftSegmentView, type DraftValidation, type DraftView, type DraftWarning } from "@/lib/contracts/draft";
import { FOLLOW_UP_NOT_NEEDED_MESSAGE } from "@/lib/contracts/followup";
import type { DraftState } from "@/lib/contracts/status";
import { can } from "./permissions";

// ---------------------------------------------------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------------------------------------------------

export type QueueFilter = "all" | "warnings" | "de";

export const QUEUE_FILTERS: readonly { value: QueueFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "warnings", label: "Warnings" },
  { value: "de", label: "Germany (DE)" },
];

export function parseFilter(raw: string | null | undefined): QueueFilter {
  return raw === "warnings" || raw === "de" ? raw : "all";
}

/** Warnings means the draft carries any warning (the plain WARNINGS flag or the injection flag); DE means the consent gate applies. */
export function matchesFilter(item: Pick<DraftQueueItem, "flags">, filter: QueueFilter): boolean {
  if (filter === "all") return true;
  if (filter === "de") return item.flags.includes("DE_CONSENT");
  return item.flags.includes("WARNINGS") || item.flags.includes("INJECTION");
}

/** Longest waiting first (the fair order to review in), then by company name. The queue page and the J and K keys use this one order. */
export function orderQueue<T extends Pick<DraftQueueItem, "waiting_since" | "company_name">>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => Date.parse(a.waiting_since) - Date.parse(b.waiting_since) || a.company_name.localeCompare(b.company_name));
}

/** "2 h" and "2 hours": the short form for the table, the long form for screen readers and tooltips. */
export function waitingLabel(sinceIso: string, nowMs: number): { short: string; long: string } {
  const minutes = Math.max(0, Math.floor((nowMs - Date.parse(sinceIso)) / 60_000));
  if (minutes < 1) return { short: "Just now", long: "just now" };
  if (minutes < 60) return { short: `${minutes} min`, long: `${minutes} ${minutes === 1 ? "minute" : "minutes"}` };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { short: `${hours} h`, long: `${hours} ${hours === 1 ? "hour" : "hours"}` };
  const days = Math.floor(hours / 24);
  return { short: `${days} d`, long: `${days} ${days === 1 ? "day" : "days"}` };
}

export const FLAG_INFO: Record<DraftFlag, { label: string; description: string }> = {
  WARNINGS: { label: "Warnings", description: "Something needs your attention before you decide. Open the draft to read it." },
  INJECTION: { label: "Instruction-like text", description: "Text on this company's website looked like instructions to an AI. We ignored it. Check the quotes before you approve." },
  DE_CONSENT: { label: "DE consent", description: "This company is in Germany. Approve stays off until you confirm prior consent." },
};

/** "4 met, 0 not met, 0 unknown", the company's score summary as the queue shows it. */
export function scoreWords(score: DraftQueueItem["score"]): string {
  return score ? `${score.met} met, ${score.not_met} not met, ${score.unknown} unknown` : "No score";
}

/** Where the open draft sits in the queue, for "3 of 12" and for the J and K keys. */
export interface Neighbours {
  inQueue: boolean;
  /** 1-based, or null when the draft is not in the queue. */
  position: number | null;
  total: number;
  previousId: string | null;
  nextId: string | null;
}

/**
 * `anchor` is the index the draft had when it was loaded. Once an action (approve, reject) takes the draft out of the queue, the next draft
 * is the one that now sits at that index, so "Next draft" still means the one after it. A draft that was never in the queue (an approved
 * one opened from its company) has Next = the first draft waiting and no Previous.
 */
export function neighbours(ids: readonly string[], currentId: string, anchor: number | null): Neighbours {
  const at = ids.indexOf(currentId);
  if (at >= 0) return { inQueue: true, position: at + 1, total: ids.length, previousId: ids[at - 1] ?? null, nextId: ids[at + 1] ?? null };
  if (anchor === null) return { inQueue: false, position: null, total: ids.length, previousId: null, nextId: ids[0] ?? null };
  return { inQueue: false, position: null, total: ids.length, previousId: ids[anchor - 1] ?? null, nextId: ids[anchor] ?? null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Keyboard shortcuts (PRD §6.6: A approve, R reject, E edit, J and K next and previous, with on-screen hints)
// ---------------------------------------------------------------------------------------------------------------------

export type ShortcutAction = "approve" | "reject" | "edit" | "next" | "previous";

export const SHORTCUTS: readonly { key: string; action: ShortcutAction; label: string }[] = [
  { key: "A", action: "approve", label: "Approve" },
  { key: "R", action: "reject", label: "Reject" },
  { key: "E", action: "edit", label: "Edit" },
  { key: "J", action: "next", label: "Next draft" },
  { key: "K", action: "previous", label: "Previous draft" },
];

export interface KeyEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
}

export interface TargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
}

/** True when the key is going into a box (a text field, a list, an editable area): a letter then is typing, never a shortcut. */
export function isTypingTarget(target: TargetLike | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? "").toLowerCase();
  if (tag === "textarea" || tag === "select") return true;
  if (tag === "input") {
    const type = (target.getAttribute?.("type") ?? "text").toLowerCase();
    return !["checkbox", "radio", "button", "submit", "reset"].includes(type);
  }
  return target.isContentEditable === true || target.getAttribute?.("role") === "textbox";
}

/**
 * Which shortcut a key press is, or null. A plain letter only: never with Ctrl, Cmd or Alt (the shell keeps Ctrl+K for search), never while typing,
 * never while a dialog is open, never for a held key, and never when another handler already took the press.
 */
export function shortcutFor(e: KeyEventLike, ctx: { typing: boolean; dialogOpen: boolean }): ShortcutAction | null {
  if (ctx.typing || ctx.dialogOpen || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing || e.defaultPrevented) return null;
  switch (e.key.toLowerCase()) {
    case "a":
      return "approve";
    case "r":
      return "reject";
    case "e":
      return "edit";
    case "j":
      return "next";
    case "k":
      return "previous";
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Which buttons are on, and why one is off
// ---------------------------------------------------------------------------------------------------------------------

export type DraftAction = "approve" | "reject" | "edit" | "revoke" | "copy" | "export";

const ROLE_VERB: Record<DraftAction, string> = {
  approve: "approve drafts",
  reject: "reject drafts",
  edit: "edit drafts",
  revoke: "revoke approvals",
  copy: "copy drafts",
  export: "export drafts",
};

/** The reason for a rejection must be 3 to 500 characters: the same limits as `RejectDraftInput` (a test keeps them equal). */
export const REJECT_REASON_MIN = 3;
export const REJECT_REASON_MAX = 500;

/**
 * The words for a version in state EDITED. The state is stored on the OLD version when a newer one replaces it, after an edit or after Write again, and it
 * never changes again (only to VOIDED). It never means "being edited" or "being checked".
 */
export const REPLACED_TEXT = "A newer version replaced this one. Open the newest version to work on it.";

/** States that are still moving on their own: the approval page looks again every few seconds. EDITED is not one of them (a replaced version is final). */
export const STILL_WORKING_STATES: readonly DraftState[] = ["GENERATING", "VALIDATING", "REGENERATING"];

export const VIEW_ONLY_TITLE = "View only";
export const VIEW_ONLY_TEXT = "You can read drafts here. Only a reviewer or admin can approve, edit, reject, copy or export them.";

/**
 * The plain reason a button is off, in this order: the role, a hold on the company, a newer version, then the draft's own state. The server
 * decides `can`; this only explains it. `newestVersion` is the company's newest version when known.
 */
export function whyOff(action: DraftAction, view: Pick<DraftView, "state" | "version" | "warnings" | "sequence">, roles: readonly string[], newestVersion: number | null): string {
  if (!can(roles, "review")) return `Only a reviewer or admin can ${ROLE_VERB[action]}. You can read this draft, but not decide on it.`;
  if (newestVersion !== null && view.version < newestVersion) return "A newer version of this draft exists. Open the newest version to work on it.";
  // CR-015 phase D: a reply, a meeting or a bounce was recorded for the first message. Approve, edit, copy and export are off; reject (and revoke) still work.
  if (view.warnings.includes("FOLLOW_UP_NOT_NEEDED") && (action === "approve" || action === "edit" || action === "copy" || action === "export")) return FOLLOW_UP_NOT_NEEDED_MESSAGE;
  if (action === "approve" && view.warnings.includes("COMPANY_ON_HOLD") && view.state === "DRAFT_READY") {
    return "This company is on hold, so the draft can't be approved. Release the hold on the company page first.";
  }
  switch (view.state) {
    case "NEEDS_RESOLUTION":
      return view.sequence === 3
        ? "This answer failed our checks, so it needs a person. It can't be approved, edited or copied."
        : "This draft failed our checks twice, so it needs a person. It can't be approved, edited or copied.";
    case "VOIDED":
      return "This draft is voided because the company was suppressed. It can't be used.";
    case "REJECTED":
      return view.sequence === 3
        ? "This answer was rejected. Answer the person on LinkedIn yourself if you still want to, then mark the reply as dealt with on the Replies page."
        : view.sequence === 2
          ? "This version was rejected. Write the follow-up again from the Outreach page if you still want one."
          : "This version was rejected. Write a new draft from the company page if you still want one.";
    case "EXPORTED":
      return action === "copy" || action === "export" ? "You can't do this with the draft right now." : "This draft was already copied or exported, so it can't be changed.";
    case "APPROVED":
      return action === "revoke" || action === "copy" || action === "export" ? "You can't do this with the draft right now." : "This version is already approved.";
    case "EDITED":
      return REPLACED_TEXT;
    case "GENERATING":
    case "VALIDATING":
    case "REGENERATING":
      return "This draft is still being written or checked. Try again in a moment.";
    case "DRAFT_READY":
    case "REVOKED":
      return action === "revoke" ? "Only an approved draft can be revoked." : action === "copy" || action === "export" ? "Approve the draft first. Only an approved draft can be copied or exported." : "You can't do this with the draft right now.";
    default:
      return "You can't do this with the draft right now.";
  }
}

export interface Gate {
  allowed: boolean;
  /** The plain reason the button is off; null when it is on. */
  reason: string | null;
}

/**
 * Approve (F5 and F8). On only when the server says `can.approve` AND, for a company in Germany, the consent box is ticked. The request then carries
 * `consent_confirmed: true` (see `approveRequest`). A viewer who may not approve gets the reason in words, never a silent dead button.
 */
export function approveGate(view: Pick<DraftView, "can" | "state" | "version" | "warnings" | "consent_required">, roles: readonly string[], consentTicked: boolean, newestVersion: number | null): Gate {
  if (!view.can.approve) return { allowed: false, reason: whyOff("approve", view, roles, newestVersion) };
  if (view.consent_required && !consentTicked) {
    return { allowed: false, reason: "Tick the consent box first. This company is in Germany, so prior consent must be confirmed before you approve." };
  }
  return { allowed: true, reason: null };
}

/** The body of the approve request: `consent_confirmed: true` only for a company in Germany and only once the box is ticked. */
export function approveRequest(view: Pick<DraftView, "consent_required">, consentTicked: boolean): { consent_confirmed?: true } {
  return view.consent_required && consentTicked ? { consent_confirmed: true } : {};
}

/** The other buttons: on when the server says so. */
export function actionGate(action: Exclude<DraftAction, "approve">, view: Pick<DraftView, "can" | "state" | "version" | "warnings">, roles: readonly string[], newestVersion: number | null): Gate {
  return view.can[action] ? { allowed: true, reason: null } : { allowed: false, reason: whyOff(action, view, roles, newestVersion) };
}

/** The decision buttons for each state. Everything else is read-only text. */
export function decisionSet(state: DraftState): "decide" | "after" | "copy" | "none" {
  if (state === "DRAFT_READY" || state === "REVOKED") return "decide";
  if (state === "APPROVED") return "after";
  if (state === "EXPORTED") return "copy";
  return "none";
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing a draft from the company page (m5-kickoff decisions 2 and 8)
// ---------------------------------------------------------------------------------------------------------------------

/** The newest version may be written again only in these states (decision 8). In every other state the server answers 409. */
export const REWRITABLE_STATES: readonly DraftState[] = ["DRAFT_READY", "REVOKED", "REJECTED", "NEEDS_RESOLUTION"];

/** Writing again from one of these replaces a version somebody could still approve, so the page asks first. */
export function rewriteNeedsConfirm(state: DraftState | null): boolean {
  return state === "DRAFT_READY" || state === "REVOKED";
}

const COMPANY_REASON: Partial<Record<string, string>> = {
  ON_HOLD: "This company is on hold. Release the hold before writing a draft.",
  SUPPRESSED: "This company is on your do-not-contact list, so no draft can be written.",
  BLOCKED_EXISTING_CLIENT: "This company is an existing client, so no draft can be written.",
  DUPLICATE: "This company is a duplicate of another one, so no draft can be written.",
  IMPORTED: "Research has to run first. A draft needs a researched company.",
  QUEUED: "Research has not finished yet. A draft needs a researched company.",
  RESEARCHING: "Research has not finished yet. A draft needs a researched company.",
};

/**
 * The plain reason "Write a draft" is off, or null when it may be tried. The server checks every rule again before anything is written or the AI is asked
 * (a refusal is a 409 with a plain reason and nothing is written), so this only saves a wasted click: the company must be Researched and have no hold, and the
 * newest version of its draft must not be one that is being written, approved or exported.
 */
export function writeBlockedReason(companyStatus: string, newestState: DraftState | null): string | null {
  if (companyStatus !== "RESEARCHED") return COMPANY_REASON[companyStatus] ?? "A draft needs a researched company with at least two facts we can cite.";
  return newestStateWriteReason(newestState);
}

/** The draft half of writeBlockedReason, for a page that knows the newest version but not the company's status (the server checks that part). */
export function newestStateWriteReason(newestState: DraftState | null): string | null {
  if (newestState === null || REWRITABLE_STATES.includes(newestState)) return null;
  switch (newestState) {
    case "APPROVED":
      return "The newest version is approved. Revoke the approval first if you want to write a new one.";
    case "EXPORTED":
      return "The newest version was already copied or exported, so it can't be replaced.";
    case "VOIDED":
      return "The newest version was voided because the company was suppressed.";
    default:
      return "A draft is being written or checked for this company. Wait for it to finish.";
  }
}

/** Why a person may not write a draft at all. PRD 5.2: researcher or admin; a person who holds only the Reviewer role may read and decide but gets a 403. */
export const WRITE_ROLE_TEXT = "Only a researcher or admin can write a draft. You can read drafts and decide on them.";

/** Null when the roles may write a draft. No roles at all (still loading) is "not yet known": the caller decides what to show then. */
export function writeRoleReason(roles: readonly string[] | null | undefined): string | null {
  return can(roles, "research") ? null : WRITE_ROLE_TEXT;
}

// ---------------------------------------------------------------------------------------------------------------------
// Words for each state, warning and failure
// ---------------------------------------------------------------------------------------------------------------------

export interface StateNote {
  tone: "info" | "ok" | "warn" | "danger";
  title: string;
  text: string;
}

/** The strip under the header for states other than "ready for review". A draft that needs a person is never described as ready. */
export function stateNote(view: Pick<DraftView, "state" | "approved_at" | "rejection_reason" | "sequence">, newestVersion: number | null, version: number): StateNote | null {
  if (newestVersion !== null && version < newestVersion) {
    return { tone: "info", title: "This is an older version", text: `Version ${newestVersion} is the newest. Only the newest version can be approved, edited or copied. This one stays here as history.` };
  }
  switch (view.state) {
    case "NEEDS_RESOLUTION":
      return {
        tone: "warn",
        title: "Needs a person: not ready for review",
        text:
          view.sequence === 3
            ? "This answer failed our checks, so it can't be approved or copied. The reasons are below. Answer the person on LinkedIn yourself if you still want to, then mark the reply as dealt with on the Replies page."
            : view.sequence === 2
              ? "This follow-up failed our checks twice, so it can't be approved or copied. The reasons are below. Write it again from the Outreach page if you still want one."
              : "This draft failed our checks twice, so it can't be approved or copied. The reasons are below. Write a new draft from the company page if you still want one.",
      };
    case "APPROVED":
      return { tone: "ok", title: "Approved", text: "This exact version was approved. You can revoke the approval until you copy or export it. Nothing is sent by this product." };
    case "EXPORTED":
      return { tone: "ok", title: "Copied or exported", text: "This draft has left the product for you to send. The approval can't be revoked now. You can copy it again." };
    case "REJECTED":
      return { tone: "danger", title: "Rejected", text: view.rejection_reason ? `Reason given: ${view.rejection_reason}` : "A reviewer rejected this version." };
    case "VOIDED":
      return { tone: "danger", title: "Voided", text: "The company was suppressed before this draft left the product, so it can't be used." };
    case "EDITED":
      return { tone: "info", title: "Replaced by a newer version", text: "This version was replaced after an edit or Write again. Only the newest version can be approved, edited or copied. This one stays here as history." };
    case "GENERATING":
    case "VALIDATING":
    case "REGENERATING":
      return { tone: "info", title: "Still being written or checked", text: "This draft is not ready yet. Check again in a moment." };
    case "REVOKED":
      return { tone: "warn", title: "Approval revoked", text: "The approval was withdrawn before export. The draft is back in review." };
    default:
      return null;
  }
}

export interface WarningNote {
  warning: DraftWarning;
  tone: "info" | "warn";
  title: string;
  text: string;
}

const WARNING_ORDER: readonly DraftWarning[] = ["FOLLOW_UP_NOT_NEEDED", "COMPANY_ON_HOLD", "INJECTION_TEXT_DETECTED", "DE_CONSENT_REQUIRED", "SELF_APPROVAL", "RESEARCH_UPDATED"];

/** Warnings about the decision itself: once the draft is approved, rejected or exported there is no decision left, so they would only be stale. */
const DECISION_WARNINGS: readonly DraftWarning[] = ["COMPANY_ON_HOLD", "DE_CONSENT_REQUIRED", "SELF_APPROVAL"];

/** The states in which "this follow-up is no longer needed" would only be stale: the version is rejected, voided or replaced, so nothing is left to decide. */
const NOT_NEEDED_DONE_STATES: readonly DraftState[] = ["REJECTED", "VOIDED", "EDITED"];

/**
 * The warnings the reviewer must see (PRD FR-APR-3), most important first, each in plain words. Pass the draft's `state` to leave out the warnings that only
 * matter before a decision (a Germany notice on a draft that is already approved says "Approve stays off", which is no longer true).
 */
export function warningNotes(warnings: readonly DraftWarning[], state?: DraftState): WarningNote[] {
  const text: Record<DraftWarning, Omit<WarningNote, "warning">> = {
    COMPANY_ON_HOLD: {
      tone: "warn",
      title: "This company is on hold",
      text: "You can't approve this draft until the hold is released. A reviewer or admin can release it on the company page.",
    },
    INJECTION_TEXT_DETECTED: {
      tone: "warn",
      title: "Some text on this company's website looked like instructions and was ignored",
      text: "The draft cites only verified facts, and nothing on a website can change what we do. Read the quotes beside each sentence and open the source if you want to check.",
    },
    DE_CONSENT_REQUIRED: {
      tone: "info",
      title: "This company is in Germany",
      text: "Approve stays off until you confirm that the company has given prior consent to receive this kind of message.",
    },
    SELF_APPROVAL: {
      tone: "info",
      title: "You asked for this draft",
      text: "As a reviewer you may approve a draft you asked for. The approval is recorded as a self-approval, with your name and the time.",
    },
    RESEARCH_UPDATED: {
      tone: "info",
      title: "The company was researched again after this draft was written",
      text: "The quotes shown are the ones this draft was checked against. If you want the newest facts, write a new draft from the company page.",
    },
    // CR-015 phase D: the first message has a reply, a meeting or a bounce recorded. Approve, edit, copy and export are off; only Reject is left.
    FOLLOW_UP_NOT_NEEDED: {
      tone: "warn",
      title: "This follow-up is no longer needed",
      text: FOLLOW_UP_NOT_NEEDED_MESSAGE,
    },
  };
  const decided = state !== undefined && decisionSet(state) !== "decide";
  const done = state !== undefined && NOT_NEEDED_DONE_STATES.includes(state);
  return WARNING_ORDER.filter((w) => warnings.includes(w) && !(decided && DECISION_WARNINGS.includes(w)) && !(done && w === "FOLLOW_UP_NOT_NEEDED")).map((w) => ({ warning: w, ...text[w] }));
}

export interface FailureLine {
  /** "Sentence 3", or "The whole draft" when the rule is about the draft as a whole. */
  where: string;
  message: string;
  /** The rule in plain words (for example "Numbers, dates and names match the quote they cite."). */
  rule: string;
}

/** Why a draft failed our checks: one line per failure, in sentence order. The messages never carry the draft text. */
export function failureLines(validation: DraftValidation | null): FailureLine[] {
  if (!validation || validation.passed) return [];
  return [...validation.failures]
    .sort((a, b) => (a.segment ?? -1) - (b.segment ?? -1))
    .map((f) => ({ where: f.segment === null ? "The whole draft" : `Sentence ${f.segment + 1}`, message: f.message, rule: DRAFT_RULE_TEXT[f.rule] }));
}

/** The failures that belong to one sentence (0-based index), to mark it in the message. */
export function failuresForSentence(validation: DraftValidation | null, index: number): FailureLine[] {
  return failureLines(validation).filter((l) => l.where === `Sentence ${index + 1}`);
}

export interface Reason {
  /** "Sentence 3", "Subject", or null. */
  where: string | null;
  text: string;
}

/**
 * The plain reasons of a refused edit (a 400 VALIDATION_FAILED, shape pinned in lib/contracts/draft.ts). `error.fields` is keyed `subject` or
 * `segments.<index>` (0-based). Each value is the failure line or lines from `formatDraftFailure` ("V3: 120 does not appear in the quote."),
 * several joined by a space. One reason is shown per line, without the rule code (the rule names are not words for a reviewer). A key that is not
 * one of these (a form-level problem) keeps its text and has no place. With no fields at all the one-line message is the only reason.
 */
export function reasonsFromError(message: string, fields: Readonly<Record<string, string>>): Reason[] {
  const out: Reason[] = [];
  for (const [key, value] of Object.entries(fields)) {
    const seg = /^segments\.(\d+)(?:\.|$)/.exec(key);
    const where = seg ? `Sentence ${Number(seg[1]) + 1}` : key === "subject" ? "Subject" : null;
    for (const line of value.split(/\s+(?=(?:V[1-7]|A(?:10|[1-9])): )/)) {
      const text = line.replace(/^(?:V[1-7]|A(?:10|[1-9])):\s*/, "").trim();
      if (text) out.push({ where, text });
    }
  }
  return out.length > 0 ? out : [{ where: null, text: message }];
}

// ---------------------------------------------------------------------------------------------------------------------
// Sentences and their evidence (PRD §6.6 "Sentence-to-source linking")
// ---------------------------------------------------------------------------------------------------------------------

export const SEGMENT_TYPE_LABEL: Record<DraftSegmentView["type"], string> = {
  statement: "Statement",
  question: "Question",
  sender_statement: "About you",
};

export interface EvidenceCardModel {
  /** Stable key (the fact id). */
  key: string;
  /** 1-based, in the order the facts are first used: "Source 1". */
  number: number;
  evidence: DraftEvidence;
  /** The 1-based numbers of the sentences that cite it. */
  usedIn: number[];
}

export interface EvidenceGroups {
  cards: EvidenceCardModel[];
  /** Sentences that cite nothing, and why that is fine ("a question needs no fact") or not ("a statement without a source"). */
  noSource: { sentence: number; type: DraftSegmentView["type"] }[];
}

/** One card per cited fact (a fact cited twice has one card that says which sentences use it), in the order of first use. */
export function groupEvidence(segments: readonly DraftSegmentView[]): EvidenceGroups {
  const cards = new Map<string, EvidenceCardModel>();
  const noSource: EvidenceGroups["noSource"] = [];
  segments.forEach((seg, i) => {
    if (seg.evidence.length === 0) noSource.push({ sentence: i + 1, type: seg.type });
    for (const ev of seg.evidence) {
      const card = cards.get(ev.fact_id) ?? { key: ev.fact_id, number: cards.size + 1, evidence: ev, usedIn: [] };
      if (!card.usedIn.includes(i + 1)) card.usedIn.push(i + 1);
      cards.set(ev.fact_id, card);
    }
  });
  return { cards: [...cards.values()], noSource };
}

/** Which cards and sentences light up for the sentence or card the reader points at or focuses (hover and keyboard focus). */
export type ActiveLink = { kind: "sentence"; number: number } | { kind: "source"; key: string } | null;

export function highlighted(segments: readonly DraftSegmentView[], active: ActiveLink): { sources: Set<string>; sentences: Set<number> } {
  const sources = new Set<string>();
  const sentences = new Set<number>();
  if (!active) return { sources, sentences };
  if (active.kind === "sentence") {
    sentences.add(active.number);
    for (const ev of segments[active.number - 1]?.evidence ?? []) sources.add(ev.fact_id);
  } else {
    sources.add(active.key);
    segments.forEach((seg, i) => {
      if (seg.evidence.some((ev) => ev.fact_id === active.key)) sentences.add(i + 1);
    });
  }
  return { sources, sentences };
}

/** DOM ids for the jump links and for `aria-describedby` (an id can't hold every character a fact id may). */
const slug = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "-");
export const sourceDomId = (factId: string) => `draft-source-${slug(factId)}`;
export const sentenceDomId = (number: number) => `draft-sentence-${number}`;

/** The host of a source address for its link text, or null when it is not an http(s) address (such an address is never linked). */
export function sourceHost(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.host : null;
  } catch {
    return null;
  }
}

/** "19 Nov 2026". Dates only: a time of day adds nothing for a reviewer. */
export function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

// ---------------------------------------------------------------------------------------------------------------------
// Copy and export
// ---------------------------------------------------------------------------------------------------------------------

export const COPY_LABEL = { email: "Copy email", linkedin: "Copy for LinkedIn", export: "Export CSV" } as const;

/**
 * Asked before the FIRST copy or export of an approved draft: it moves the draft to Exported, which ends the right to revoke (decision 12).
 * Copying an exported draft again needs no question.
 */
export function copyNeedsConfirm(state: DraftState): boolean {
  return state === "APPROVED";
}

export const COPY_CONFIRM_TEXT =
  "Copying or exporting marks this draft as exported, and then you can't revoke the approval. Nothing is sent by this product: you send the message yourself.";

// ---------------------------------------------------------------------------------------------------------------------
// A one-time message carried to the next page (after an edit makes a new version the page opens that version)
// ---------------------------------------------------------------------------------------------------------------------

const NOTICE_KEY = "approval-notice";

export function stashNotice(message: string): void {
  try {
    globalThis.sessionStorage?.setItem(NOTICE_KEY, message);
  } catch {
    /* storage may be unavailable: the page opens without the message */
  }
}

export function takeNotice(): string | null {
  try {
    const value = globalThis.sessionStorage?.getItem(NOTICE_KEY) ?? null;
    if (value !== null) globalThis.sessionStorage?.removeItem(NOTICE_KEY);
    return value;
  } catch {
    return null;
  }
}
