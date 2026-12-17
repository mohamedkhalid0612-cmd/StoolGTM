/**
 * CR-018 phase F3: WHEN a conversation is read, and WHEN a follow-up may be asked for. Pure rules over ids, states and times: no name, no text, no store, no clock (the caller passes `now`).
 * The numbers are the contract's (lib/contracts/replies.ts). Privacy: nothing here touches a reply text or a person's details.
 *
 * Reading (the reply-read step of the Autopilot tick queues a CHECK_REPLY task for every contact this says is due):
 *   - the contact's newest message was delivered: the first look comes `REPLY_CHECK_FIRST_AFTER_HOURS` after the delivery, then one every `REPLY_CHECK_EVERY_HOURS`, for `REPLY_CHECK_WINDOW_DAYS` days;
 *   - the window ends when the contact wrote after that message (a stored reply that is newer than the delivery): the answer step takes over from there, and its own message (a newer delivery) opens a new window;
 *   - never for a contact who asked to be left alone or whose thread is closed, never while a read is already queued or claimed, never twice within `REPLY_CHECK_RETRY_AFTER_HOURS` (a read that fails is
 *     not repeated on every pass), and never for a company that is blocked, has no country, or is in Germany (the consent rule: the system does not act there).
 *
 * Follow-up (the tick asks for ONE follow-up only after a clean read): the organization reads replies, the contact was read within `REPLY_FOLLOW_UP_CLEAN_CHECK_HOURS` of now, the contact has not written (no
 * stored reply at all), the thread is open and the contact has not asked to be left alone.
 */
import { REPLY_CHECK_EVERY_HOURS, REPLY_CHECK_FIRST_AFTER_HOURS, REPLY_CHECK_WINDOW_DAYS, REPLY_FOLLOW_UP_CLEAN_CHECK_HOURS } from "../contracts/replies";
import { isCompanyBlocked, isConsentRequired } from "./draft-facts";
import type { CompanyStatus } from "../contracts/status";

/** A read that was queued is not queued again within this many hours, whatever its end (a failing page must not use every read of the day). */
export const REPLY_CHECK_RETRY_AFTER_HOURS = 1;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** What the schedule needs about one contact. Times are ISO strings. */
export interface ReplyCheckFacts {
  company_status: CompanyStatus;
  company_country: string;
  /** When the contact's newest message was delivered. */
  delivered_at: string;
  reply_checked_at: string | null;
  thread_closed_at: string | null;
  do_not_contact: boolean;
  /** When the contact's newest stored reply was received. */
  last_reply_at: string | null;
  /** A read is queued or claimed right now. */
  live_check: boolean;
  /** When a read was last queued (any state). */
  last_check_queued_at: string | null;
}

/** The company may be worked on by the system: not blocked, with a country, and not Germany. */
export const companyReadable = (status: CompanyStatus, country: string): boolean => !isCompanyBlocked(status) && country.trim() !== "" && !isConsentRequired(country.trim());

/** True when the contact's conversation is to be read now. */
export function replyCheckDue(f: ReplyCheckFacts, now: Date): boolean {
  const at = now.getTime();
  const delivered = Date.parse(f.delivered_at);
  if (Number.isNaN(delivered) || delivered > at) return false;
  if (f.do_not_contact || f.thread_closed_at !== null || f.live_check) return false;
  if (!companyReadable(f.company_status, f.company_country)) return false;
  if (at - delivered > REPLY_CHECK_WINDOW_DAYS * DAY_MS) return false; // the window is over
  if (f.last_reply_at !== null && Date.parse(f.last_reply_at) >= delivered) return false; // the contact wrote after our message
  if (f.last_check_queued_at !== null && at - Date.parse(f.last_check_queued_at) < REPLY_CHECK_RETRY_AFTER_HOURS * HOUR_MS) return false;
  const checked = f.reply_checked_at === null ? Number.NaN : Date.parse(f.reply_checked_at);
  if (Number.isNaN(checked) || checked < delivered) return at - delivered >= REPLY_CHECK_FIRST_AFTER_HOURS * HOUR_MS; // not read since this message
  return at - checked >= REPLY_CHECK_EVERY_HOURS * HOUR_MS;
}

/** What a follow-up needs about one contact. */
export interface FollowUpReadFacts {
  reply_checked_at: string | null;
  thread_closed_at: string | null;
  do_not_contact: boolean;
  /** At least one reply of the contact is stored. */
  has_reply: boolean;
}

/** True when the conversation was read lately and nothing came back, so one follow-up may be asked for. `readReplies` is the organization's switch. */
export function cleanReadForFollowUp(readReplies: boolean, f: FollowUpReadFacts, now: Date): boolean {
  if (!readReplies || f.do_not_contact || f.thread_closed_at !== null || f.has_reply || f.reply_checked_at === null) return false;
  const checked = Date.parse(f.reply_checked_at);
  if (Number.isNaN(checked) || checked > now.getTime()) return false;
  return now.getTime() - checked <= REPLY_FOLLOW_UP_CLEAN_CHECK_HOURS * HOUR_MS;
}
