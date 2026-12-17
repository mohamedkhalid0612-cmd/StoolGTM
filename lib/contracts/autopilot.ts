/**
 * CR-018 phase F1: the Autopilot (project-docs/cr018-kickoff.md is the design; this file is the API and the fixed words). Written by the coordinator, 2026-12-16.
 *
 * What it is: an organization-level mode, OFF by default, in which the SYSTEM (not a person) runs the loop: it starts discovery from the active ICP, confirms and researches companies
 * inside daily numbers, asks for the first message and one follow-up, releases a draft to the LinkedIn companion when a code-enforced gate passes, and queues it. A draft that does not
 * pass the gate is HELD (never sent) and shown to a person with the plain reasons.
 *
 * Routes (no path contains "approv", "send", "deliver", "dispatch", "outreach", "bulk", "batch", "mass" or "mail": scan rules S18 and the M5 route lists):
 *   GET  /api/autopilot/settings          -> AutopilotSettingsView                  all roles
 *   PUT  /api/autopilot/settings          AutopilotSettingsInput -> AutopilotSettingsView   Admin only; turning it ON needs the typed phrase
 *   POST /api/autopilot/control           AutopilotControlInput  -> AutopilotSettingsView   Admin only (pause, resume)
 *   GET  /api/autopilot/status            -> AutopilotStatus                        all roles (numbers only)
 *   GET  /api/autopilot/held              AutopilotHeldQuery -> AutopilotHeldList   Reviewer and Admin (a Researcher gets 403)
 *   GET  /api/autopilot/summary           AutopilotSummaryQuery -> AutopilotDaySummary   all roles (numbers only)
 *   POST /api/autopilot/tick              (no body) -> AutopilotTickResult          NOT for people: a shared secret in the Authorization header (env AUTOPILOT_TICK_SECRET); 401 otherwise
 * Errors use the product's usual body (`{ error: { code, message } }`); a refusal to switch on without the phrase is 409 `AUTOPILOT_CONFIRMATION_REQUIRED`.
 *
 * Binding rules:
 *  - The system acts with no user id: `approved_by`, `queued_by`, `requested_by` stay null and the audit row carries `actor: null` and `details.actor_kind = "autopilot"`.
 *    A draft released by the system carries `approved_via = "autopilot"` (a person's approval leaves it null and the view shows "person"); only `lib/server/draft-autopilot.ts` may write it.
 *  - The gate (see `AUTOPILOT_HOLD_REASONS`) is re-checked by the server at the moment of release; nothing from a client or from the AI counts.
 *  - A company that is suppressed, blocked, on hold, or a record in Germany (F5 consent needed) is never released. The database refuses it too.
 *  - Autopilot never raises a CR-016 limit; the LinkedIn kill switch and pause stop it from sending (`AutopilotBlockedBy`); Autopilot's own switch is `enabled` (off = nothing runs).
 *  - Audit rows and every answer here hold ids, codes and counts only: never a contact's name or link, a draft's text or a reply's text.
 */
import { z } from "zod";
import { BOOKING_LINK_MAX_CHARS } from "./meetings";
import { PersonaBand } from "./status";

const IsoDateTime = z.iso.datetime({ offset: true });
const Count = z.number().int().min(0);

// ---------------------------------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------------------------------

/** The lowest reader-score band (CR-014) that may be released. HIGH means overall 75 or more and the lowest of the five readers 60 or more (`PERSONA_BAND_THRESHOLDS`). Default HIGH. */
export const AUTOPILOT_MIN_BANDS = ["HIGH", "MEDIUM"] as const;
export const AutopilotMinBand = z.enum(AUTOPILOT_MIN_BANDS);
export type AutopilotMinBand = z.infer<typeof AutopilotMinBand>;

/** The most each setting may be. Autopilot has its own numbers; it never raises a CR-016 limit (messages, requests, checks, window), which still apply on every claim. */
export const AUTOPILOT_LIMIT_CEILINGS = { discovery_runs_per_day: 5, companies_per_day: 25 } as const;
/** First-week defaults (the kickoff: 3 companies a day while the owner watches). */
export const AUTOPILOT_DEFAULTS = {
  enabled: false,
  min_band: "HIGH",
  discovery_runs_per_day: 1,
  companies_per_day: 3,
  follow_up_after_days: 5,
} as const satisfies { enabled: boolean; min_band: AutopilotMinBand; discovery_runs_per_day: number; companies_per_day: number; follow_up_after_days: number };
export const AUTOPILOT_FOLLOW_UP_DAYS = { min: 2, max: 30 } as const;
/** At most one follow-up per first message (CR-015 decision 11); Autopilot never asks for a second. At most this many automatic rewrites ("Write again") per company before the draft is held. */
export const AUTOPILOT_MAX_REWRITES = 2;
/**
 * Automatic follow-ups need to know that the prospect has not answered or asked to stop (kickoff: "a stop means nothing more is sent"). Since phase F3 the companion can read replies, so this is true
 * (the code exists). It is NOT enough on its own: an organization gets automatic follow-ups only while its `read_replies` setting is on AND the contact's conversation was read within
 * `REPLY_FOLLOW_UP_CLEAN_CHECK_HOURS` with nothing new, the thread is open and the contact is not "do not contact". With `read_replies` off Autopilot asks for no follow-up on its own; a person can still
 * write one by hand (CR-015 phase D).
 */
export const AUTOPILOT_REPLY_CHECK_READY = true;
export const AUTOPILOT_FOLLOW_UPS_WAIT_NOTE =
  "Autopilot asks for follow-ups on its own only while Read replies is on. It first reads the conversation, so it never writes again to someone who has answered or asked it to stop. With Read replies off, a person writes follow-ups by hand.";
/** Autopilot only releases drafts that the system itself asked for (no person is recorded as the requester). A draft a person asked for or edited follows the usual hand approval. */
export const AUTOPILOT_OWN_DRAFTS_NOTE = "Autopilot only releases messages it asked for itself. A message a person asked for or edited waits for that person's approval, as always.";

/** Turning Autopilot ON (off to on) needs this exact phrase in `confirmation`. */
export const AUTOPILOT_CONFIRMATION_PHRASE = "START AUTOPILOT";

export const AutopilotSettingsInput = z
  .object({
    enabled: z.boolean(),
    min_band: AutopilotMinBand,
    /** Discovery searches the system may start per day (0 = it never starts one). */
    discovery_runs_per_day: z.number().int().min(0).max(AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day),
    /** Companies the system may confirm and start researching per day (0 = none). */
    companies_per_day: z.number().int().min(0).max(AUTOPILOT_LIMIT_CEILINGS.companies_per_day),
    /** A delivered first message with no reply and no outcome gets one follow-up after this many days. */
    follow_up_after_days: z.number().int().min(AUTOPILOT_FOLLOW_UP_DAYS.min).max(AUTOPILOT_FOLLOW_UP_DAYS.max),
    /**
     * CR-018 F2 to F4, optional so an older client that omits them keeps the saved value (a new organization starts with all three off and no link).
     * `find_contacts`: the system queues people searches (FIND_CONTACTS) for researched companies that have no contact. `read_replies`: it queues conversation reads (CHECK_REPLY) and works with what they
     * return. `answer_replies`: it writes and releases answers to INTERESTED or QUESTION replies (needs `read_replies` on and a `booking_link`).
     */
    find_contacts: z.boolean().optional(),
    read_replies: z.boolean().optional(),
    answer_replies: z.boolean().optional(),
    /** The Admin's own booking page (https only, see `normalizeBookingLink`); null removes it. Omitted keeps the saved link. Answering is refused (400 VALIDATION_FAILED) while it is empty. */
    booking_link: z.string().max(BOOKING_LINK_MAX_CHARS).nullable().optional(),
    /** Required, and exactly `AUTOPILOT_CONFIRMATION_PHRASE`, only when `enabled` goes from false to true. Ignored otherwise. */
    confirmation: z.string().max(40).optional(),
  })
  .strict();
export type AutopilotSettingsInput = z.infer<typeof AutopilotSettingsInput>;

export const AUTOPILOT_PAUSE_REASONS = ["MANUAL", "SAFETY"] as const;
export const AutopilotPauseReason = z.enum(AUTOPILOT_PAUSE_REASONS);
export type AutopilotPauseReason = z.infer<typeof AutopilotPauseReason>;

export const AutopilotSettingsView = z.object({
  enabled: z.boolean(),
  min_band: AutopilotMinBand,
  discovery_runs_per_day: z.number().int().min(0),
  companies_per_day: z.number().int().min(0),
  follow_up_after_days: z.number().int().min(AUTOPILOT_FOLLOW_UP_DAYS.min),
  /** CR-018 F2 to F4: see the input. Optional in the view only so answers written before F2 still parse; the server always sends them. */
  find_contacts: z.boolean().optional(),
  read_replies: z.boolean().optional(),
  answer_replies: z.boolean().optional(),
  booking_link: z.string().max(BOOKING_LINK_MAX_CHARS).nullable().optional(),
  paused: z.boolean(),
  /** `SAFETY` is set by the system when a reply is a COMPLAINT (phase F3) and when the companion stops for a person (see the server); `MANUAL` is an Admin's pause. */
  pause_reason: AutopilotPauseReason.nullable(),
  paused_at: IsoDateTime.nullable(),
  updated_at: IsoDateTime.nullable(),
  /** The ceilings the form refuses above, so the screen never hard-codes them. */
  ceilings: z.object({ discovery_runs_per_day: z.literal(AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day), companies_per_day: z.literal(AUTOPILOT_LIMIT_CEILINGS.companies_per_day) }),
});
export type AutopilotSettingsView = z.infer<typeof AutopilotSettingsView>;

/** POST /api/autopilot/control. Resume is refused (409) while Autopilot is off. */
export const AUTOPILOT_CONTROL_ACTIONS = ["PAUSE", "RESUME"] as const;
export const AutopilotControlInput = z.object({ action: z.enum(AUTOPILOT_CONTROL_ACTIONS) }).strict();
export type AutopilotControlInput = z.infer<typeof AutopilotControlInput>;

// ---------------------------------------------------------------------------------------------------------------------
// The gate: why a draft is held
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Every reason the automatic gate can have for not releasing a draft. A draft can have several. `SCORE_NOT_READY` is a wait, not a refusal: the draft is released (or held for another
 * reason) as soon as the reader score is ready. All checks are made by the server at the moment of release.
 */
export const AUTOPILOT_HOLD_REASONS = [
  "CHECKS_NOT_PASSED", // a draft check (V1 to V6, V7 for a follow-up) did not pass on this exact version
  "SCORE_NOT_READY", // the reader score of this version is not ready yet
  "BAND_TOO_LOW", // the reader-score band is below the organization's minimum
  "COMPANY_NOT_ALLOWED", // the company is suppressed, blocked, or on hold
  "CONSENT_NEEDED", // a record in Germany: a person must confirm consent (F5)
  "NO_CONTACT", // no saved contact to write to
  "CONTACT_NOT_ALLOWED", // the contact is not connected and a request cannot be made now (blocked, expired wait, or the 90-day re-request block)
  "LIMIT_REACHED", // the daily number of releases is used up (the monthly draft limit only stops new drafts from being written; nothing is held for it)
  "COMPANION_NOT_READY", // the LinkedIn companion is off, paused, stopped, or has no paired computer
  "REWRITES_USED", // the automatic rewrites of this company are used up
  "RESEARCH_NEEDS_LOOK", // the research was flagged for instruction-like text, or was redone after this message was written: a person should look
  // CR-018 F4: only an ANSWER (sequence 3) can have these two; the other answer checks reuse CHECKS_NOT_PASSED (A1 to A10), COMPANY_NOT_ALLOWED, CONSENT_NEEDED, CONTACT_NOT_ALLOWED (do not contact, or the conversation is closed), LIMIT_REACHED and COMPANION_NOT_READY
  "NO_BOOKING_LINK", // answering is on but no booking link is saved (or it was removed after this answer was written)
  "REPLY_TURN_LIMIT", // the conversation already had the most automatic answers it may have
] as const;
export const AutopilotHoldReason = z.enum(AUTOPILOT_HOLD_REASONS);
export type AutopilotHoldReason = z.infer<typeof AutopilotHoldReason>;

/** The words the screens show. Plain; no jargon. */
export const AUTOPILOT_HOLD_WORDS: Readonly<Record<AutopilotHoldReason, string>> = {
  CHECKS_NOT_PASSED: "A check on this message did not pass, so it was not sent.",
  SCORE_NOT_READY: "Waiting for the reader score. It will go out when the score is ready and good enough.",
  BAND_TOO_LOW: "The reader score is below the level you set, so it was not sent.",
  COMPANY_NOT_ALLOWED: "This company is suppressed, blocked or on hold, so nothing is sent.",
  CONSENT_NEEDED: "This company needs a person to confirm consent first.",
  NO_CONTACT: "There is no contact saved for this company yet.",
  CONTACT_NOT_ALLOWED: "The contact cannot be written to right now (not connected, or a request was made recently).",
  LIMIT_REACHED: "Today's sending limit is used up. It will continue tomorrow, within the limits.",
  COMPANION_NOT_READY: "The LinkedIn companion is off, paused, stopped or has no paired computer.",
  REWRITES_USED: "The automatic rewrites for this company are used up. A person can write it again.",
  RESEARCH_NEEDS_LOOK: "The research for this company was flagged, or redone after this message was written, so a person should look at it first.",
  NO_BOOKING_LINK: "There is no booking link saved, so this answer was not sent.",
  REPLY_TURN_LIMIT: "The conversation already had the most automatic answers it may have. A person should take over.",
};

/** A person-facing sentence for a draft that the system released (shown in Approvals and on the company page). */
export const AUTOPILOT_RELEASED_NOTE = "Released by Autopilot: it passed every automatic check and the reader score.";
/** The sentence under the Autopilot switch. */
export const AUTOPILOT_ON_WARNING =
  "While Autopilot is on, no person approves messages. The system sends them to the LinkedIn companion on your computer when they pass every check and the reader score. You can pause it at any time.";

export const AutopilotDraftKind = z.enum(["FIRST", "FOLLOW_UP", "REPLY"]);
export type AutopilotDraftKind = z.infer<typeof AutopilotDraftKind>;

/** One draft the gate did not release. Reviewer and Admin only. No message text and no contact name. */
export const AutopilotHeldItem = z.object({
  draft_id: z.string().min(1),
  company: z.object({ id: z.string().min(1), name: z.string().max(300) }),
  draft_kind: AutopilotDraftKind,
  held_at: IsoDateTime,
  reasons: z.array(AutopilotHoldReason).min(1),
  /** The reader-score result of that version, when there is one. */
  band: PersonaBand.nullable(),
  overall: z.number().int().min(0).max(100).nullable(),
});
export type AutopilotHeldItem = z.infer<typeof AutopilotHeldItem>;

export const AUTOPILOT_HELD_PAGE_MAX = 50;
export const AutopilotHeldQuery = z.object({
  limit: z.coerce.number().int().min(1).max(AUTOPILOT_HELD_PAGE_MAX).default(20),
  cursor: z.string().min(1).max(200).optional(),
});
export type AutopilotHeldQuery = z.infer<typeof AutopilotHeldQuery>;
export const AutopilotHeldList = z.object({ items: z.array(AutopilotHeldItem), next_cursor: z.string().nullable(), total: Count });
export type AutopilotHeldList = z.infer<typeof AutopilotHeldList>;

// ---------------------------------------------------------------------------------------------------------------------
// Status and the daily summary (numbers only)
// ---------------------------------------------------------------------------------------------------------------------

/** OFF: not switched on. PAUSED: an Admin (or the system, for safety) paused it. BLOCKED: on, but the LinkedIn companion cannot send now (see `blocked_by`). RUNNING: on and able to work. */
export const AUTOPILOT_STATES = ["OFF", "PAUSED", "BLOCKED", "RUNNING"] as const;
export const AutopilotState = z.enum(AUTOPILOT_STATES);
export type AutopilotState = z.infer<typeof AutopilotState>;

export const AUTOPILOT_BLOCKED_BY = ["LINKEDIN_OFF", "LINKEDIN_PAUSED", "LINKEDIN_KILL_SWITCH", "NO_DEVICE"] as const;
export const AutopilotBlockedBy = z.enum(AUTOPILOT_BLOCKED_BY);
export type AutopilotBlockedBy = z.infer<typeof AutopilotBlockedBy>;

/** What Autopilot did on one calendar day of the organization's LinkedIn time zone. Companies count once. */
export const AutopilotDayNumbers = z.object({
  discovery_runs: Count,
  companies_started: Count, // confirmed and sent to research by the system
  drafts_written: Count, // first messages and follow-ups asked for by the system
  released: Count, // released to the companion by the gate
  held: Count, // held by the gate (a draft counts once per day however often it is re-checked)
  queued: Count, // companion tasks queued by the system (requests and messages)
  follow_ups_requested: Count,
  /** CR-018 F2 to F4, optional so older rows and answers still parse (absent means 0). */
  searches_queued: Count.optional(), // FIND_CONTACTS tasks queued by the system
  contacts_found: Count.optional(), // contacts saved from a search result
  replies_read: Count.optional(), // new reply texts stored today
  answers_written: Count.optional(), // answers (sequence 3) written by the system
  handed_over: Count.optional(), // replies handed to a person today
  meetings_booked: Count.optional(), // outcome MEETING set today (by a person or the system)
});
export type AutopilotDayNumbers = z.infer<typeof AutopilotDayNumbers>;

export const AutopilotStatus = z.object({
  state: AutopilotState,
  blocked_by: z.array(AutopilotBlockedBy),
  today: AutopilotDayNumbers,
  /** Held drafts waiting for a person (all days). */
  held_total: Count,
  /** Companies the system is waiting on because they have no saved contact yet (F2: it searches for one when `find_contacts` is on). */
  waiting_for_contact: Count,
  /** CR-018 F3/F4, optional: replies waiting for a person (state HANDED_OVER), and meetings booked (outcome MEETING) in all time. Numbers only. */
  replies_waiting: Count.optional(),
  meetings_total: Count.optional(),
  last_tick_at: IsoDateTime.nullable(),
});
export type AutopilotStatus = z.infer<typeof AutopilotStatus>;

export const AutopilotSummaryQuery = z.object({ day: z.iso.date().optional() });
export type AutopilotSummaryQuery = z.infer<typeof AutopilotSummaryQuery>;
/** GET /api/autopilot/summary: one day's numbers (default: today in the settings time zone). Later phases add replies and meetings. */
export const AutopilotDaySummary = z.object({ day: z.iso.date(), numbers: AutopilotDayNumbers });
export type AutopilotDaySummary = z.infer<typeof AutopilotDaySummary>;

/** POST /api/autopilot/tick: counts only. */
export const AutopilotTickResult = z.object({
  organizations: Count,
  discovery_runs: Count,
  companies_started: Count,
  drafts_written: Count,
  released: Count,
  held: Count,
  queued: Count,
  follow_ups_requested: Count,
  /** CR-018 F2 to F4, optional (absent means 0). */
  searches_queued: Count.optional(),
  contacts_found: Count.optional(),
  reply_checks_queued: Count.optional(),
  answers_written: Count.optional(),
  handed_over: Count.optional(),
  meetings_booked: Count.optional(),
});
export type AutopilotTickResult = z.infer<typeof AutopilotTickResult>;

// ---------------------------------------------------------------------------------------------------------------------
// Audit and who approved
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The audit actions of Autopilot (a list of its own: `M5_AUDIT_ACTIONS` keeps its ban on the words AUTO and SEND). Every row has `actor: null` for the system's actions and
 * `details.actor_kind = "autopilot"`; details are ids, codes and counts only.
 */
export const AUTOPILOT_AUDIT_ACTIONS = [
  "AUTOPILOT_SETTINGS_SAVED", // an Admin saved the settings (actor = the Admin; details: which fields changed, never free text)
  "AUTOPILOT_PAUSED",
  "AUTOPILOT_RESUMED",
  "AUTOPILOT_TICK", // one summary row per organization per tick that did something: counts
  "AUTOPILOT_DRAFT_RELEASED", // draft id, version, band, overall, kind (FIRST or FOLLOW_UP); no text
  "AUTOPILOT_DRAFT_HELD", // draft id and the reason codes; one row the first time a draft is held for a given reason set
  "AUTOPILOT_SEARCH_QUEUED", // CR-018 F2: company id (a FIND_CONTACTS task was queued by the system)
  "AUTOPILOT_REPLY_CHECK_QUEUED", // CR-018 F3: contact id (a CHECK_REPLY task was queued by the system)
] as const;
export type AutopilotAuditAction = (typeof AUTOPILOT_AUDIT_ACTIONS)[number];

/** Who approved a draft: a person, or the Autopilot gate. In the database `drafts.approved_via` is null for a draft never approved AND for a person's approval (the server leaves it null and the view says "person" when the draft has an approval time); only the Autopilot writes "autopilot". */
export const APPROVED_VIA = ["person", "autopilot"] as const;
export const ApprovedVia = z.enum(APPROVED_VIA);
export type ApprovedVia = z.infer<typeof ApprovedVia>;
