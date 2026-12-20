/**
 * Pure helpers of the LinkedIn companion screens (CR-016 phase E2; contract: lib/contracts/linkedin.ts, design: project-docs/cr016-kickoff.md). No React here, so every rule
 * that decides what a screen shows is tested without a browser. Owner: WS-FE.
 *
 * What the server decides, the screen only shows. The words of the states, the sentences of the codes and the settings form live here. A contact's name and profile link are
 * personal data: nothing in this file builds a sentence out of one, and the bell never carries one.
 *
 * The companion is a small program on the person's own computer. It sends only what a person approved and queued. This product's own server never talks to LinkedIn.
 */
import {
  CONNECTION_STATE_LABEL,
  LINKEDIN_COMPANY_BLOCKED_MESSAGE,
  LINKEDIN_CONTACTS_PER_COMPANY_MAX,
  LINKEDIN_DISABLED_MESSAGE,
  LINKEDIN_KILLED_MESSAGE,
  LINKEDIN_NOT_CONNECTED_MESSAGE,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_LIMIT_DEFAULTS,
  LINKEDIN_MIN_GAP_FLOOR,
  LINKEDIN_PAUSED_MESSAGE,
  LINKEDIN_REREQUEST_BLOCKED_MESSAGE,
  LINKEDIN_REREQUEST_BLOCK_DAYS,
  LinkedinSettingsInput,
  PERSON_CONNECTION_TARGETS,
  type ConnectionState,
  type LinkedinHomeNumbers,
  type LinkedinLimits,
  type LinkedinSettingsView,
  type LinkedinUsage,
  type NeedsPersonCode,
  type PauseReason,
  type TaskKind,
  type TaskState,
  type TaskView,
  type ContactView,
} from "@/lib/contracts/linkedin";
import { CANCEL_MESSAGE, isCancelCode } from "@/lib/domain/linkedin-codes";

export type LinkedinTone = "success" | "info" | "neutral" | "warning" | "danger";

// ---------------------------------------------------------------------------------------------------------------------
// Where things are
// ---------------------------------------------------------------------------------------------------------------------

export const LINKEDIN_QUEUE_HREF = "/linkedin";
export const CONNECTIONS_HREF = "/connections";
export const LINKEDIN_SETTINGS_HREF = "/settings/linkedin";
/** The id of the contacts card on the company page (the approval view links to it when a company has no contact yet). */
export const LINKEDIN_CONTACTS_ANCHOR = "linkedin-contacts";
export const linkedinQueueHref = (filter: LinkedinQueueFilter = "all"): string => (filter === "all" ? LINKEDIN_QUEUE_HREF : `${LINKEDIN_QUEUE_HREF}?state=${filter}`);
export const linkedinContactsHref = (companyId: string): string => `/companies/${encodeURIComponent(companyId)}#${LINKEDIN_CONTACTS_ANCHOR}`;
export const linkedinCompanyHref = (companyId: string): string => `/companies/${encodeURIComponent(companyId)}`;
/** The approval view of a draft (where a message is queued, and where a delivery that is not certain is marked as sent by hand). */
export const linkedinDraftHref = (draftId: string): string => `/approvals/${encodeURIComponent(draftId)}`;

// ---------------------------------------------------------------------------------------------------------------------
// Who may do what (the server checks every role again)
// ---------------------------------------------------------------------------------------------------------------------

/** Contacts, the queue and every button that queues something: Reviewer or Admin (a contact's name is personal data). */
export const CONTACTS_FOR_REVIEWERS_NOTE = "Contacts for the LinkedIn companion are for Reviewers and Admins only. They hold people's names, so a Researcher does not see them.";
export const QUEUE_FOR_REVIEWERS_NOTE = "The LinkedIn queue names the people who are contacted, so it is for Reviewers and Admins only. The numbers below show how much is waiting.";
export const SETTINGS_VIEW_ONLY_NOTE = "You can read these settings and today's numbers. Only an Admin can change them.";
export const DEVICES_FOR_ADMINS_NOTE = "Only an Admin sees the list of paired computers and creates pairing codes.";

// ---------------------------------------------------------------------------------------------------------------------
// The companion's state as a whole (settings view): off, stopped, paused or on
// ---------------------------------------------------------------------------------------------------------------------

export type CompanionStatusKey = "OFF" | "STOPPED" | "PAUSED" | "ON";

export interface CompanionStatus {
  key: CompanionStatusKey;
  label: string;
  tone: LinkedinTone;
  /** One sentence in plain words. */
  text: string;
}

export const PAUSE_REASON_WORDS: Record<PauseReason, string> = {
  MANUAL: "An Admin paused it.",
  NEEDS_PERSON: "It stopped because a person is needed.",
  REPEATED_FAILURES: "It stopped after three tasks in a row failed.",
};

/** The order is the server's (feature off, kill switch, paused). Anything else is on. */
export function companionStatus(s: Pick<LinkedinSettingsView, "enabled" | "paused" | "pause_reason" | "kill_switch">): CompanionStatus {
  if (!s.enabled) return { key: "OFF", label: "Off", tone: "neutral", text: LINKEDIN_DISABLED_MESSAGE };
  if (s.kill_switch) return { key: "STOPPED", label: "Stopped", tone: "danger", text: LINKEDIN_KILLED_MESSAGE };
  if (s.paused) return { key: "PAUSED", label: "Paused", tone: "warning", text: s.pause_reason ? `${LINKEDIN_PAUSED_MESSAGE} ${PAUSE_REASON_WORDS[s.pause_reason]}` : LINKEDIN_PAUSED_MESSAGE };
  return { key: "ON", label: "On", tone: "success", text: "The companion works through the queue within the limits below." };
}

/** Why nothing can be queued right now (the three fixed sentences, in the server's order), or null when the switch, the kill switch and the pause allow it. */
export function queueBlockReason(s: Pick<LinkedinSettingsView, "enabled" | "paused" | "kill_switch"> | null): string | null {
  if (!s) return null;
  if (!s.enabled) return LINKEDIN_DISABLED_MESSAGE;
  if (s.kill_switch) return LINKEDIN_KILLED_MESSAGE;
  if (s.paused) return LINKEDIN_PAUSED_MESSAGE;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// A contact's connection state (K1)
// ---------------------------------------------------------------------------------------------------------------------

export interface ConnectionInfo {
  label: string;
  tone: LinkedinTone;
  /** What it means and what happens next, in one or two sentences. */
  description: string;
}

export const CONNECTION_INFO: Record<ConnectionState, ConnectionInfo> = {
  NOT_CONNECTED: {
    label: CONNECTION_STATE_LABEL.NOT_CONNECTED,
    tone: "neutral",
    description: "You are not connected to this person on LinkedIn yet. A message can only go to a person who accepted your connection request.",
  },
  REQUEST_QUEUED: {
    label: CONNECTION_STATE_LABEL.REQUEST_QUEUED,
    tone: "info",
    description: "The connection request is queued. The companion on your computer sends it when it is the right time.",
  },
  REQUEST_PENDING: {
    label: CONNECTION_STATE_LABEL.REQUEST_PENDING,
    tone: "info",
    description: "The request went out. The companion looks about once a day whether the person accepted it.",
  },
  CONNECTED: {
    label: CONNECTION_STATE_LABEL.CONNECTED,
    tone: "success",
    description: "You are connected. An approved message can be queued for this person.",
  },
  NOT_ACCEPTED: {
    label: CONNECTION_STATE_LABEL.NOT_ACCEPTED,
    tone: "warning",
    description: "The request was not accepted in time. You can try another contact, or ask this person again after a while.",
  },
  UNKNOWN: {
    label: CONNECTION_STATE_LABEL.UNKNOWN,
    tone: "warning",
    description: "The companion could not tell whether the request was accepted. Look on LinkedIn, then correct the state yourself if you know.",
  },
};

/** The two states a person may set (and never while a connection request is queued). The words say what the person is telling us. */
export const CORRECTION_CHOICES: readonly { value: (typeof PERSON_CONNECTION_TARGETS)[number]; label: string }[] = [
  { value: "CONNECTED", label: "I am connected to them" },
  { value: "NOT_CONNECTED", label: "I am not connected to them" },
];

/** The choices of the "correct the state" box for a contact: the two targets, without the one the contact is already in. */
export function correctionChoices(state: ConnectionState): { value: string; label: string }[] {
  return [{ value: "", label: "Correct the state" }, ...CORRECTION_CHOICES.filter((c) => c.value !== state)];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether "Send connection request" is offered for a contact, and if not why (a sentence). The server decides again. NOT_CONNECTED: yes. NOT_ACCEPTED or UNKNOWN: yes only
 * after the 90 days since the last request (K4). A request that is queued, pending or accepted needs no new request.
 */
export type ConnectGate = { kind: "ready" } | { kind: "blocked"; reason: string } | { kind: "none" };

export function connectGate(c: Pick<ContactView, "connection_state" | "last_request_at">, now: Date): ConnectGate {
  switch (c.connection_state) {
    case "NOT_CONNECTED":
      return { kind: "ready" };
    case "NOT_ACCEPTED":
    case "UNKNOWN": {
      if (c.last_request_at === null) return { kind: "ready" };
      const since = now.getTime() - new Date(c.last_request_at).getTime();
      return since >= LINKEDIN_REREQUEST_BLOCK_DAYS * DAY_MS ? { kind: "ready" } : { kind: "blocked", reason: LINKEDIN_REREQUEST_BLOCKED_MESSAGE };
    }
    default:
      return { kind: "none" };
  }
}

/** What a MESSAGE queued for a contact in this state does: `now` (the contact is connected), `waits` (it waits for the acceptance) or `refused`. */
export type MessagePlan = "now" | "waits" | "refused";
export function messagePlan(state: ConnectionState): MessagePlan {
  if (state === "CONNECTED") return "now";
  if (state === "REQUEST_QUEUED" || state === "REQUEST_PENDING") return "waits";
  return "refused";
}

export const CONTACT_COUNT_NOTE = (n: number): string => `${n} of ${LINKEDIN_CONTACTS_PER_COMPANY_MAX} saved`;

// ---------------------------------------------------------------------------------------------------------------------
// CR-018 F2 to F4: where a contact came from, "do not contact", and the two new buttons
// ---------------------------------------------------------------------------------------------------------------------

export const CONTACT_FOUND_LABEL = "Found by the companion";
export const CONTACT_FOUND_DESCRIPTION = "The LinkedIn companion found this person in a people search. A person did not type them in.";
export const CONTACT_BY_AUTOPILOT_LABEL = "Added by Autopilot's search";
export const CONTACT_BY_AUTOPILOT_DESCRIPTION = "Autopilot asked for the search that found this person. No person saved them.";
export const DO_NOT_CONTACT_LABEL = "Do not contact";
export const DO_NOT_CONTACT_WORDS = "This person asked not to be contacted. Nothing is written to them, and their conversation is not read.";

export interface ContactBadge {
  key: "found" | "autopilot";
  label: string;
  description: string;
}

/** The badges that say where a contact came from: found by the companion's search (`source`), and added by Autopilot's search when no person is recorded (`added_by` is null). */
export function contactBadges(c: Pick<ContactView, "source" | "added_by">): ContactBadge[] {
  const out: ContactBadge[] = [];
  if (c.source === "companion_search") out.push({ key: "found", label: CONTACT_FOUND_LABEL, description: CONTACT_FOUND_DESCRIPTION });
  if (c.added_by === null) out.push({ key: "autopilot", label: CONTACT_BY_AUTOPILOT_LABEL, description: CONTACT_BY_AUTOPILOT_DESCRIPTION });
  return out;
}

export const FIND_PEOPLE_LABEL = "Find people";
export const CHECK_REPLIES_LABEL = "Check for replies";
export const FIND_PEOPLE_QUEUED = "Queued. The companion looks for people at this company when it is the right time, within your limits.";
export const CHECK_REPLIES_QUEUED = "Queued. The companion reads this conversation when it is the right time, within your limits.";
export const FIND_PEOPLE_NOTE = "Asks the companion on your computer to search LinkedIn for people at this company. It saves what it finds as contacts. It writes to no one.";
export const CHECK_REPLIES_DO_NOT_CONTACT = "This person asked not to be contacted, so their conversation is not read.";

/**
 * Why "Find people" cannot be used now: the company's own state first, then the companion (off, stopped or paused). null when it can. `queueReason` is what the contacts card already
 * works out for every queued task (`companyBlockReason` then `queueBlockReason`); the server checks again and answers with its own sentence.
 */
export const findPeopleReason = (queueReason: string | null): string | null => queueReason;

/** Why "Check for replies" is off for one contact: the contact asked not to be contacted, or the same reason as every queued task. null when it can be used. */
export function checkRepliesReason(c: Pick<ContactView, "do_not_contact">, queueReason: string | null): string | null {
  if (c.do_not_contact === true) return CHECK_REPLIES_DO_NOT_CONTACT;
  return queueReason;
}

// ---------------------------------------------------------------------------------------------------------------------
// The profile link, as a plain link the person's own browser opens (the server never fetches it)
// ---------------------------------------------------------------------------------------------------------------------

/** True for an address that is safe to put in a link: `https://` only (the server stores the normalised form; anything else is shown as plain text). */
export const isSafeLink = (url: string): boolean => /^https:\/\/[^\s]+$/i.test(url);

/** The link as the person reads it: without `https://`. */
export const linkText = (url: string): string => url.replace(/^https:\/\//i, "");

// ---------------------------------------------------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------------------------------------------------

export const TASK_KIND_LABEL: Record<TaskKind, string> = {
  CONNECT: "Connection request",
  CHECK_CONNECTION: "Connection check",
  MESSAGE: "Message",
  // CR-018 F2 to F4: the people search of a company and the reading of a contact's conversation.
  FIND_CONTACTS: "People search",
  CHECK_REPLY: "Reading replies",
};

export interface TaskStateInfo {
  label: string;
  tone: LinkedinTone;
  description: string;
}

export const TASK_STATE_INFO: Record<TaskState, TaskStateInfo> = {
  QUEUED: { label: "Waiting for the companion", tone: "info", description: "The companion on your computer takes it when it is the right time." },
  WAITING_FOR_CONNECTION: { label: "Waiting for them to accept", tone: "info", description: "The message goes out after the contact accepts your connection request, and after the waiting days set in Settings." },
  CLAIMED: { label: "The companion is working on it", tone: "info", description: "The companion has taken this task and is working on it now." },
  COMPLETED: { label: "Done", tone: "success", description: "The companion finished this task." },
  FAILED: { label: "Failed", tone: "danger", description: "The task failed. Nothing was done on LinkedIn." },
  CANCELLED: { label: "Cancelled", tone: "neutral", description: "The task was cancelled and will not run." },
  NEEDS_PERSON: { label: "A person is needed", tone: "warning", description: "The companion stopped. A person must look at LinkedIn first." },
};

/** Tasks the companion has not finished yet: they can still change, and only QUEUED and WAITING ones can be cancelled. */
export const TASK_ACTIVE_STATES: readonly TaskState[] = ["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED"];
export const isActiveTask = (t: Pick<TaskView, "state">): boolean => TASK_ACTIVE_STATES.includes(t.state);
export const canCancelTask = (t: Pick<TaskView, "state">): boolean => t.state === "QUEUED" || t.state === "WAITING_FOR_CONNECTION";

/** The words for a result the companion reported as done. */
export const DONE_WORDS: Record<string, string> = {
  REQUESTED: "The connection request was sent.",
  ALREADY_PENDING: "A request was already waiting for this person.",
  ALREADY_CONNECTED: "You were already connected to this person.",
  ACCEPTED: "The person accepted your request.",
  STILL_PENDING: "The request is still waiting to be accepted.",
  NOT_CONNECTED: "You are not connected: the request was declined or withdrawn.",
  UNKNOWN: "The companion could not tell whether the request was accepted.",
  DELIVERED: "The message was delivered.",
  // CR-018 F2 to F4: the people search and the reading of replies.
  FOUND: "The search found people. They are saved as contacts.",
  NONE_FOUND: "The search found no one new.",
  NEW_MESSAGES: "New replies were found.",
  NO_NEW_MESSAGES: "There are no new replies.",
  NO_THREAD: "There is no conversation with this person yet.",
};

/** The words for a failure the companion or the server reported. Nothing happened on LinkedIn in any of them (a message that may have gone out is "a person is needed"). */
export const FAILURE_WORDS: Record<string, string> = {
  TIMEOUT: "LinkedIn took too long to answer. Nothing was done on LinkedIn.",
  UNEXPECTED_ERROR: "Something unexpected stopped the companion. Nothing was done on LinkedIn.",
  LEASE_LOST: "The companion ran out of time before it finished, so it stopped. Nothing was done on LinkedIn.",
  CONTACT_NOT_QUALIFIED: "Autopilot could not verify an available decision-maker at this company. No outreach was sent.",
};

export interface NeedsPersonWords {
  /** The code in a few words (a chip). */
  short: string;
  /** One sentence for the bell. */
  bell: string;
  /** What happened and what the person does, for the queue. */
  long: string;
}

/**
 * The fixed code the companion reported when it stopped, in plain words (D6). Every one of them pauses the companion until a person has looked at LinkedIn and an Admin resumes.
 * The companion never tries to get past a login, a check or a limit.
 */
export const NEEDS_PERSON_WORDS: Record<NeedsPersonCode, NeedsPersonWords> = {
  LOGIN_NEEDED: {
    short: "Login needed",
    bell: "Login needed. Log in to LinkedIn in the companion's window.",
    long: "LinkedIn asked for a login in the companion's browser window. Log in there yourself. The companion never types a password.",
  },
  CHALLENGE_SHOWN: {
    short: "Security check shown",
    bell: "LinkedIn showed a security check. Complete it yourself on LinkedIn.",
    long: "LinkedIn showed a security check in the companion's browser window. Complete it yourself. The companion never tries to get past it.",
  },
  RESTRICTION_NOTICE: {
    short: "Restriction notice",
    bell: "LinkedIn showed a restriction notice. Read it on LinkedIn.",
    long: "LinkedIn showed a notice that the account is restricted. Read it on LinkedIn yourself and decide how to go on. Consider lowering the limits in Settings.",
  },
  RATE_LIMIT_MESSAGE: {
    short: "Rate-limit message",
    bell: "LinkedIn said a limit was reached. Wait before going on.",
    long: "LinkedIn said a limit was reached. Wait a while before an Admin resumes the companion, and consider lowering the limits in Settings.",
  },
  PAGE_NOT_AS_EXPECTED: {
    short: "Page not as expected",
    bell: "The LinkedIn page was not as the companion expected.",
    long: "The LinkedIn page did not look the way the companion expected, so it stopped. Look at the page in the companion's browser window.",
  },
  MESSAGE_BOX_NOT_FOUND: {
    short: "Message box not found",
    bell: "The companion could not find the message box.",
    long: "The companion could not find the box to write the message in. Look at the contact's page in the companion's browser window.",
  },
  CONTACT_NOT_FOUND: {
    short: "Contact not found",
    bell: "The companion could not find the contact. Check the saved link.",
    long: "The companion could not find this contact's profile. Check the saved link on the company page.",
  },
  DELIVERY_UNKNOWN: {
    short: "Delivery unknown",
    bell: "Delivery unknown: the message may or may not have gone out. Look at the conversation on LinkedIn. If it is there, mark the draft as sent by hand.",
    long: "The message may or may not have gone out. Look at the conversation on LinkedIn. If the message is there, mark the draft as sent by hand. The companion will not send it again.",
  },
};

/** The explanation shown with the Resume button (queue page). */
export const RESUME_EXPLANATION = "A person must look at LinkedIn first. Open LinkedIn in the companion's browser window, deal with what it shows, then resume.";

export interface TaskReason {
  tone: LinkedinTone;
  text: string;
}

/** The plain reason a task ended as it did (a person is needed, cancelled, failed), or what a waiting task waits for. null when there is nothing to add. */
export function taskReason(t: Pick<TaskView, "state" | "result_code" | "needs_person_code" | "kind">): TaskReason | null {
  switch (t.state) {
    case "NEEDS_PERSON": {
      const words = t.needs_person_code ? NEEDS_PERSON_WORDS[t.needs_person_code as NeedsPersonCode] : undefined;
      return { tone: "warning", text: words ? words.long : "The companion stopped. A person must look at LinkedIn first." };
    }
    case "CANCELLED":
      return { tone: "neutral", text: isCancelCode(t.result_code) ? CANCEL_MESSAGE[t.result_code] : "This task was cancelled and did not run." };
    case "FAILED":
      return { tone: "danger", text: (t.result_code ? FAILURE_WORDS[t.result_code] : undefined) ?? "The task failed. Nothing was done on LinkedIn." };
    case "COMPLETED":
      return t.result_code && DONE_WORDS[t.result_code] ? { tone: "success", text: DONE_WORDS[t.result_code] } : null;
    case "WAITING_FOR_CONNECTION":
      return { tone: "info", text: TASK_STATE_INFO.WAITING_FOR_CONNECTION.description };
    default:
      return null;
  }
}

/** The task to show next to a contact: the newest one that has not finished (a waiting or queued task), or null. */
export function activeTaskOf(contactId: string, tasks: readonly TaskView[]): TaskView | null {
  let best: TaskView | null = null;
  for (const t of tasks) {
    if (t.contact_id !== contactId || !isActiveTask(t)) continue;
    if (!best || t.queued_at > best.queued_at) best = t;
  }
  return best;
}

/** One line for a contact's active task: "Connection request: waiting for the companion". */
export function taskLine(t: Pick<TaskView, "kind" | "state">): string {
  return `${TASK_KIND_LABEL[t.kind]}: ${TASK_STATE_INFO[t.state].label.toLowerCase()}`;
}

/** The newest task for a draft (any state), or null. */
export function taskOfDraft(draftId: string, tasks: readonly TaskView[]): TaskView | null {
  let best: TaskView | null = null;
  for (const t of tasks) {
    if (t.draft_id !== draftId || t.kind !== "MESSAGE") continue;
    if (!best || t.queued_at > best.queued_at) best = t;
  }
  return best;
}

// The queue page's filters (the contract's `state` query).
export type LinkedinQueueFilter = "all" | "active" | "finished";
export const QUEUE_FILTERS: readonly { value: LinkedinQueueFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "finished", label: "Finished" },
];
export function parseQueueFilter(raw: string | null | undefined): LinkedinQueueFilter {
  return raw === "active" || raw === "finished" || raw === "all" ? raw : "all";
}

/** "Queued by you" or "Queued by a teammate": the answer carries a user id, never a name. */
/**
 * Who queued a task, in words: "you", "a teammate", or, when there is no person, "Autopilot" for a request or a message (CR-018: only a person or the
 * Autopilot queues those) and "the system" for a connection check (the server makes those itself while it keeps the companion's list up to date).
 */
export const queuedByWords = (queuedBy: string | null, meId: string | null | undefined, kind?: TaskKind): string =>
  queuedBy === null ? (kind === "CHECK_CONNECTION" ? "the system" : "Autopilot") : meId && queuedBy === meId ? "you" : "a teammate";

// ---------------------------------------------------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------------------------------------------------

/** connected_companies / requested_companies in percent, one decimal at most, or null when nothing was requested (shown as "n/a"). Computed here, never by the server. */
export function acceptanceRate(n: Pick<LinkedinHomeNumbers, "requested_companies" | "connected_companies">): number | null {
  if (n.requested_companies <= 0) return null;
  return Math.round((n.connected_companies / n.requested_companies) * 1000) / 10;
}
export const acceptanceText = (rate: number | null): string => (rate === null ? "n/a" : `${rate}%`);

export interface HomeBadge {
  label: "Off" | "Stopped" | "Paused" | "On";
  tone: LinkedinTone;
}
/** The small badge of the Home card: off, stopped (kill switch), paused or on, in the server's order. */
export function homeBadge(n: Pick<LinkedinHomeNumbers, "enabled" | "paused" | "kill_switch">): HomeBadge {
  if (!n.enabled) return { label: "Off", tone: "neutral" };
  if (n.kill_switch) return { label: "Stopped", tone: "danger" };
  if (n.paused) return { label: "Paused", tone: "warning" };
  return { label: "On", tone: "success" };
}

// ---------------------------------------------------------------------------------------------------------------------
// The settings form
// ---------------------------------------------------------------------------------------------------------------------

export interface LimitField {
  key: keyof LinkedinLimits;
  label: string;
  /** Under the box: what it limits. */
  hint: string;
  min: number;
  max: number;
}

/** The limits in the order a person thinks of them (the seven of CR-016, then the three of CR-018). The ceiling next to each box is the contract's; the server enforces it again. */
export const LIMIT_FIELDS: readonly LimitField[] = [
  { key: "message_daily", label: "Messages per day", hint: "The most messages the companion sends in one calendar day.", min: 0, max: LINKEDIN_LIMIT_CEILINGS.message_daily },
  { key: "message_hourly", label: "Messages per hour", hint: "The most messages in any 60 minutes.", min: 0, max: LINKEDIN_LIMIT_CEILINGS.message_hourly },
  { key: "connect_daily", label: "Connection requests per day", hint: "The most requests in one calendar day.", min: 0, max: LINKEDIN_LIMIT_CEILINGS.connect_daily },
  { key: "connect_hourly", label: "Connection requests per hour", hint: "The most requests in any 60 minutes.", min: 0, max: LINKEDIN_LIMIT_CEILINGS.connect_hourly },
  { key: "connect_weekly", label: "Connection requests per week", hint: "The most requests in any 7 days.", min: 0, max: LINKEDIN_LIMIT_CEILINGS.connect_weekly },
  { key: "check_daily", label: "Connection checks per day", hint: "How often the companion looks whether a request was accepted.", min: 0, max: LINKEDIN_LIMIT_CEILINGS.check_daily },
  { key: "min_gap_minutes", label: "Minutes between two tasks", hint: "The least time between the end of one task and the start of the next.", min: LINKEDIN_MIN_GAP_FLOOR, max: LINKEDIN_LIMIT_CEILINGS.min_gap_minutes },
  // CR-018 F2 to F4: three more limits, for the people search and for reading replies. They are optional in the contract, so a saved value that is absent shows the default.
  { key: "search_daily", label: "People searches per day", hint: "The most times the companion searches for people in one calendar day.", min: 0, max: LINKEDIN_LIMIT_CEILINGS.search_daily },
  { key: "search_hourly", label: "People searches per hour", hint: "The most searches in any 60 minutes.", min: 0, max: LINKEDIN_LIMIT_CEILINGS.search_hourly },
  { key: "reply_check_daily", label: "Reply reads per day", hint: "How often the companion opens a conversation to read new replies in one calendar day.", min: 0, max: LINKEDIN_LIMIT_CEILINGS.reply_check_daily },
];

/** The limit to show in a box: the saved one, or the default when the saved settings do not carry it (the three CR-018 limits are optional). */
export const limitValue = (limits: LinkedinLimits, key: keyof LinkedinLimits): number => limits[key] ?? LINKEDIN_LIMIT_DEFAULTS[key];

export interface DayField {
  key: "request_expiry_days" | "message_wait_days_after_accept";
  label: string;
  hint: string;
  min: number;
  max: number;
}
/** The two waiting times (K4, K5). */
export const WAIT_FIELDS: readonly DayField[] = [
  { key: "request_expiry_days", label: "Days to wait for a request to be accepted", hint: "After this many days a request that is still open counts as not accepted.", min: 7, max: 60 },
  { key: "message_wait_days_after_accept", label: "Days to wait after acceptance before the message goes", hint: "So a message does not arrive the second a request is accepted. 0 means no wait.", min: 0, max: 14 },
];

export type SettingsFieldKey = keyof LinkedinLimits | DayField["key"] | "window_start" | "window_end" | "timezone";

/** The form holds text, because a box holds text: numbers are read and checked when the person saves. */
export interface SettingsForm {
  enabled: boolean;
  weekdays_only: boolean;
  window_start: string;
  window_end: string;
  timezone: string;
  /** Every number box, by its key. */
  numbers: Record<keyof LinkedinLimits | DayField["key"], string>;
}

export function formFromSettings(s: Pick<LinkedinSettingsView, "enabled" | "limits" | "window_start" | "window_end" | "weekdays_only" | "timezone" | "request_expiry_days" | "message_wait_days_after_accept">): SettingsForm {
  return {
    enabled: s.enabled,
    weekdays_only: s.weekdays_only,
    window_start: s.window_start,
    window_end: s.window_end,
    timezone: s.timezone,
    numbers: { ...(Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, String(limitValue(s.limits, f.key))])) as Record<keyof LinkedinLimits, string>), request_expiry_days: String(s.request_expiry_days), message_wait_days_after_accept: String(s.message_wait_days_after_accept) },
  };
}

/** True when the form is not what the server holds (the Save button stays quiet until then). */
export function formChanged(form: SettingsForm, s: Parameters<typeof formFromSettings>[0]): boolean {
  return JSON.stringify(form) !== JSON.stringify(formFromSettings(s));
}

export type SettingsErrors = Partial<Record<SettingsFieldKey, string>>;
export type SettingsCheck = { ok: true; input: LinkedinSettingsInput } | { ok: false; errors: SettingsErrors };

const range = (min: number, max: number) => `Use a whole number from ${min} to ${max}.`;

/** Plain sentence for one number box, or null when it is fine. Above the ceiling says what the ceiling is. */
export function checkNumber(raw: string, min: number, max: number): string | null {
  const text = raw.trim();
  if (!/^\d{1,4}$/.test(text)) return range(min, max);
  const n = Number(text);
  if (n > max) return `The most allowed is ${max}.`;
  if (n < min) return `The least allowed is ${min}.`;
  return null;
}

/**
 * Checks the whole form before anything is sent: every number against its own ceiling, then the contract's own schema for what only it knows (a time like 08:00, a
 * time zone the browser knows, a window that ends after it starts), with the contract's own sentences. The server checks all of it again.
 */
export function checkSettingsForm(form: SettingsForm): SettingsCheck {
  const errors: SettingsErrors = {};
  for (const f of [...LIMIT_FIELDS, ...WAIT_FIELDS]) {
    const problem = checkNumber(form.numbers[f.key], f.min, f.max);
    if (problem) errors[f.key] = problem;
  }
  if (Object.keys(errors).length === 0) {
    const n = (k: keyof SettingsForm["numbers"]) => Number(form.numbers[k].trim());
    const built = {
      enabled: form.enabled,
      limits: Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, n(f.key)])) as LinkedinLimits,
      window_start: form.window_start,
      window_end: form.window_end,
      weekdays_only: form.weekdays_only,
      timezone: form.timezone.trim(),
      request_expiry_days: n("request_expiry_days"),
      message_wait_days_after_accept: n("message_wait_days_after_accept"),
    };
    const parsed = LinkedinSettingsInput.safeParse(built);
    if (parsed.success) return { ok: true, input: parsed.data };
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[issue.path.length - 1] ?? "") as SettingsFieldKey;
      if (key && !(key in errors)) errors[key] = issue.message;
    }
  } else {
    // The window and the zone can be checked on their own, so a person sees every problem at once.
    const probe = LinkedinSettingsInput.safeParse({
      enabled: form.enabled,
      limits: { message_daily: 0, message_hourly: 0, min_gap_minutes: LINKEDIN_MIN_GAP_FLOOR, connect_daily: 0, connect_hourly: 0, connect_weekly: 0, check_daily: 0 },
      window_start: form.window_start,
      window_end: form.window_end,
      weekdays_only: form.weekdays_only,
      timezone: form.timezone.trim(),
      request_expiry_days: 21,
      message_wait_days_after_accept: 1,
    });
    if (!probe.success) {
      for (const issue of probe.error.issues) {
        const key = String(issue.path[issue.path.length - 1] ?? "") as SettingsFieldKey;
        if (key === "window_start" || key === "window_end" || key === "timezone") errors[key] ??= issue.message;
      }
    }
  }
  return { ok: false, errors };
}

/** Puts the server's own field errors (a 400 with `fields`) on the boxes they belong to. */
export function serverFieldErrors(fields: Record<string, string>): SettingsErrors {
  const out: SettingsErrors = {};
  for (const [path, message] of Object.entries(fields)) {
    const key = path.split(".").pop() as SettingsFieldKey;
    if (key) out[key] = message;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The pairing code: shown once, never again
// ---------------------------------------------------------------------------------------------------------------------

/** The hosts on this same computer that the companion accepts over plain http, and only for a test (its `--insecure-localhost` flag). */
const THIS_COMPUTER_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Shown in the command when the page is open on an address the companion would refuse (plain http on another computer, or no address at all). */
export const PAIRING_ADDRESS_PLACEHOLDER = "https://<the address of this dashboard>";

/**
 * The dashboard address for the pair command, taken from the address the person has open in the browser (`window.location.origin`, read on the client, never from stored data).
 * The companion takes https only. Plain http is accepted for this same computer (a test), with its extra flag. Anything else is `null`: the person must open the dashboard on its https address.
 */
export function pairingAddress(origin: string | null | undefined): { api: string; thisComputerOnly: boolean } | null {
  if (!origin) return null;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if (url.protocol === "https:") return { api: url.origin, thisComputerOnly: false };
  if (url.protocol === "http:" && THIS_COMPUTER_HOSTS.has(url.hostname)) return { api: url.origin, thisComputerOnly: true };
  return null;
}

/**
 * The command the person runs on their own computer, from the main project folder. The code and the address are typed into it, so it is shown as text and never put in an address
 * of this page. The companion has no default address: `--api` is required, and a plain http address on this computer also needs `--insecure-localhost`.
 */
export function pairCommand(code: string, origin: string | null | undefined): string {
  const address = pairingAddress(origin);
  return `node companion/src/cli.mjs pair ${code} --api ${address ? address.api : PAIRING_ADDRESS_PLACEHOLDER}${address?.thisComputerOnly ? " --insecure-localhost" : ""}`;
}

/** The first thing to run after pairing (the companion's own README says the same: run it first). It looks at one task, clicks nothing that connects and sends nothing. */
export const LINKEDIN_ACCOUNT_COMMAND = "node companion/src/cli.mjs account";
export const REHEARSE_COMMAND = "node companion/src/cli.mjs rehearse";
export const RUN_COMMAND = "node companion/src/cli.mjs run";

export const PAIRING_OPEN_STEP = "On your own computer, open a terminal in the main project folder, the one that holds the companion folder.";
export const PAIRING_RUN_STEP = "Run this command. It pairs the computer with this dashboard.";
export const PAIRING_LABEL_NOTE = "To give the computer a name in the list below, add --label and a name in quotes.";
export const PAIRING_THIS_COMPUTER_NOTE = "The --insecure-localhost part is for a test on this computer only. A real dashboard uses an https address and does not need it.";
export const PAIRING_NEEDS_HTTPS_NOTE = "This page is open on an address the companion does not accept. Open the dashboard on its https address and create a new code, or put that address in place of the one shown.";
export const PAIRING_REHEARSE_STEP = "After signing in, run a rehearsal. It looks at one task, clicks nothing that connects and sends nothing.";
export const PAIRING_RUN_NEXT_STEP = "Then start the companion with this command, and keep that terminal window open while it works. Press Ctrl+C once to stop it.";
export const PAIRING_README_NOTE = "All the steps are in companion/README.md.";

export const PAIRING_STEPS = (code: string, minutes: number, origin: string | null | undefined): readonly string[] => [
  PAIRING_OPEN_STEP,
  `${PAIRING_RUN_STEP} ${pairCommand(code, origin)}`,
  `Do it within ${minutes} minutes. The code works once. We will not show it again.`,
  `Open the dedicated Chrome window and sign in manually. ${LINKEDIN_ACCOUNT_COMMAND}`,
  `${PAIRING_REHEARSE_STEP} ${REHEARSE_COMMAND}`,
  `${PAIRING_RUN_NEXT_STEP} ${RUN_COMMAND}`,
];

/** What the screen keeps of a pairing code: the code itself only while it is shown. Hiding it drops it, and nothing else holds it. */
export type PairingView = { shown: { code: string; expires_at: string } } | { shown: null };
export const noPairing: PairingView = { shown: null };
export const showPairing = (created: { code: string; expires_at: string }): PairingView => ({ shown: { code: created.code, expires_at: created.expires_at } });
export const hidePairing = (): PairingView => noPairing;

/** "Last seen 5 min ago", or "Not seen yet" (a device that was paired and has not called yet). */
export function deviceSeenWords(lastSeenAgo: string | null): string {
  return lastSeenAgo === null ? "Not seen yet" : `Last seen ${lastSeenAgo}`;
}

/**
 * How long a pairing code still works, in words, or that it has expired. `now` is the browser's clock; the server checks the expiry itself when the code is used.
 */
export function pairingExpiryWords(expiresAt: string, now: Date): string {
  const left = new Date(expiresAt).getTime() - now.getTime();
  if (Number.isNaN(left) || left <= 0) return "This code has expired. Create a new one.";
  const minutes = Math.max(1, Math.ceil(left / 60_000));
  return `This code works for ${minutes} more ${minutes === 1 ? "minute" : "minutes"}, and only once.`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Today's numbers (GET /api/linkedin/usage)
// ---------------------------------------------------------------------------------------------------------------------

export interface UsageRow {
  key: string;
  label: string;
  used: number;
  limit: number;
  /** "3 of 25". */
  text: string;
  /** True when the limit is reached (the companion waits for the next day, hour or week). */
  full: boolean;
}

/** The counters against their limits, in the order a person thinks of them: the six of CR-016, then the people searches and the reply reads of CR-018. */
export function usageRows(u: Pick<LinkedinUsage, "day" | "hour" | "week" | "limits">): UsageRow[] {
  const row = (key: string, label: string, used: number, limit: number): UsageRow => ({ key, label, used, limit, text: `${used} of ${limit}`, full: limit > 0 && used >= limit });
  return [
    row("message_day", "Messages today", u.day.message, u.limits.message_daily),
    row("message_hour", "Messages this hour", u.hour.message, u.limits.message_hourly),
    row("connect_day", "Connection requests today", u.day.connect, u.limits.connect_daily),
    row("connect_hour", "Connection requests this hour", u.hour.connect, u.limits.connect_hourly),
    row("connect_week", "Connection requests this week", u.week.connect, u.limits.connect_weekly),
    row("check_day", "Connection checks today", u.day.check, u.limits.check_daily),
    row("search_day", "People searches today", u.day.search, limitValue(u.limits, "search_daily")),
    row("search_hour", "People searches this hour", u.hour.search, limitValue(u.limits, "search_hourly")),
    row("reply_check_day", "Reply reads today", u.day.reply_check, limitValue(u.limits, "reply_check_daily")),
  ];
}

/** When the next task may start, in words (`clock` is the wall-clock time in the settings time zone), or that it may start now. */
export function nextAllowedWords(nextAllowedAt: string | null, now: Date, clock: (iso: string) => string): string {
  if (nextAllowedAt === null) return "The companion may start its next task now.";
  const at = new Date(nextAllowedAt);
  if (Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) return "The companion may start its next task now.";
  return `The next task can start at ${clock(nextAllowedAt)}. A limit or the sending window is holding it back until then.`;
}

// ---------------------------------------------------------------------------------------------------------------------
// A company that nothing can be queued for
// ---------------------------------------------------------------------------------------------------------------------

/** Statuses the server refuses to queue anything for (suppressed, an existing client, a duplicate, or on hold). The server decides again; this only says why a button is off. */
export const LINKEDIN_BLOCKED_STATUSES: readonly string[] = ["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"];
export const companyBlockReason = (status: string | null | undefined): string | null => (status && LINKEDIN_BLOCKED_STATUSES.includes(status) ? LINKEDIN_COMPANY_BLOCKED_MESSAGE : null);

// ---------------------------------------------------------------------------------------------------------------------
// "Send with the LinkedIn companion" on an approved draft
// ---------------------------------------------------------------------------------------------------------------------

/** The plain consequence, said before the click (the product's server sends nothing; the companion on the person's own computer does, and only what a person approved). */
export const SEND_CONSEQUENCE = "The companion on your computer sends this message when it is the right time. You approved it.";
/** Said on the card itself, so it sits beside the older notice ("Nothing is sent by this product") without contradicting it. */
export const SEND_SERVER_NOTE = "This product's own server sends nothing. The companion is a program on your own computer, and it sends only what you approved.";
export const SEND_ONE_AT_A_TIME_NOTE = "One draft, one contact, one click. Nothing is queued in bulk.";

/** The follow-up quick picks of the queue dialog. The date counts from the day the companion delivers the message (the server sets it then), so no calendar date is shown. */
export const SEND_FOLLOW_UP_CHOICES: readonly { value: "none" | "3" | "5" | "7"; label: string; days: 3 | 5 | 7 | null }[] = [
  { value: "none", label: "No reminder", days: null },
  { value: "3", label: "3 days after it is delivered", days: 3 },
  { value: "5", label: "5 days after it is delivered", days: 5 },
  { value: "7", label: "7 days after it is delivered", days: 7 },
];

/** What queueing a message does for a contact in this state, in a sentence. `waitDays` is the "days to wait after acceptance" setting. */
export function sendPlanWords(state: ConnectionState, contactName: string, waitDays: number): string {
  switch (messagePlan(state)) {
    case "now":
      return `${contactName} is connected to you, so the message is queued for the companion now.`;
    case "waits":
      return `${contactName} has not accepted your connection request yet. The message waits for the acceptance${waitDays > 0 ? `, then goes out ${waitDays} ${waitDays === 1 ? "day" : "days"} later` : ", then goes out"}. You can cancel it while it waits.`;
    default:
      return `${LINKEDIN_NOT_CONNECTED_MESSAGE} You can do that in the LinkedIn contacts of this company (${contactName}).`;
  }
}

export type SendCardModel =
  | { kind: "hidden" }
  /** The button is offered: `reason` is null when it works, or the plain sentence why it is off. `addContact` asks for a link to the company's contacts. */
  | { kind: "button"; reason: string | null; addContact: boolean; again: TaskView | null }
  /** A task of this draft is on screen: queued, waiting, being worked on, done, or stopped for a person. No button. */
  | { kind: "task"; task: TaskView };

/**
 * What the approval view's LinkedIn card shows. The newest task of the draft wins when it is still alive (queued, waiting, being worked on), delivered, or stopped because the
 * delivery is not certain: queueing again then could send the same message twice. A failed or cancelled task is shown and the button is offered again. Anything else needs an approved
 * draft. The server decides again at the click.
 */
export function sendCardModel(input: {
  draftState: string;
  warnings: readonly string[];
  settings: Pick<LinkedinSettingsView, "enabled" | "paused" | "kill_switch"> | null;
  contactCount: number | null;
  task: TaskView | null;
}): SendCardModel {
  const { task } = input;
  if (task) {
    if (isActiveTask(task) || task.state === "COMPLETED") return { kind: "task", task };
    if (task.state === "NEEDS_PERSON" && task.needs_person_code === "DELIVERY_UNKNOWN") return { kind: "task", task };
  }
  if (input.draftState !== "APPROVED") return task ? { kind: "task", task } : { kind: "hidden" };
  const reason = queueBlockReason(input.settings) ?? (input.warnings.includes("COMPANY_ON_HOLD") ? LINKEDIN_COMPANY_BLOCKED_MESSAGE : null);
  if (reason) return { kind: "button", reason, addContact: false, again: task };
  if (input.contactCount === 0) return { kind: "button", reason: "This company has no saved LinkedIn contact yet. Add the person first.", addContact: true, again: task };
  return { kind: "button", reason: null, addContact: false, again: task };
}

/** What a task of a draft says on the approval view, in words. */
export function sendTaskWords(task: Pick<TaskView, "state" | "result_code" | "needs_person_code" | "kind">, contactName: string, waitDays: number): string {
  switch (task.state) {
    case "QUEUED":
      return `Queued for the companion. It sends this message to ${contactName} when it is the right time, within your limits.`;
    case "WAITING_FOR_CONNECTION":
      return `Waiting for ${contactName} to accept your connection request${waitDays > 0 ? `. The message goes out ${waitDays} ${waitDays === 1 ? "day" : "days"} after that` : ". Then the message goes out"}.`;
    case "CLAIMED":
      return "The companion is working on this message now.";
    case "COMPLETED":
      return `The companion delivered this message to ${contactName}.`;
    default:
      return taskReason(task)?.text ?? TASK_STATE_INFO[task.state].description;
  }
}

export interface HomeFigure {
  key: "requested" | "connected" | "rate" | "waiting" | "needs_person" | "delivered";
  label: string;
  /** The figure as shown: a whole number, a percentage ("28.6%") or "n/a". */
  value: string;
  /** One short line under the label; for "n/a" it says why. */
  note: string;
  /** Needs attention (a person is needed): the card draws it with a warning tone. */
  attention?: boolean;
}

/** The six figures of the Home card, in reading order. The rate is worked out here from the two company counts: it is not sent by the server. */
export function homeFigures(n: LinkedinHomeNumbers): HomeFigure[] {
  const rate = acceptanceRate(n);
  return [
    { key: "requested", label: "Requested", value: String(n.requested_companies), note: n.requested_companies === 1 ? "company asked to connect" : "companies asked to connect" },
    { key: "connected", label: "Connected", value: String(n.connected_companies), note: n.connected_companies === 1 ? "company with a connection" : "companies with a connection" },
    { key: "rate", label: "Acceptance rate", value: acceptanceText(rate), note: rate === null ? "no request has gone out yet" : "of the companies asked" },
    { key: "waiting", label: "Waiting", value: String(n.waiting_tasks), note: n.waiting_tasks === 1 ? "task for the companion" : "tasks for the companion" },
    { key: "needs_person", label: "Needs a person", value: String(n.needs_person_tasks), note: n.needs_person_tasks === 0 ? "nothing is stuck" : "look at the queue", attention: n.needs_person_tasks > 0 },
    { key: "delivered", label: "Delivered today", value: String(n.delivered_today), note: n.delivered_today === 1 ? "message sent today" : "messages sent today" },
  ];
}
