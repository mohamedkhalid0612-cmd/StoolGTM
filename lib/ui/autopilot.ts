/**
 * Pure helpers of the Autopilot screens (CR-018 phase F1; contract and fixed words: lib/contracts/autopilot.ts, design: project-docs/cr018-kickoff.md). No React here, so every rule
 * that decides what a screen shows is tested without a browser. Owner: WS-FE.
 *
 * What the server decides, the screen only shows. The words of a hold reason, the warning under the switch and the sentence of a released draft come from the contract and are never
 * rewritten here. Nothing in this file builds a sentence out of a contact's name, a link or a message's text: the answers do not carry them.
 *
 * Autopilot sends nothing itself. It releases a message to the LinkedIn companion, a small program on the person's own computer, and the companion sends it.
 */
import {
  AUTOPILOT_CONFIRMATION_PHRASE,
  AUTOPILOT_FOLLOW_UP_DAYS,
  AUTOPILOT_FOLLOW_UPS_WAIT_NOTE,
  AUTOPILOT_HELD_PAGE_MAX,
  AUTOPILOT_HOLD_WORDS,
  AUTOPILOT_OWN_DRAFTS_NOTE,
  AUTOPILOT_RELEASED_NOTE,
  AutopilotSettingsInput,
  type ApprovedVia,
  type AutopilotBlockedBy,
  type AutopilotDayNumbers,
  type AutopilotDraftKind,
  type AutopilotHeldItem,
  type AutopilotHoldReason,
  type AutopilotMinBand,
  type AutopilotPauseReason,
  type AutopilotSettingsView,
  type AutopilotState,
  type AutopilotStatus,
} from "@/lib/contracts/autopilot";
import { BOOKING_LINK_MESSAGE, normalizeBookingLink } from "@/lib/contracts/meetings";
import { REPLY_RETENTION_DAYS } from "@/lib/contracts/replies";
import { PERSONA_BAND_THRESHOLDS } from "@/lib/contracts/persona-score";
import type { PersonaBand } from "@/lib/contracts/status";
import { checkNumber, LINKEDIN_SETTINGS_HREF, type LinkedinTone } from "./linkedin";

export type AutopilotTone = LinkedinTone;

// ---------------------------------------------------------------------------------------------------------------------
// Where things are
// ---------------------------------------------------------------------------------------------------------------------

export const AUTOPILOT_HREF = "/autopilot";
/** The id of the held list on the Autopilot page (the Home card links to it). */
export const AUTOPILOT_HELD_ANCHOR = "autopilot-held";
export const autopilotHeldHref = (): string => `${AUTOPILOT_HREF}#${AUTOPILOT_HELD_ANCHOR}`;
/** Blocked by the LinkedIn companion: the page that fixes it. */
export const AUTOPILOT_COMPANION_HREF = LINKEDIN_SETTINGS_HREF;
export const autopilotCompanyHref = (companyId: string): string => `/companies/${encodeURIComponent(companyId)}`;
/** The existing page of one draft, where a person can still decide by hand. */
export const autopilotDraftHref = (draftId: string): string => `/approvals/${encodeURIComponent(draftId)}`;
/** Held drafts the page asks for at a time (the contract allows up to `AUTOPILOT_HELD_PAGE_MAX`). */
export const HELD_PAGE_SIZE = Math.min(10, AUTOPILOT_HELD_PAGE_MAX);

// ---------------------------------------------------------------------------------------------------------------------
// Who may do what (the server checks every role again)
// ---------------------------------------------------------------------------------------------------------------------

export const AUTOPILOT_VIEW_ONLY_NOTE = "You can read these settings and today's numbers. Only an Admin can change them.";
export const AUTOPILOT_ADMIN_CONTROL_NOTE = "Only an Admin can switch Autopilot on or off, pause it or resume it.";
export const AUTOPILOT_HELD_FOR_REVIEWERS_NOTE = "The held list names companies, so it is for Reviewers and Admins only. The number of held messages is shown above.";
/** Said on the Autopilot page itself, beside the older notice ("Nothing is sent by this product") without contradicting it. */
export const AUTOPILOT_SENDS_NOTHING_NOTE =
  "This product's own server sends nothing. When Autopilot releases a message, the LinkedIn companion on your own computer sends it, one at a time and within the LinkedIn limits.";
export const AUTOPILOT_HELD_STAYS_NOTE = "A held message is never sent on its own. A person can open it and approve it by hand, or write it again.";

// ---------------------------------------------------------------------------------------------------------------------
// The state as a whole: off, paused, blocked or running
// ---------------------------------------------------------------------------------------------------------------------

export interface AutopilotStateInfo {
  label: "Off" | "Paused" | "Blocked" | "Running";
  tone: AutopilotTone;
  /** One or two plain sentences. */
  text: string;
}

export const AUTOPILOT_STATE_INFO: Record<AutopilotState, AutopilotStateInfo> = {
  OFF: { label: "Off", tone: "neutral", text: "Autopilot is off, which is how every organization starts. Nothing runs by itself, and a person approves every message." },
  PAUSED: { label: "Paused", tone: "warning", text: "Autopilot is paused. It starts nothing new and releases nothing until an Admin resumes it." },
  BLOCKED: { label: "Blocked", tone: "warning", text: "Autopilot is on, but no message can go out right now because of the LinkedIn companion." },
  RUNNING: { label: "Running", tone: "success", text: "Autopilot is working inside the numbers you set. It releases a message only when it passes every automatic check." },
};

/** Why Autopilot is blocked, one sentence per reason the server named. */
export const BLOCKED_WORDS: Record<AutopilotBlockedBy, string> = {
  LINKEDIN_OFF: "The LinkedIn companion is off.",
  LINKEDIN_PAUSED: "The LinkedIn companion is paused.",
  LINKEDIN_KILL_SWITCH: "The LinkedIn companion is stopped: the kill switch is on.",
  NO_DEVICE: "The LinkedIn companion has no paired computer.",
};
export const BLOCKED_LINK_TEXT = "Open the LinkedIn companion settings";

export const PAUSE_REASON_WORDS: Record<AutopilotPauseReason, string> = {
  MANUAL: "An Admin paused it.",
  SAFETY: "Autopilot paused itself for a safety reason. Find out what happened before you resume it.",
};

export interface AutopilotStatusModel extends AutopilotStateInfo {
  key: AutopilotState;
  /** The reasons for a BLOCKED state, in the server's order; empty for every other state. */
  reasons: string[];
}

/** The state in words. The reasons are shown only while the state is BLOCKED, whatever else the answer carries. */
export function autopilotStatusModel(s: Pick<AutopilotStatus, "state" | "blocked_by">): AutopilotStatusModel {
  const info = AUTOPILOT_STATE_INFO[s.state];
  return { key: s.state, ...info, reasons: s.state === "BLOCKED" ? s.blocked_by.map((b) => BLOCKED_WORDS[b]) : [] };
}

/** The paused sentence with its reason (the settings view says who paused it). */
export function pausedWords(s: Pick<AutopilotSettingsView, "pause_reason">): string {
  return s.pause_reason ? `${AUTOPILOT_STATE_INFO.PAUSED.text} ${PAUSE_REASON_WORDS[s.pause_reason]}` : AUTOPILOT_STATE_INFO.PAUSED.text;
}

// ---------------------------------------------------------------------------------------------------------------------
// Today's numbers
// ---------------------------------------------------------------------------------------------------------------------

export interface NumberRow {
  key: keyof AutopilotDayNumbers;
  label: string;
  value: number;
  /** One short line under the label. */
  note: string;
  /** "3 of 3 today" when a daily number limits this row, otherwise null. */
  limitText: string | null;
  /** The daily number is used up. */
  full: boolean;
}

/** The seven numbers in the order the loop runs. `limits` (the saved settings) adds "x of y" to the two rows a daily number limits. */
export function dayNumberRows(n: AutopilotDayNumbers, limits?: Pick<AutopilotSettingsView, "discovery_runs_per_day" | "companies_per_day"> | null): NumberRow[] {
  const row = (key: keyof AutopilotDayNumbers, label: string, note: string, limit: number | null): NumberRow => ({
    key,
    label,
    value: n[key] ?? 0, // the F2 to F4 numbers are optional in the contract: absent means 0
    note,
    limitText: limit === null ? null : `${n[key] ?? 0} of ${limit} today`,
    full: limit !== null && limit > 0 && (n[key] ?? 0) >= limit,
  });
  return [
    row("discovery_runs", "Searches started", "for companies that fit your ICP", limits ? limits.discovery_runs_per_day : null),
    row("companies_started", "Companies started", "confirmed and sent to research", limits ? limits.companies_per_day : null),
    row("drafts_written", "Messages written", "first messages and follow-ups", null),
    row("released", "Released", "to the LinkedIn companion", null),
    row("held", "Held", "by the automatic check", null),
    row("queued", "Queued", "tasks for the companion", null),
    row("follow_ups_requested", "Follow-ups asked for", "after the days you set", null),
  ];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * CR-018 F2 to F4: the day numbers that only exist when the people and reply switches are used, as short sentences. A number the server did not send is left out (it is not shown as a made-up
 * zero); a number it sent is shown, also when it is 0. Numbers only: no company, no name, no reply text.
 */
export const DAY_SENTENCES: readonly { key: "searches_queued" | "contacts_found" | "replies_read" | "answers_written" | "handed_over" | "meetings_booked"; words: (n: number) => string }[] = [
  { key: "searches_queued", words: (n) => (n === 0 ? "No people searches were queued today." : `${plural(n, "people search was", "people searches were")} queued for the companion today.`) },
  { key: "contacts_found", words: (n) => (n === 0 ? "No new contacts were found today." : `${plural(n, "new contact was", "new contacts were")} found and saved today.`) },
  { key: "replies_read", words: (n) => (n === 0 ? "No new replies were read today." : `${plural(n, "new reply was", "new replies were")} read today.`) },
  { key: "answers_written", words: (n) => (n === 0 ? "No answers to replies were written today." : `${plural(n, "answer to a reply was", "answers to replies were")} written today.`) },
  { key: "handed_over", words: (n) => (n === 0 ? "No reply was handed over to a person today." : `${plural(n, "reply was", "replies were")} handed over to a person today.`) },
  { key: "meetings_booked", words: (n) => (n === 0 ? "No meeting was booked today." : `${plural(n, "meeting was", "meetings were")} booked today.`) },
];

/** The sentences of the F2 to F4 numbers that the answer carries, in the order the loop works. */
export function daySentences(n: AutopilotDayNumbers): string[] {
  const out: string[] = [];
  for (const row of DAY_SENTENCES) {
    const value = n[row.key];
    if (value !== undefined) out.push(row.words(value));
  }
  return out;
}
/** "Companies waiting for a contact": the sentence under the figure (the system waits for a person to save a contact; a later phase finds them). */
export const waitingForContactWords = (n: number): string => (n === 0 ? "No company is waiting for a contact." : `${plural(n, "company is", "companies are")} waiting for a saved contact to write to.`);
export const heldTotalWords = (n: number): string => (n === 0 ? "Nothing is held." : `${plural(n, "message is", "messages are")} held for a person.`);

/** "Last ran 5 min ago", or that it has not run yet. */
export function lastRanWords(at: string | null, timeAgo: (iso: string, now: Date) => string, now: Date): string {
  return at === null ? "Autopilot has not run yet." : `Last ran ${timeAgo(at, now).toLowerCase()}.`;
}

export interface HomeFigure {
  key: "started" | "released" | "queued" | "held" | "replies" | "meetings";
  label: string;
  value: string;
  note: string;
  /** Needs a person's eye: the card draws it with a warning tone. */
  attention?: boolean;
}

/** The four figures of the Home card: three of today's numbers and all the held messages. */
export function homeFigures(s: Pick<AutopilotStatus, "today" | "held_total"> & Partial<Pick<AutopilotStatus, "replies_waiting" | "meetings_total">>): HomeFigure[] {
  const figures: HomeFigure[] = [
    { key: "started", label: "Companies started", value: String(s.today.companies_started), note: "today" },
    { key: "released", label: "Released", value: String(s.today.released), note: s.today.released === 1 ? "message today" : "messages today" },
    { key: "queued", label: "Queued", value: String(s.today.queued), note: s.today.queued === 1 ? "task for the companion today" : "tasks for the companion today" },
    { key: "held", label: "Held for a person", value: String(s.held_total), note: s.held_total === 0 ? "nothing is held" : "waiting for a decision", attention: s.held_total > 0 },
  ];
  // CR-018 F3/F4: two more figures, only when the server sent them (numbers only, never a name or a reply).
  if (s.replies_waiting !== undefined) figures.push({ key: "replies", label: "Replies waiting for you", value: String(s.replies_waiting), note: repliesWaitingNote(s.replies_waiting), attention: s.replies_waiting > 0 });
  if (s.meetings_total !== undefined) figures.push({ key: "meetings", label: "Meetings booked", value: String(s.meetings_total), note: meetingsNote(s.meetings_total) });
  return figures;
}

/** The sentence under the "replies waiting" figure. */
export const repliesWaitingNote = (n: number): string => (n === 0 ? "no reply is waiting for you" : n === 1 ? "reply needs a person" : "replies need a person");
export const meetingsNote = (n: number): string => (n === 0 ? "none booked yet" : n === 1 ? "meeting in all" : "meetings in all");
/** The page where a person deals with the replies the system handed over. */
export const AUTOPILOT_REPLIES_HREF = "/replies";

// ---------------------------------------------------------------------------------------------------------------------
// Pause and Resume
// ---------------------------------------------------------------------------------------------------------------------

export type ControlAction = "PAUSE" | "RESUME";

export interface ControlModel {
  /** The one button shown: Pause while it is running, Resume while it is paused. */
  action: ControlAction;
  label: string;
  /** Why the button is off (it stays reachable, dimmed), or null when it works. */
  reason: string | null;
  /** The plain consequence, said before the click. */
  consequence: string;
}

export const PAUSE_CONSEQUENCE = "Pausing stops new messages from being released and queued at once. A task the companion already holds is finished. Nothing is lost, and you can resume at any time.";
export const RESUME_CONSEQUENCE = "Resuming lets the system start new work again: it can find and research companies, write messages and release the ones that pass every check. Messages already held stay held.";
export const PAUSE_WHILE_OFF = "Autopilot is off, so there is nothing to pause.";
export const RESUME_WHILE_OFF = "Switch Autopilot on first. It cannot be resumed while it is off.";

export function controlModel(s: Pick<AutopilotSettingsView, "enabled" | "paused">): ControlModel {
  if (s.paused) return { action: "RESUME", label: "Resume Autopilot", reason: s.enabled ? null : RESUME_WHILE_OFF, consequence: RESUME_CONSEQUENCE };
  return { action: "PAUSE", label: "Pause Autopilot", reason: s.enabled ? null : PAUSE_WHILE_OFF, consequence: PAUSE_CONSEQUENCE };
}

// ---------------------------------------------------------------------------------------------------------------------
// The switch and its typed confirmation
// ---------------------------------------------------------------------------------------------------------------------

export const SWITCH_LABEL = "Autopilot";
export const PHRASE_DIALOG_TITLE = "Switch Autopilot on?";
export const PHRASE_LABEL = `Type ${AUTOPILOT_CONFIRMATION_PHRASE} to confirm`;
export const PHRASE_CONFIRM_LABEL = "Start Autopilot";
export const PHRASE_HELP = "Type it exactly as shown, in capital letters. The button stays off until it matches.";

/** Turning ON is the only change that needs the typed phrase: from off to on (the server checks it again). */
export const needsConfirmation = (savedEnabled: boolean, wantedEnabled: boolean): boolean => !savedEnabled && wantedEnabled;

/** True when what was typed is the phrase. Spaces around it are ignored; the letters must match exactly, including capitals. */
export const phraseMatches = (typed: string): boolean => typed.trim() === AUTOPILOT_CONFIRMATION_PHRASE;

/** A hint while typing: nothing while the person is on the way to the phrase, a short sentence when the letters are right but the capitals are not, or when it has gone another way. */
export function phraseHint(typed: string): string | null {
  const t = typed.trim();
  if (t === "" || phraseMatches(t)) return null;
  if (t.toUpperCase() === AUTOPILOT_CONFIRMATION_PHRASE) return "Use capital letters, exactly as shown.";
  if (AUTOPILOT_CONFIRMATION_PHRASE.startsWith(t)) return null;
  return "That is not the phrase yet. Type it exactly as shown.";
}

// ---------------------------------------------------------------------------------------------------------------------
// The settings form
// ---------------------------------------------------------------------------------------------------------------------

export interface BandChoice {
  value: AutopilotMinBand;
  label: string;
  description: string;
}

/** The two levels the contract allows. The numbers come from the contract's thresholds, so the words never drift from what the code checks. */
export const BAND_CHOICES: readonly BandChoice[] = [
  {
    value: "HIGH",
    label: "High (recommended)",
    description: `The overall reader score is ${PERSONA_BAND_THRESHOLDS.HIGH.overall} or more, and the lowest of the five readers is ${PERSONA_BAND_THRESHOLDS.HIGH.lowest} or more.`,
  },
  {
    value: "MEDIUM",
    label: "Medium",
    description: `The overall reader score is ${PERSONA_BAND_THRESHOLDS.MEDIUM.overall} or more, and the lowest of the five readers is ${PERSONA_BAND_THRESHOLDS.MEDIUM.lowest} or more. More messages go out, and some of them fit their reader less well.`,
  },
];
export const BAND_LEGEND = "Lowest reader score that may be released";
export const BAND_NOTE = "A message below this level is held for a person. The reader score is an AI estimate from the company's public facts and your ICP. It is not a prediction of replies.";

export const bandName = (band: AutopilotMinBand | PersonaBand): string => (band === "HIGH" ? "High" : band === "MEDIUM" ? "Medium" : "Low");

export type NumberFieldKey = "discovery_runs_per_day" | "companies_per_day" | "follow_up_after_days";

export interface AutopilotNumberField {
  key: NumberFieldKey;
  label: string;
  /** Under the box: what it limits. */
  hint: string;
  min: number;
  max: number;
}

/**
 * The words under the box "Days before a follow-up" follow the SETTING Read replies, not a build flag: Autopilot asks for a follow-up on its own only while it reads replies (it reads the
 * conversation first, so it never writes again to someone who has answered or asked it to stop). With Read replies off a person writes follow-ups by hand.
 */
export const FOLLOW_UP_HINT_READING = "A first message with no reply gets one follow-up after this many days. Autopilot reads the conversation first.";
export const FOLLOW_UP_HINT_NOT_READING = "How many days Autopilot waits before a follow-up. It asks for follow-ups on its own only while Read replies is on.";
/** The line of the switch-on dialog about follow-ups when Read replies is off. */
export const FOLLOW_UPS_OFF_LINE = "No follow-ups on its own while Read replies is off. A person writes follow-ups by hand.";

/** The three number boxes. The ceilings are the view's (`view.ceilings`) and the follow-up range is the contract's; the server enforces all of them again. `readReplies` is the Read replies switch. */
export function autopilotNumberFields(ceilings: AutopilotSettingsView["ceilings"], readReplies: boolean = false): readonly AutopilotNumberField[] {
  return [
    { key: "discovery_runs_per_day", label: "Searches for companies per day", hint: "How many times a day the system may start a search for companies that fit your ICP. 0 means it never starts one.", min: 0, max: ceilings.discovery_runs_per_day },
    { key: "companies_per_day", label: "Companies per day", hint: "How many companies the system may confirm and send to research in one day. 0 means none.", min: 0, max: ceilings.companies_per_day },
    { key: "follow_up_after_days", label: "Days before a follow-up", hint: readReplies ? FOLLOW_UP_HINT_READING : FOLLOW_UP_HINT_NOT_READING, min: AUTOPILOT_FOLLOW_UP_DAYS.min, max: AUTOPILOT_FOLLOW_UP_DAYS.max },
  ];
}

/** The form holds text, because a box holds text: the numbers are read and checked when the person saves. The switch is not part of it. */
export interface AutopilotForm {
  min_band: AutopilotMinBand;
  discovery_runs_per_day: string;
  companies_per_day: string;
  follow_up_after_days: string;
}

type FormSource = Pick<AutopilotSettingsView, "min_band" | "discovery_runs_per_day" | "companies_per_day" | "follow_up_after_days">;

export function formFromSettings(s: FormSource): AutopilotForm {
  return { min_band: s.min_band, discovery_runs_per_day: String(s.discovery_runs_per_day), companies_per_day: String(s.companies_per_day), follow_up_after_days: String(s.follow_up_after_days) };
}

/** True when the form is not what the server holds (the Save button stays quiet until then). */
export const formChanged = (form: AutopilotForm, s: FormSource): boolean => JSON.stringify(form) !== JSON.stringify(formFromSettings(s));

// ---------------------------------------------------------------------------------------------------------------------
// CR-018 F2 to F4: the three people and reply switches and the booking link
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A short addition to the notice under the Autopilot switch (the contract's warning stays as it is). The three switches start off in every organization; this says what they change when
 * they are on, in the same plain words.
 */
export const AUTOPILOT_PEOPLE_WARNING =
  "The three switches below start off. While they are on, Autopilot also searches LinkedIn and reads your conversations through the companion on your computer, and it can answer interested people without a person approving each answer.";

export type PeopleKey = "find_contacts" | "read_replies" | "answer_replies" | "booking_link";

/** The three switches and the box of the people part of the form. The booking link is text (what is in the box); the others are the switches. */
export interface AutopilotPeopleForm {
  find_contacts: boolean;
  read_replies: boolean;
  answer_replies: boolean;
  booking_link: string;
}

type PeopleSource = Partial<Pick<AutopilotSettingsView, "find_contacts" | "read_replies" | "answer_replies" | "booking_link">>;

/** A server that does not send the fields yet (an older answer) means off and no link. */
export const peopleFromSettings = (s: PeopleSource): AutopilotPeopleForm => ({
  find_contacts: s.find_contacts === true,
  read_replies: s.read_replies === true,
  answer_replies: s.answer_replies === true,
  booking_link: s.booking_link ?? "",
});

export const peopleChanged = (p: AutopilotPeopleForm, s: PeopleSource): boolean => JSON.stringify(p) !== JSON.stringify(peopleFromSettings(s));

export interface PeopleSwitch {
  key: "find_contacts" | "read_replies" | "answer_replies";
  label: string;
  /** One plain sentence: what it does and what it never does. */
  text: string;
}

export const PEOPLE_SWITCHES: readonly PeopleSwitch[] = [
  {
    key: "find_contacts",
    label: "Find people on LinkedIn",
    text: "Searches LinkedIn, through the companion on your computer, for people at researched companies that have no contact yet, and saves what it finds. It never writes to anyone because of a search.",
  },
  {
    key: "read_replies",
    label: "Read replies",
    text: `Opens the LinkedIn conversations of people you already wrote to, through the companion, and keeps each new reply for ${REPLY_RETENTION_DAYS} days. It never answers by itself unless Answer replies is also on.`,
  },
  {
    key: "answer_replies",
    label: "Answer replies",
    text: "Writes a short answer with your booking link when someone sounds interested or asks a question. It never answers anything else: every other reply, and any answer that fails a check, goes to a person.",
  },
];

export const BOOKING_LINK_LABEL = "Your booking link";
export const BOOKING_LINK_HELP = BOOKING_LINK_MESSAGE;
export const BOOKING_LINK_REMOVE_LABEL = "Remove";

/** The sentence under a saved link, so the person sees the exact address that will be shared (the stored form, not what was pasted). */
export const savedLinkWords = (link: string): string => `Saved link: ${link}`;

/** The browser's check of the box: null when it is empty (no link) or a safe link, the contract's own sentence when it is not. */
export function bookingLinkProblem(text: string): string | null {
  if (text.trim() === "") return null;
  return normalizeBookingLink(text) === null ? BOOKING_LINK_MESSAGE : null;
}

/** The link that would be saved: the normalized form, or null for an empty box or a link that is refused. */
export const bookingLinkToSave = (text: string): string | null => (text.trim() === "" ? null : normalizeBookingLink(text));

/** Why Answer replies cannot be switched on yet (null when it can). It stays reachable and dimmed, and the sentence says what to do. */
export function answerReason(p: Pick<AutopilotPeopleForm, "read_replies" | "booking_link">): string | null {
  if (!p.read_replies) return "Answer replies needs Read replies to be on first.";
  if (bookingLinkToSave(p.booking_link) === null) return "Answer replies needs your booking link. Add it in the box below first.";
  return null;
}

/**
 * One change of the people part, with the one rule that follows from it: answering needs reading and a link, so switching Read replies off, or emptying the box, switches Answer replies off too
 * (the server would refuse the combination anyway). Pure.
 */
export function changePeople(p: AutopilotPeopleForm, change: Partial<AutopilotPeopleForm>): AutopilotPeopleForm {
  const next = { ...p, ...change };
  if (!next.read_replies || bookingLinkToSave(next.booking_link) === null) next.answer_replies = false;
  return next;
}

/** One of the three switches changed (with the same rule as `changePeople`). */
export const changePeopleSwitch = (p: AutopilotPeopleForm, key: PeopleSwitch["key"], value: boolean): AutopilotPeopleForm => changePeople(p, { [key]: value } as Partial<AutopilotPeopleForm>);

export type PeopleCheck = { ok: true; fields: { find_contacts: boolean; read_replies: boolean; answer_replies: boolean; booking_link: string | null } } | { ok: false; errors: AutopilotFormErrors };

/** Checks the people part before anything is sent: the link with the contract's own words, and the answer rule. The saved link is the normalized form, null when the box is empty. */
export function checkPeopleForm(p: AutopilotPeopleForm): PeopleCheck {
  const errors: AutopilotFormErrors = {};
  const link = bookingLinkProblem(p.booking_link);
  if (link) errors.booking_link = link;
  const why = p.answer_replies ? answerReason(p) : null;
  if (why) errors.answer_replies = why;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, fields: { find_contacts: p.find_contacts, read_replies: p.read_replies, answer_replies: p.answer_replies, booking_link: bookingLinkToSave(p.booking_link) } };
}

export type AutopilotFormErrors = Partial<Record<NumberFieldKey | "min_band" | PeopleKey, string>>;
export type AutopilotFormCheck = { ok: true; input: AutopilotSettingsInput } | { ok: false; errors: AutopilotFormErrors };

/**
 * Checks the whole form before anything is sent: every number against its own ceiling with a plain sentence, then the contract's own schema for what only it knows. `enabled` is what the
 * request will say (the saved state for a plain Save, true for the switch-on dialog). The confirmation is added only when the change is from off to on.
 */
export function checkAutopilotForm(form: AutopilotForm, ceilings: AutopilotSettingsView["ceilings"], enabled: boolean, savedEnabled: boolean, confirmation?: string, people?: AutopilotPeopleForm): AutopilotFormCheck {
  const errors: AutopilotFormErrors = {};
  for (const f of autopilotNumberFields(ceilings)) {
    const problem = checkNumber(form[f.key], f.min, f.max);
    if (problem) errors[f.key] = problem;
  }
  // CR-018 F2 to F4: the people part is checked too when the screen passes it (a caller that does not know about it sends the five fields it always sent).
  const checkedPeople = people ? checkPeopleForm(people) : null;
  if (checkedPeople && !checkedPeople.ok) Object.assign(errors, checkedPeople.errors);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const built = {
    enabled,
    min_band: form.min_band,
    discovery_runs_per_day: Number(form.discovery_runs_per_day.trim()),
    companies_per_day: Number(form.companies_per_day.trim()),
    follow_up_after_days: Number(form.follow_up_after_days.trim()),
    ...(checkedPeople && checkedPeople.ok ? checkedPeople.fields : {}),
    ...(needsConfirmation(savedEnabled, enabled) && confirmation !== undefined ? { confirmation } : {}),
  };
  const parsed = AutopilotSettingsInput.safeParse(built);
  if (parsed.success) return { ok: true, input: parsed.data };
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[issue.path.length - 1] ?? "") as NumberFieldKey | "min_band" | PeopleKey;
    if (key && !(key in errors)) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

/** The saved settings as a request, with only the switch changed (turning Autopilot off does not save numbers that are still being typed). */
export function inputFromSaved(s: AutopilotSettingsView, enabled: boolean): AutopilotSettingsInput {
  return {
    enabled,
    min_band: s.min_band,
    discovery_runs_per_day: s.discovery_runs_per_day,
    companies_per_day: s.companies_per_day,
    follow_up_after_days: s.follow_up_after_days,
    // CR-018 F2 to F4: the saved switches and link travel with it, so turning Autopilot off never changes them. An answer that does not carry them (older server) sends nothing about them.
    ...(s.find_contacts !== undefined ? { find_contacts: s.find_contacts } : {}),
    ...(s.read_replies !== undefined ? { read_replies: s.read_replies } : {}),
    ...(s.answer_replies !== undefined ? { answer_replies: s.answer_replies } : {}),
    ...(s.booking_link !== undefined ? { booking_link: s.booking_link } : {}),
  };
}

/** What the switch-on dialog lists, so the person confirms with the numbers in front of them. */
export function startSummaryLines(i: Pick<AutopilotSettingsInput, "min_band" | "discovery_runs_per_day" | "companies_per_day" | "follow_up_after_days"> & Pick<AutopilotSettingsInput, "find_contacts" | "read_replies" | "answer_replies">): string[] {
  const lines = [
    `Reader score: ${bandName(i.min_band)} or better is released.`,
    `Up to ${plural(i.discovery_runs_per_day, "search", "searches")} for companies and ${plural(i.companies_per_day, "company", "companies")} started per day.`,
    i.read_replies === true ? `One follow-up after ${plural(i.follow_up_after_days, "day", "days")} without a reply.` : FOLLOW_UPS_OFF_LINE,
  ];
  // CR-018 F2 to F4: one line for each of the three switches that is on, so the person confirms knowing what it will do.
  if (i.find_contacts) lines.push("It searches LinkedIn for people at researched companies that have no contact.");
  if (i.read_replies) lines.push(`It reads new replies in your LinkedIn conversations and keeps their text for ${REPLY_RETENTION_DAYS} days.`);
  if (i.answer_replies) lines.push("It answers people who sound interested or ask a question, with your booking link. Every other reply goes to a person.");
  return lines;
}

/**
 * The facts under "How it works": what the system does, when it releases a message, what it never releases and what is recorded. The follow-up words follow the Read replies setting:
 * on, "one follow-up after N days without a reply"; off, the contract's note that a person writes follow-ups by hand.
 */
export function howItWorksLines(readReplies: boolean, followUpAfterDays: number): string[] {
  return [
    readReplies
      ? `Autopilot finds companies that fit your ICP, confirms and researches them, and writes a first message and one follow-up after ${plural(followUpAfterDays, "day", "days")} without a reply, all inside the daily numbers you set.`
      : "Autopilot finds companies that fit your ICP, confirms and researches them, and writes a first message, all inside the daily numbers you set.",
    "It releases a message only when every automatic check passes, the reader score reaches the level you set, the company and the contact are allowed, and the LinkedIn limits have room.",
    "A company that is suppressed, blocked or on hold, or that needs a person to confirm consent, is never released.",
    AUTOPILOT_OWN_DRAFTS_NOTE,
    ...(readReplies ? [] : [AUTOPILOT_FOLLOW_UPS_WAIT_NOTE]),
    "Every release and every hold is recorded with the checks behind it. The record holds numbers and codes, never a message or a name.",
  ];
}

/** Puts the server's own field errors (a 400 with `fields`) on the boxes they belong to. */
export function serverFieldErrors(fields: Record<string, string>): AutopilotFormErrors {
  const out: AutopilotFormErrors = {};
  for (const [path, message] of Object.entries(fields)) {
    const key = path.split(".").pop() as NumberFieldKey | "min_band" | PeopleKey;
    if (key === "min_band" || key === "discovery_runs_per_day" || key === "companies_per_day" || key === "follow_up_after_days" || key === "booking_link" || key === "answer_replies" || key === "read_replies" || key === "find_contacts") out[key] = message;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The held list
// ---------------------------------------------------------------------------------------------------------------------

export const HELD_KIND_LABEL: Record<AutopilotDraftKind, string> = { FIRST: "First message", FOLLOW_UP: "Follow-up", REPLY: "Answer to a reply" };

/** Every reason of one held draft, in the contract's words. */
export const heldReasonWords = (reasons: readonly AutopilotHoldReason[]): string[] => reasons.map((r) => AUTOPILOT_HOLD_WORDS[r]);

/** The reader band and score of one held draft, or that there is none yet. */
export function heldScoreWords(item: Pick<AutopilotHeldItem, "band" | "overall">): string {
  if (item.band === null && item.overall === null) return "No reader score yet";
  const band = item.band === null ? "" : `: ${bandName(item.band)}`;
  const overall = item.overall === null ? "" : `${item.band === null ? ": " : ", "}${item.overall} out of 100`;
  return `Reader score${band}${overall}`;
}

/** "12 held messages", or "Showing 10 of 12 held messages" while more can be loaded. */
export function heldSummary(shown: number, total: number): string {
  if (total === 0) return "Nothing is held.";
  const messages = total === 1 ? "held message" : "held messages";
  return shown >= total ? `${total} ${messages}, newest first` : `Showing ${shown} of ${total} ${messages}, newest first`;
}

/** A page of held drafts added to what is on screen. A draft that is already shown is not shown twice, and the order of the server (newest first) is kept. */
export function appendHeld(shown: readonly AutopilotHeldItem[], next: readonly AutopilotHeldItem[]): AutopilotHeldItem[] {
  const seen = new Set(shown.map((i) => i.draft_id));
  return [...shown, ...next.filter((i) => !seen.has(i.draft_id))];
}

// ---------------------------------------------------------------------------------------------------------------------
// A draft that the system released (Approvals and the company page)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * True when the answer says the Autopilot gate approved this draft. Takes a draft view or a history row (both carry the contract's optional `approved_via`); an answer that does not carry
 * the field (written before Autopilot) or says a person approved it gives false.
 */
export function releasedByAutopilot(draft: { approved_via?: ApprovedVia | null } | null | undefined): boolean {
  return !!draft && draft.approved_via === "autopilot";
}

/** The contract's sentence for a released draft, or null for a draft a person approved (nothing new is shown then). */
export const releasedNote = (draft: { approved_via?: ApprovedVia | null } | null | undefined): string | null => (releasedByAutopilot(draft) ? AUTOPILOT_RELEASED_NOTE : null);

export const AUTOPILOT_BADGE_LABEL = "Autopilot";
export const AUTOPILOT_BADGE_DESCRIPTION = "The system released this draft after every automatic check and the reader score, not a person.";
