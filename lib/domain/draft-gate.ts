/**
 * The Autopilot's release gate (CR-018 phase F1; project-docs/cr018-kickoff.md, "the gate"). PURE: no database, no network, no clock (the caller passes `at`), no logging.
 *
 * `evaluateGate` is ordinary code that answers ONE question for ONE draft version: may the system approve it now? The answer is `release: true` only when NOTHING stops it, and the
 * result lists EVERY reason that does (never just the first), as the contract's fixed words (`AUTOPILOT_HOLD_REASONS`). It never throws: a missing or unreadable input is a reason.
 * The model proposes and code decides: the reader score is advice from an AI, so the band is RECOMPUTED here from the stored per-reader ratings (`personaScoreOf`, `personaBandOf`,
 * `PERSONA_BAND_THRESHOLDS`) and a stored label is never trusted. Nothing here approves, queues or sends anything: `lib/server/draft-autopilot.ts` is the only code that acts on the answer.
 *
 * The rules, each its own reason (a draft may have several):
 *   CHECKS_NOT_PASSED    the draft checks (V1 to V6, and V7 for a follow-up, all in one result) did not pass on THIS version
 *   SCORE_NOT_READY      the reader score of THIS version is not READY (never asked, pending, failed, another version, or a result that cannot be recomputed)
 *   BAND_TOO_LOW         the recomputed band is below the organization's minimum
 *   COMPANY_NOT_ALLOWED  the company is suppressed, an existing client, a duplicate or on hold, is unknown, or has no country (the system acts only on what it knows)
 *   CONSENT_NEEDED       the company is in Germany: a person confirms consent (F5); the system never does
 *   NO_CONTACT           there is no saved contact to write to
 *   CONTACT_NOT_ALLOWED  the contact is not connected and no request can be made now (declined or unknown connection, or a request was made less than 90 days ago)
 *   LIMIT_REACHED        today's releases already fill the day the companion can send (the month's 200 drafts are spent when a draft is WRITTEN, never here: a draft that exists is not held because the month is full)
 *   COMPANION_NOT_READY  the LinkedIn companion is off, paused, stopped, or has no paired computer
 *   REWRITES_USED        the automatic rewrites of this company are used up AND the band is too low (a good draft needs no rewrite, so it is never held for this alone)
 *   RESEARCH_NEEDS_LOOK  the company's research was flagged for instruction-like text, or was redone after this draft was written (the facts the draft view calls INJECTION_TEXT_DETECTED and RESEARCH_UPDATED)
 * Autopilot off or paused is not a reason a person can fix on a draft: the result says `inactive` and releases nothing.
 *
 * CR-018 phase F4, an ANSWER to a reply (kind REPLY, sequence 3): NO reader score and NO band (SCORE_NOT_READY, BAND_TOO_LOW and REWRITES_USED never apply, and a failed answer is held, never
 * rewritten), and no research look (it states no new fact about the company). The checks are:
 *   CHECKS_NOT_PASSED    the answer rules A1 to A10 did not pass on THIS version, or the reply it answers can no longer be answered (it is not CLASSIFIED or ANSWERED, its class is not INTERESTED or QUESTION,
 *                        or a hand-over reason was added since)
 *   NO_BOOKING_LINK      answering is switched off, or no booking link is saved (or it was removed after the answer was written)
 *   REPLY_TURN_LIMIT     the conversation already had AUTOPILOT_REPLY_TURN_LIMIT automatic answers approved
 *   COMPANY_NOT_ALLOWED, CONSENT_NEEDED, LIMIT_REACHED, COMPANION_NOT_READY   as above
 *   NO_CONTACT / CONTACT_NOT_ALLOWED   the contact is unknown; or asked to be left alone, or the thread is closed, or the contact is not connected (a person who replied is connected; anything else is not read right)
 */
import {
  AUTOPILOT_HOLD_REASONS,
  AUTOPILOT_MAX_REWRITES,
  AUTOPILOT_REPLY_TURN_LIMIT,
  LINKEDIN_REREQUEST_BLOCK_DAYS,
  PERSONA_COUNT,
  personaBandOf,
  personaScoreOf,
  type AutopilotDraftKind,
  type AutopilotHoldReason,
  type AutopilotMinBand,
  type CompanyStatus,
  type ConnectionState,
  type DraftValidation,
  type PersonaBand,
  PersonaScoreResult,
  type PersonaScoreState,
  REPLY_ANSWERABLE_CLASSES,
  type ReplyClass,
  type ReplyState,
} from "@/lib/contracts";
import { isCompanyBlocked, isConsentRequired } from "./draft-facts";

/** The month's draft allowance the Autopilot respects when it WRITES a draft (the human path is not blocked by it yet; that is M6). It is not a release rule: see LIMIT_REACHED above. */
export const AUTOPILOT_MONTHLY_DRAFTS = 200;

/** A draft waits this long for its reader score before it is shown as held for SCORE_NOT_READY (until then it is simply left waiting). */
export const SCORE_WAIT_MINUTES = 30;

const BAND_RANK: Readonly<Record<PersonaBand, number>> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

/** What the gate needs to know about the contact the message would go to. Never a name or a link. */
export interface GateContact {
  connection_state: ConnectionState;
  last_request_at: string | null;
  /** CR-018 F3: the contact asked to be left alone: nothing is written to this person, whatever the connection says. Absent means false. */
  do_not_contact?: boolean;
}

/** CR-018 F4: what the gate needs to know about the reply an answer is for, and about the answering switch. Never a text, a name or a link. */
export interface GateReply {
  /** The stored reply's state and class; null when it could not be read. */
  state: ReplyState | null;
  class: ReplyClass | null;
  /** The hand-over reasons stored on the reply (any one means a person must read it). */
  handOver: readonly string[];
  /** The Autopilot setting `answer_replies`. */
  answerOn: boolean;
  /** A booking link is saved in the settings (not blank). */
  bookingLinkSaved: boolean;
  /** How many automatic answers of this conversation were already approved (not counting this one). */
  turnsUsed: number;
  /** The conversation is closed. */
  threadClosed: boolean;
}

export interface GateInput {
  /** The organization's Autopilot settings (no row means the defaults: off). */
  settings: { enabled: boolean; paused: boolean; minBand: AutopilotMinBand };
  /** The LinkedIn companion's state for the organization; `null` when it could not be read (treated as not ready). */
  companion: { enabled: boolean; paused: boolean; killSwitch: boolean; devices: number } | null;
  draft: {
    kind: AutopilotDraftKind;
    version: number;
    /** The stored check result of THIS version; `null` when it cannot be read. */
    validation: DraftValidation | null;
    /** When this version was written (ISO). Research that ended after it makes the draft out of date. */
    createdAt: string;
  };
  /** The reader score of THIS draft version: the latest attempt's state and the latest successful result. `version` is the draft version the result belongs to. */
  persona: { state: PersonaScoreState; result: PersonaScoreResult | null; version: number };
  /** `null` when the company could not be read. */
  company: { status: CompanyStatus; country: string } | null;
  /** `null`: the company has no saved contact. */
  contact: GateContact | null;
  /** What the company's latest finished research says (the facts the draft view warns about); `null` when it could not be read (a person should look). */
  research: { endedAt: string | null; injectionFlagged: boolean } | null;
  limits: {
    releasedToday: number;
    /** How many messages the companion may send in a day (its own daily limit): releasing more only makes approved drafts wait. */
    releaseDailyCap: number;
  };
  /** How many automatic rewrites this company's chain has had. */
  rewritesUsed: number;
  /** CR-018 F4: set for an answer (kind REPLY); absent for a first message and a follow-up. */
  reply?: GateReply | null;
  at: Date;
}

export interface GateResult {
  release: boolean;
  /** Every reason, in the contract's order, each once. Empty when released, and empty when `inactive`. */
  reasons: AutopilotHoldReason[];
  /** The recomputed reader-score band and overall number; null when there is no usable result. */
  band: PersonaBand | null;
  overall: number | null;
  /** The Autopilot is off or paused: nothing was evaluated, nothing is released, and there is nothing to hold. */
  inactive: boolean;
}

/**
 * The band and the overall number, recomputed from the stored ratings of the five readers. The stored result is read with the contract's own schema first (`PersonaScoreResult`, which holds
 * `PersonaRating`): a result that does not parse is not a score at all. `null` for a result that cannot be recomputed (never invented, never the stored label).
 */
export function recomputeBand(result: PersonaScoreResult | null): { band: PersonaBand; overall: number; lowest: number } | null {
  const parsed = PersonaScoreResult.safeParse(result);
  if (!parsed.success || parsed.data.personas.length !== PERSONA_COUNT) return null;
  const scores: number[] = [];
  for (const p of parsed.data.personas) {
    const score = personaScoreOf(p.ratings);
    if (!Number.isFinite(score)) return null;
    scores.push(score);
  }
  const overall = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  const lowest = Math.min(...scores);
  return { band: personaBandOf(overall, lowest), overall, lowest };
}

/** The research needs a person's look: it was flagged for instruction-like text, or it ended after the draft was written. `null` (unreadable) needs one too. */
export function researchNeedsLook(research: GateInput["research"], draftCreatedAt: string): boolean {
  if (research === null) return true;
  if (research.injectionFlagged) return true;
  if (!research.endedAt) return false;
  const ended = Date.parse(research.endedAt);
  const created = Date.parse(draftCreatedAt);
  return Number.isFinite(ended) && Number.isFinite(created) ? ended > created : true; // a time that cannot be read is not trusted
}

/** True when `band` reaches `minBand`. */
export const bandReaches = (band: PersonaBand, minBand: AutopilotMinBand): boolean => BAND_RANK[band] >= BAND_RANK[minBand];

/**
 * Whether a message can be aimed at this contact: connected (the message goes out), or a request is queued or pending (the message waits for it), or no request was made in the last
 * LINKEDIN_REREQUEST_BLOCK_DAYS days and one can be queued first. A declined or unknown connection is a person's decision. Mirrors the queue rules (linkedin-queue-service.ts); the queue
 * checks them again.
 */
export function contactAllowed(contact: GateContact, at: Date): boolean {
  if (contact.do_not_contact === true) return false;
  switch (contact.connection_state) {
    case "CONNECTED":
    case "REQUEST_QUEUED":
    case "REQUEST_PENDING":
      return true;
    case "NOT_CONNECTED": {
      if (contact.last_request_at === null) return true;
      const sent = Date.parse(contact.last_request_at);
      return !Number.isFinite(sent) || Math.floor((at.getTime() - sent) / 86_400_000) >= LINKEDIN_REREQUEST_BLOCK_DAYS;
    }
    default:
      return false; // NOT_ACCEPTED, UNKNOWN
  }
}

const BLANK_RESULT = { band: null, overall: null } as const;

/** May the system approve this draft version now? Returns every reason that says no. Never throws. */
export function evaluateGate(input: GateInput): GateResult {
  try {
    return evaluate(input);
  } catch {
    // an input the gate cannot read is a refusal, not an exception: the draft waits for a person
    return { release: false, reasons: ["CHECKS_NOT_PASSED"], ...BLANK_RESULT, inactive: false };
  }
}

function evaluate(i: GateInput): GateResult {
  if (!i.settings.enabled || i.settings.paused) return { release: false, reasons: [], ...BLANK_RESULT, inactive: true };

  if (i.draft.kind === "REPLY") return evaluateAnswer(i);

  const found = new Set<AutopilotHoldReason>();

  // 1. the draft checks, on this exact version
  if (i.draft.validation === null || i.draft.validation.passed !== true) found.add("CHECKS_NOT_PASSED");

  // 2. the reader score of this version, and the band recomputed from the ratings
  const recomputed = i.persona.state === "READY" && i.persona.version === i.draft.version ? recomputeBand(i.persona.result) : null;
  if (!recomputed) found.add("SCORE_NOT_READY");
  const bandTooLow = recomputed !== null && !bandReaches(recomputed.band, i.settings.minBand);
  if (bandTooLow) {
    found.add("BAND_TOO_LOW");
    if (i.rewritesUsed >= AUTOPILOT_MAX_REWRITES) found.add("REWRITES_USED");
  }

  // 3. the company
  if (i.company === null || isCompanyBlocked(i.company.status) || i.company.country.trim() === "") found.add("COMPANY_NOT_ALLOWED");
  if (i.company !== null && isConsentRequired(i.company.country.trim())) found.add("CONSENT_NEEDED");

  // 3b. the research (flagged, or redone after this draft was written)
  if (researchNeedsLook(i.research, i.draft.createdAt)) found.add("RESEARCH_NEEDS_LOOK");

  // 4. the contact
  if (i.contact === null) found.add("NO_CONTACT");
  else if (!contactAllowed(i.contact, i.at)) found.add("CONTACT_NOT_ALLOWED");

  // 5. the numbers
  if (i.limits.releasedToday >= i.limits.releaseDailyCap) found.add("LIMIT_REACHED");

  // 6. the companion
  const c = i.companion;
  if (c === null || !c.enabled || c.paused || c.killSwitch || c.devices < 1) found.add("COMPANION_NOT_READY");

  const reasons = AUTOPILOT_HOLD_REASONS.filter((r) => found.has(r));
  return { release: reasons.length === 0, reasons, band: recomputed?.band ?? null, overall: recomputed?.overall ?? null, inactive: false };
}

/** An answer may be sent to a contact only when the contact is connected and has not asked to be left alone. A reply came from a connected person, so anything else means the data is not right. */
export const answerContactAllowed = (contact: GateContact): boolean => contact.do_not_contact !== true && contact.connection_state === "CONNECTED";

/** The reply the answer is for can still be answered: stored, CLASSIFIED or ANSWERED, class INTERESTED or QUESTION, no hand-over reason. */
const replyStillAnswerable = (r: GateReply | null | undefined): boolean =>
  !!r && (r.state === "CLASSIFIED" || r.state === "ANSWERED") && r.class !== null && REPLY_ANSWERABLE_CLASSES.includes(r.class) && r.handOver.length === 0;

/** The gate for an ANSWER to a reply (kind REPLY): see the header of this file. No reader score, no band, no rewrite loop. */
function evaluateAnswer(i: GateInput): GateResult {
  const found = new Set<AutopilotHoldReason>();
  const r = i.reply;
  if (i.draft.validation === null || i.draft.validation.passed !== true || !replyStillAnswerable(r)) found.add("CHECKS_NOT_PASSED");
  if (!r || !r.answerOn || !r.bookingLinkSaved) found.add("NO_BOOKING_LINK");
  if (r && r.turnsUsed >= AUTOPILOT_REPLY_TURN_LIMIT) found.add("REPLY_TURN_LIMIT");

  if (i.company === null || isCompanyBlocked(i.company.status) || i.company.country.trim() === "") found.add("COMPANY_NOT_ALLOWED");
  if (i.company !== null && isConsentRequired(i.company.country.trim())) found.add("CONSENT_NEEDED");

  if (i.contact === null) found.add("NO_CONTACT");
  else if (!answerContactAllowed(i.contact) || r?.threadClosed !== false) found.add("CONTACT_NOT_ALLOWED");

  if (i.limits.releasedToday >= i.limits.releaseDailyCap) found.add("LIMIT_REACHED");
  const c = i.companion;
  if (c === null || !c.enabled || c.paused || c.killSwitch || c.devices < 1) found.add("COMPANION_NOT_READY");

  const reasons = AUTOPILOT_HOLD_REASONS.filter((x) => found.has(x));
  return { release: reasons.length === 0, reasons, ...BLANK_RESULT, inactive: false };
}

/**
 * Only SCORE_NOT_READY stops the draft, and it has not waited long: it is left waiting (nothing is recorded, nothing is shown as held). Once it has waited SCORE_WAIT_MINUTES it is
 * shown as held, and it is still released later when the score arrives.
 */
export function isStillWaitingForScore(reasons: readonly AutopilotHoldReason[], draftCreatedAt: string, at: Date): boolean {
  if (reasons.length !== 1 || reasons[0] !== "SCORE_NOT_READY") return false;
  const created = Date.parse(draftCreatedAt);
  return !Number.isFinite(created) || at.getTime() - created < SCORE_WAIT_MINUTES * 60_000;
}

/**
 * The one case where a rewrite is the answer: the score is READY and the band is too low and NOTHING else is wrong (a rewrite cannot fix consent, a blocked company, a missing contact
 * or a limit). A rewrite is allowed while `REWRITES_USED` is not among the reasons.
 */
export const shouldRewrite = (reasons: readonly AutopilotHoldReason[]): boolean => reasons.length === 1 && reasons[0] === "BAND_TOO_LOW";
