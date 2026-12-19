/**
 * CR-016 phase E1: the fixed codes the SERVER writes on a task it ends itself (a cancel, a refused result), and the plain sentence each one means. Pure and free of any Node module, so a
 * screen (phase E2) can import it. The contract (lib/contracts/linkedin.ts) fixes the codes the COMPANION reports (DONE, NEEDS_PERSON, FAILED); these are the others.
 *
 * `result_code` of a CANCELLED task is one of CANCEL_CODES. The sentences are the contract's fixed sentences wherever the contract has one; the rest are written here in plain words.
 * No code and no sentence ever holds a contact's name, a profile link or a message text.
 */
import {
  FOLLOW_UP_NOT_NEEDED_MESSAGE,
  LINKEDIN_COMPANY_BLOCKED_MESSAGE,
  LINKEDIN_DRAFT_CHANGED_MESSAGE,
  LINKEDIN_KILLED_MESSAGE,
  LINKEDIN_NOT_CONNECTED_MESSAGE,
  LINKEDIN_TEXT_TOO_LONG_MESSAGE,
} from "@/lib/contracts";

export const CANCEL_CODES = [
  "CANCELLED_BY_PERSON",
  "KILL_SWITCH",
  "DRAFT_CHANGED",
  "TEXT_TOO_LONG",
  "COMPANY_BLOCKED",
  "NOT_CONNECTED",
  "NOT_ACCEPTED",
  "CONTACT_CHANGED",
  "FOLLOW_UP_NOT_NEEDED",
  "QUEUER_REMOVED",
  "AUTOPILOT_STOPPED",
  "OUTREACH_NOT_QUALIFIED",
  /** CR-018 F2: a people search waited FIND_QUEUE_EXPIRY_HOURS for the companion and was never taken: the housekeeping cancels it, so the company can be searched again. */
  "QUEUE_EXPIRED",
  /** CR-018 F2: the ICP has no decision role the people search could use as a job title, so the search was not handed out. */
  "NO_TITLE_KEYWORDS",
  /** CR-018 F3: the contact asked to be left alone after the task was queued. */
  "DO_NOT_CONTACT",
  /** CR-018 F3: the conversation was closed after the task was queued. */
  "THREAD_CLOSED",
  /** CR-018 F4: automatic answers were switched off (or reading replies was, or no booking link is saved) after the answer was queued. */
  "ANSWERING_STOPPED",
  /** CR-018 F4: the booking link changed after the answer was queued, so the answer holds an old link. */
  "LINK_CHANGED",
  /** M6: the organization was cancelled (read-only for 30 days), so every task no device held yet was cancelled. */
  "ORG_CANCELLED",
] as const;
export type CancelCode = (typeof CANCEL_CODES)[number];

/**
 * The audit action of the offboarding summary row (M5b-I24): one row per removed member, counts only (`devices_revoked`, `tasks_cancelled`). It is in the contract's
 * `LINKEDIN_AUDIT_ACTIONS` (same string).
 */
export const LINKEDIN_OFFBOARDED_ACTION = "LINKEDIN_MEMBER_OFFBOARDED";

/** Why the server refused a result from a device whose token is valid (the audit row's `reason`): a closed list, never a text, a hash or a name. */
export const RESULT_REFUSAL_REASONS = ["NOT_HELD", "KIND_MISMATCH", "HASH_MISMATCH", "NOT_REHEARSAL"] as const;
export type ResultRefusalReason = (typeof RESULT_REFUSAL_REASONS)[number];

/** `result_code` the server writes when it ends a task as FAILED itself (the companion's own codes are `FAILURE_CODES` in the contract). */
export const SERVER_FAILURE_CODES = ["LEASE_LOST"] as const;
export type ServerFailureCode = (typeof SERVER_FAILURE_CODES)[number];

export const CANCEL_MESSAGE: Record<CancelCode, string> = {
  CANCELLED_BY_PERSON: "A person cancelled this task before the companion took it.",
  KILL_SWITCH: LINKEDIN_KILLED_MESSAGE,
  DRAFT_CHANGED: LINKEDIN_DRAFT_CHANGED_MESSAGE,
  TEXT_TOO_LONG: LINKEDIN_TEXT_TOO_LONG_MESSAGE,
  COMPANY_BLOCKED: LINKEDIN_COMPANY_BLOCKED_MESSAGE,
  NOT_CONNECTED: LINKEDIN_NOT_CONNECTED_MESSAGE,
  NOT_ACCEPTED: "The connection request was not accepted in time, so the message was not sent.",
  CONTACT_CHANGED: "The contact was changed after this was queued, so it was not run. Queue it again.",
  FOLLOW_UP_NOT_NEEDED: FOLLOW_UP_NOT_NEEDED_MESSAGE,
  QUEUER_REMOVED: "The person who queued this task was removed from the organization, so it was not run. Queue it again if it is still needed.",
  AUTOPILOT_STOPPED: "Autopilot was switched off or paused before the companion took this task, so it was not run. When Autopilot is resumed it queues the message again.",
  OUTREACH_NOT_QUALIFIED: "This task was stopped because Autopilot requires an ICP match, verified LinkedIn history, a clear service need, and a current LAYA score above 90%.",
  QUEUE_EXPIRED: "The companion did not take this search in time, so it was cancelled. It can be queued again.",
  NO_TITLE_KEYWORDS: "The ICP has no decision role to search for, so no people search was run. Add the roles that decide in your ICP first.",
  DO_NOT_CONTACT: "This person asked not to be contacted, so nothing more is done for them.",
  THREAD_CLOSED: "This conversation is closed, so nothing more is read or written for it.",
  ANSWERING_STOPPED: "Automatic answers were switched off, or no booking link is saved, so this answer was not run.",
  LINK_CHANGED: "The booking link changed after this answer was queued, so it was not run.",
  ORG_CANCELLED: "The organization was cancelled before the companion took this task, so it was not run.",
};

export const isCancelCode = (code: string | null): code is CancelCode => code !== null && (CANCEL_CODES as readonly string[]).includes(code);

/** Sentences the server answers with where the contract has none (plain words; no name, link or text in any of them). */
export const LINKEDIN_NO_TEXT_MESSAGE = "This draft has no text to send. Edit and approve it first.";
export const LINKEDIN_CONTACT_WORKING_MESSAGE = "The companion is working on this contact right now. Try again in a few minutes.";
export const LINKEDIN_CONTACT_COMPANY_MESSAGE = "This contact belongs to another company than the draft.";
export const LINKEDIN_DELIVERY_UNKNOWN_MESSAGE =
  "The companion could not confirm that an earlier try sent this message, so it will not send it again. Look at the conversation on LinkedIn, then send it yourself or mark the draft as sent.";
export const LINKEDIN_RESULT_NOT_HELD_MESSAGE = "This task is not claimed by this device.";
export const LINKEDIN_RESULT_NOT_REHEARSAL_MESSAGE = "This task was not claimed as a rehearsal.";
export const LINKEDIN_RESULT_REHEARSAL_ONLY_MESSAGE = "This task was handed out as a rehearsal, so only a rehearsal result is accepted.";
export const LINKEDIN_RESULT_KIND_MESSAGE = "That result does not fit this kind of task.";
export const LINKEDIN_RESULT_HASH_MESSAGE = "The text the companion reported does not match the text it was given, so nothing was recorded.";
export const LINKEDIN_DEVICE_UNKNOWN_MESSAGE = "This device is not paired or has been removed.";
export const LINKEDIN_CHANGED_MESSAGE = "This changed while you were working on it. Reload and try again.";
/** CR-018 F2: sentences for the two new kinds of task (plain words; no name, link or text in any of them). */
export const LINKEDIN_FIND_COUNTRY_MESSAGE = "Autopilot does not search for people at a company with no country or in Germany.";
export const LINKEDIN_FIND_RECENT_MESSAGE = "A people search for this company finished recently, so it is not repeated yet.";
export const LINKEDIN_FIND_SWITCH_OFF_MESSAGE = "Finding contacts is switched off in Autopilot, so it queues no people search.";
export const LINKEDIN_READ_SWITCH_OFF_MESSAGE = "Reading replies is switched off in Autopilot, so it queues no conversation read.";
export const LINKEDIN_THREAD_CLOSED_MESSAGE = "This conversation is closed, so it is not read again.";
export const LINKEDIN_NOTHING_DELIVERED_MESSAGE = "No LinkedIn message was delivered to this company yet, so there is no reply to read.";
/** CR-018 F3: a person who asked to be left alone is never queued for or written to; the link of such a contact cannot be swapped for another person's (remove the contact and add the new one). */
export const LINKEDIN_DO_NOT_CONTACT_MESSAGE = "This person asked not to be contacted, so nothing can be queued for them. You can remove the contact.";
