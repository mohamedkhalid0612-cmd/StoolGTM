/**
 * CR-018 phases F3 and F4: the companion reads replies, the AI classifies them and (when allowed) answers (project-docs/cr018-kickoff.md, owner decisions A2 and A5). Written by the coordinator,
 * 2026-12-16. The task kind CHECK_REPLY and its result are defined in `linkedin.ts` (`ClaimedTask`, `IncomingMessage`, `CompanionResult`, `doneShapeFitsKind`).
 *
 * ROUTES (Reviewer and Admin only; a Researcher gets 403; none of these paths contains approv, send, deliver, dispatch, outreach, bulk, batch, mass or mail):
 *   GET /api/replies?filter=&limit=&cursor=   ReplyQuery -> ReplyList
 *   PUT /api/replies/[id]                     ReplyPatch -> ReplyView          a person says "I dealt with this on LinkedIn" (HANDLED); nothing else can be changed
 * There is no route that writes a reply to LinkedIn: a reply is written by the AI as a draft of sequence 3 (see below) and goes out through the same companion MESSAGE task as every message.
 *
 * READING (F3). Who queues CHECK_REPLY: a Reviewer or Admin ("Check for replies" on a contact) or the Autopilot tick when the organization's Autopilot setting `read_replies` is on. The server
 * checks the schedule (constants below): a contact whose first or follow-up message was delivered is read `REPLY_CHECK_FIRST_AFTER_HOURS` after the delivery, then every
 * `REPLY_CHECK_EVERY_HOURS`, for `REPLY_CHECK_WINDOW_DAYS` days, or until the contact has written; a contact that is `do_not_contact` is never read. Every claim is checked against
 * `reply_check_daily` (LinkedinLimits). What the server does with a result of NEW_MESSAGES: hashes each text (SHA-256 of the trimmed, whitespace-collapsed text), keeps only the texts it has
 * not stored for that contact, stores each new one as a reply row (state NEW), sets the outreach record's outcome to REPLIED by the SYSTEM (outcome_by null, `outcome_source` "autopilot"),
 * clears that message's follow-up date, and classifies each new reply (below). NO_NEW_MESSAGES and NO_THREAD store nothing (they update the contact's `reply_checked_at`).
 *
 * CLASSIFYING (F3), code first: `lib/domain/reply-rules.ts` holds fixed word lists. A reply that matches the STOP rules (any wording of stop, unsubscribe, remove me, do not contact, leave me
 * alone, "this is spam", GDPR/privacy complaint phrases, in English and the common German, French and Spanish forms) is class UNSUBSCRIBE or COMPLAINT whatever the AI says: the contact
 * becomes `do_not_contact`, queued and waiting tasks for that contact are cancelled, the company is suppressed the way a suppression-list entry does it, the thread is CLOSED, and a COMPLAINT also
 * pauses Autopilot (pause_reason SAFETY) and hands over to a person. Everything else is classified by the AI (`AiReplyClassification`), whose answer the code checks; an answer that is not valid,
 * or `confident: false`, hands over (AI_UNSURE). Words about money, contracts, legal or privacy, "are you a bot/AI/automated", or text that is not English add a hand-over reason in code. A stop only the
 * AI found (class UNSUBSCRIBE or COMPLAINT, class_source "ai") keeps its class: the contact becomes `do_not_contact`, the thread is closed and the waiting tasks are cancelled (a COMPLAINT also pauses
 * Autopilot with SAFETY), the company is NOT suppressed, and the reply is HANDED_OVER for a person to confirm. A reply with ANY hand-over reason is HANDED_OVER at classification (not CLASSIFIED), so it
 * shows in the needs-you list and the bell whatever the state of Autopilot; only a reply with no reason waits in CLASSIFIED for the answer step.
 *
 * ANSWERING (F4). Only a reply of class INTERESTED or QUESTION is answered, only while the organization's Autopilot `answer_replies` is on and `booking_link` is set, only for a thread that is not
 * closed, a contact that is not `do_not_contact`, a company that is not suppressed, blocked, on hold, a record in Germany or with a blank country, and fewer than `AUTOPILOT_REPLY_TURN_LIMIT`
 * answers already sent in the thread. Every other class is never answered by the system: NOT_NOW and NOT_INTERESTED close the thread (no follow-up either); MEETING_CONFIRMED records the
 * meeting (outcome MEETING by the system, a `meeting_booked` bell item) and closes it; OTHER and anything with a hand-over reason is HANDED_OVER to a person (`reply_needs_you` bell item).
 * The answer is a draft of `sequence` 3 (DraftSequence) whose `reply_to` is the reply it answers (one answer per reply), written through the AI seam from the stored evidence, the offer and
 * the reply text; it is checked by the answer rules `ANSWER_RULES` below (code, never the AI) and then by the reply gate (a draft of the Autopilot's own, `requested_by` null): it is released only when
 * ALL gate checks of `autopilot.ts` that apply to a reply hold and none of the REPLY_* hold reasons applies. A held reply shows in Approvals as "Held by the automatic check" and a person may
 * approve it by hand as for any draft. A reply that was released is queued as a MESSAGE task (same limits, same minimum gap, same hash check) and its outreach record has no follow-up date.
 *
 * RETENTION AND PRIVACY (binding): a reply's text is personal data. It is stored for `REPLY_RETENTION_DAYS` after the thread was last active (the thread's newest stored reply or newest answer), then the
 * server removes the text and keeps only the class, the state and the times (counts stay true). The text is NEVER written to an audit row, a log line, an error text, a bell item, the Autopilot status
 * or summary, Home, or sent to any host other than the AI provider that classifies and answers it. The AI provider call is the one place it leaves the server: the legal view must cover it (risk in the kickoff).
 */
import { z } from "zod";
import { LINKEDIN_REPLY_TEXT_MAX_CHARS } from "./linkedin";

const IsoDateTime = z.iso.datetime({ offset: true });
const Count = z.number().int().min(0);
const CompanyRef = z.object({ id: z.string().min(1), name: z.string().max(300) });

// ---------------------------------------------------------------------------------------------------------------------
// Schedule and retention
// ---------------------------------------------------------------------------------------------------------------------

export const REPLY_CHECK_FIRST_AFTER_HOURS = 4;
export const REPLY_CHECK_EVERY_HOURS = 24;
export const REPLY_CHECK_WINDOW_DAYS = 14;
/** A follow-up is asked for only when the contact's conversation was read within this many hours and, after the delivery of the message it follows, nothing new was found. */
export const REPLY_FOLLOW_UP_CLEAN_CHECK_HOURS = 24;
export const REPLY_RETENTION_DAYS = 30;

// ---------------------------------------------------------------------------------------------------------------------
// Classes, hand-over reasons and states
// ---------------------------------------------------------------------------------------------------------------------

export const REPLY_CLASSES = ["INTERESTED", "QUESTION", "NOT_NOW", "NOT_INTERESTED", "UNSUBSCRIBE", "COMPLAINT", "MEETING_CONFIRMED", "OTHER"] as const;
export const ReplyClass = z.enum(REPLY_CLASSES);
export type ReplyClass = z.infer<typeof ReplyClass>;
/** The only classes the system may answer. */
export const REPLY_ANSWERABLE_CLASSES: readonly ReplyClass[] = ["INTERESTED", "QUESTION"];
/** Classes that end the conversation: nothing more is written to this person (a follow-up is never asked for either). */
export const REPLY_CLOSING_CLASSES: readonly ReplyClass[] = ["NOT_NOW", "NOT_INTERESTED", "UNSUBSCRIBE", "COMPLAINT", "MEETING_CONFIRMED"];
/** Classes whose reply makes the contact `do_not_contact` and suppresses the company. */
export const REPLY_STOP_CLASSES: readonly ReplyClass[] = ["UNSUBSCRIBE", "COMPLAINT"];

/** Why a reply is handed to a person. Fixed words; the screens show `HAND_OVER_WORDS`. */
export const HAND_OVER_REASONS = [
  "PRICE_OR_CONTRACT", // money, a discount, a contract term, terms of service, an NDA
  "LEGAL_OR_PRIVACY", // a lawyer, the law, GDPR, personal data, privacy, a data request
  "ARE_YOU_A_BOT", // the person asks whether a human or a bot, an AI, or an automated tool wrote to them
  "COMPLAINT", // a complaint or an angry reply
  "NOT_ENGLISH", // the reply is not in English (this version writes English only)
  "UNCLEAR", // the reply cannot be understood or is off topic
  "AI_UNSURE", // the AI says it is not confident, or its answer was not valid
  "TURN_LIMIT", // the thread already has `AUTOPILOT_REPLY_TURN_LIMIT` answers
  "SPECIAL_REQUEST", // the person asks for something the system must not do: a call right now, an attachment, personal details, a different channel
  "NOT_ALLOWED", // the company or the person may not be written to by the system (blocked, suppressed, on hold, Germany or a blank country, do not contact)
  "CANNOT_RECORD", // the reply confirms a meeting but the system has no recorded message to attach the meeting to
  "ANSWERING_OFF", // an interested reply or a question, but answering is switched off or no booking link is saved: a person should reply (so an interested prospect is never left unseen)
] as const;
export const HandOverReason = z.enum(HAND_OVER_REASONS);
export type HandOverReason = z.infer<typeof HandOverReason>;
export const HAND_OVER_WORDS: Readonly<Record<HandOverReason, string>> = {
  PRICE_OR_CONTRACT: "They ask about price, a discount or a contract.",
  LEGAL_OR_PRIVACY: "They mention legal or privacy matters.",
  ARE_YOU_A_BOT: "They ask whether a person or a machine is writing.",
  COMPLAINT: "They complained.",
  NOT_ENGLISH: "The reply is not in English.",
  UNCLEAR: "The reply is unclear or off topic.",
  AI_UNSURE: "The assistant was not sure how to read this reply.",
  TURN_LIMIT: "The conversation already had the most automatic answers it may have.",
  SPECIAL_REQUEST: "They asked for something only a person should do.",
  NOT_ALLOWED: "Autopilot may not write to this company or person, so a person should look.",
  CANNOT_RECORD: "They confirmed a meeting, but Autopilot could not record it by itself.",
  ANSWERING_OFF: "They are interested or asked a question, and automatic answers are off. Please reply to them yourself.",
};

/** NEW: stored, not classified. CLASSIFIED: has a class and waits for the system's next step. ANSWERED: an answer draft exists (released, held or delivered). HANDED_OVER: a person must act. CLOSED: nothing more to do. */
export const REPLY_STATES = ["NEW", "CLASSIFIED", "ANSWERED", "HANDED_OVER", "CLOSED"] as const;
export const ReplyState = z.enum(REPLY_STATES);
export type ReplyState = z.infer<typeof ReplyState>;
export const REPLY_TRANSITIONS: Readonly<Record<ReplyState, readonly ReplyState[]>> = {
  NEW: ["CLASSIFIED", "HANDED_OVER", "CLOSED"],
  CLASSIFIED: ["ANSWERED", "HANDED_OVER", "CLOSED"],
  ANSWERED: ["HANDED_OVER", "CLOSED"],
  HANDED_OVER: ["CLOSED"],
  CLOSED: [],
};
export function replyMoveAllowed(from: ReplyState, to: ReplyState): boolean {
  return REPLY_TRANSITIONS[from].includes(to);
}

// ---------------------------------------------------------------------------------------------------------------------
// The AI's two jobs (the server checks every field; the AI never decides a state, a limit or a send)
// ---------------------------------------------------------------------------------------------------------------------

/** What the AI returns when it classifies one reply. `class` must be a REPLY_CLASSES value; `hand_over` may only add reasons; the code adds its own and the STOP rules override the class. */
export const AiReplyClassification = z
  .object({
    class: ReplyClass,
    hand_over: z.array(HandOverReason).max(4),
    confident: z.boolean(),
  })
  .strict();
export type AiReplyClassification = z.infer<typeof AiReplyClassification>;

export const AUTOPILOT_REPLY_MAX_CHARS = 600;
/** The most answers the system sends in one conversation before a person is told (kickoff open decision 4). */
export const AUTOPILOT_REPLY_TURN_LIMIT = 4;
/** What the AI returns when it writes an answer. `answerable` false means "I cannot answer this from the facts I was given" and hands over. */
export const AiReplyDraft = z
  .object({
    text: z.string().trim().min(1).max(AUTOPILOT_REPLY_MAX_CHARS),
    uses_booking_link: z.boolean(),
    answerable: z.boolean(),
  })
  .strict();
export type AiReplyDraft = z.infer<typeof AiReplyDraft>;

/**
 * The ANSWER rules (A1 to A10, so they are never mixed up with the validator rules V1 to V7 or the PRD's business rules R1 to R15) the code applies to every answer text (`lib/domain/reply-rules.ts`; every one is a plain check with a test; a failure makes the draft's validator result fail, so it cannot be
 * released): A1 no link except the organization's booking link, at most once; A2 no amount of money, percentage discount or currency word; A3 no promise words (guarantee, promise, will definitely,
 * free of charge, no obligation); A4 none of the hand-over words (price, contract, legal, privacy, bot); A5 no claim to be a person or to be a machine; A6 no attachment words or request for personal
 * data (phone, address, email, ID); A7 at most `AUTOPILOT_REPLY_MAX_CHARS` (600) characters and no more than six lines; A8 every product fact stated is in the stored evidence or the offer; A9 the reply
 * contains no text copied from the prospect's reply longer than 12 words; A10 the text is English.
 */
export const ANSWER_RULES = ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10"] as const;
/** The words a rule failure shows (draft.ts DRAFT_RULE_TEXT uses these for A1 to A10). */
export const ANSWER_RULE_TEXT: Readonly<Record<(typeof ANSWER_RULES)[number], string>> = {
  A1: "The only link is the booking link, at most once.",
  A2: "No price, amount of money, discount or currency.",
  A3: "No promise, guarantee or free-of-charge claim.",
  A4: "No words about price, contracts, legal or privacy matters, or about bots.",
  A5: "It does not claim to be a person or a machine.",
  A6: "It does not ask for or offer personal details, attachments or another channel.",
  A7: "It is short: at most 600 characters and six lines.",
  A8: "Every fact about the product comes from the stored evidence or the offer.",
  A9: "It does not copy long text from the prospect's reply.",
  A10: "It is written in English.",
};

// ---------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------

export const REPLY_FILTERS = ["needs_you", "all"] as const;
export const REPLY_LIST_MAX = 50;
export const ReplyQuery = z
  .object({
    filter: z.enum(REPLY_FILTERS).default("needs_you"),
    limit: z.coerce.number().int().min(1).max(REPLY_LIST_MAX).default(20),
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict();
export type ReplyQuery = z.infer<typeof ReplyQuery>;

/** One stored reply, for Reviewer and Admin. `text` and `contact_name` are PERSONAL DATA: this screen is the only place they are shown. `text` is null once the retention time has passed. */
export const ReplyView = z.object({
  id: z.string().min(1),
  company: CompanyRef,
  contact_id: z.string().min(1),
  contact_name: z.string(),
  received_at: IsoDateTime,
  text: z.string().max(LINKEDIN_REPLY_TEXT_MAX_CHARS).nullable(),
  state: ReplyState,
  class: ReplyClass.nullable(),
  hand_over: z.array(HandOverReason),
  /** The draft (sequence 3) that answers this reply, when the system wrote one. */
  answer_draft_id: z.string().nullable(),
  expires_at: IsoDateTime,
});
export type ReplyView = z.infer<typeof ReplyView>;
export const ReplyList = z.object({ items: z.array(ReplyView), next_cursor: z.string().nullable(), total: Count });
export type ReplyList = z.infer<typeof ReplyList>;

/** The one change a person may make: the reply was dealt with on LinkedIn (state CLOSED, audited by id). */
export const REPLY_PATCH_ACTIONS = ["HANDLED"] as const;
export const ReplyPatch = z.object({ action: z.enum(REPLY_PATCH_ACTIONS) }).strict();
export type ReplyPatch = z.infer<typeof ReplyPatch>;

/**
 * Audit actions of F3 and F4 (details are ids, codes and counts only; `actor` null and `details.actor_kind` "autopilot" for what the system does). They are a list of their own: `M5_AUDIT_ACTIONS`
 * keeps its ban on the words SEND, SENT, AUTO, ALL, MANY and BULK.
 */
export const REPLY_AUDIT_ACTIONS = [
  "REPLIES_READ", // a conversation was read: contact id, how many new texts (a count)
  "REPLY_CLASSIFIED", // reply id, class, class source (rule or ai)
  "REPLY_HANDED_OVER", // reply id and the reason codes
  "REPLY_ANSWER_WRITTEN", // reply id and draft id
  "REPLY_HANDLED", // a person closed it: reply id
  "CONTACT_STOPPED", // the contact asked to be left alone: contact id, company id and the class
  "MEETING_RECORDED", // the outcome MEETING was set by the system: outreach id, reply id
  "REPLIES_PURGED", // the retention job removed texts: a count
] as const;
export type ReplyAuditAction = (typeof REPLY_AUDIT_ACTIONS)[number];
