/**
 * Pure helpers of the outreach screens (CR-015 phase A; decisions in project-docs/cr015-kickoff.md, contract in lib/contracts/outreach.ts). No React
 * here, so every rule that decides what a screen shows is tested without a browser. Owner: WS-FE.
 *
 * What the server decides, the screen only shows: `draft.outreach.can_mark_sent` says whether Mark as sent is on, `blocked_reason` says why not,
 * `message.can_update` says whether the outcome can be changed. This file turns those answers into words and into "which box is drawn".
 * "Sent" is what a person did in their own mailbox or on LinkedIn; nothing here sends anything.
 */
import { addDays } from "@/lib/contracts/dashboard";
import type { DraftView } from "@/lib/contracts/draft";
import {
  OUTREACH_CHANNEL_LABEL,
  OUTREACH_CLEARING_OUTCOMES,
  OUTREACH_FILTERS,
  OUTREACH_FOLLOW_UP_DATE_MESSAGE,
  OUTREACH_FOLLOW_UP_MAX_DAYS,
  OUTREACH_FOLLOW_UP_QUICK_PICKS,
  OUTREACH_OUTCOME_LABEL,
  OUTREACH_OUTCOMES,
  OUTREACH_SENT_DATE_MESSAGE,
  OUTREACH_SENT_ON_MAX_PAST_DAYS,
  replyRate,
  type MarkSentInput,
  type OutreachChannel,
  type OutreachCompanyNote,
  type OutreachFilter,
  type OutreachList,
  type OutreachMessageView,
  type OutreachNumbers,
  type OutreachOutcome,
} from "@/lib/contracts/outreach";
import { isIsoDate, longDay } from "./date-range";
import { can } from "./permissions";

// ---------------------------------------------------------------------------------------------------------------------
// Outcomes
// ---------------------------------------------------------------------------------------------------------------------

/** "" is "None yet" (the contract's `null`): a select holds strings, so the empty string stands for no outcome. */
export type OutcomeChoice = "" | OutreachOutcome;

/** The five choices of the outcome selector, in the order a person thinks of them. */
export const OUTCOME_CHOICES: readonly { value: OutcomeChoice; label: string }[] = [
  { value: "", label: "None yet" },
  ...OUTREACH_OUTCOMES.map((o) => ({ value: o, label: OUTREACH_OUTCOME_LABEL[o] })),
];

export const toChoice = (outcome: OutreachOutcome | null): OutcomeChoice => outcome ?? "";

/** The outcome a selected value stands for: `null` for "None yet", `undefined` for a value that is not a choice. */
export function fromChoice(value: string): OutreachOutcome | null | undefined {
  if (value === "") return null;
  return (OUTREACH_OUTCOMES as readonly string[]).includes(value) ? (value as OutreachOutcome) : undefined;
}

export interface OutcomeInfo {
  label: string;
  /** What the chip says when it is pointed at or focused. */
  description: string;
  tone: "neutral" | "success" | "warning";
}

/** Words for a read-only outcome (a person who may not change it, the company page). The select uses the contract's labels. */
export const OUTCOME_INFO: Record<OutcomeChoice, OutcomeInfo> = {
  "": { label: "Waiting for outcome", description: "No outcome is recorded yet. A reviewer or admin can record one when it is known.", tone: "neutral" },
  REPLIED: { label: OUTREACH_OUTCOME_LABEL.REPLIED, description: "The company replied.", tone: "success" },
  MEETING: { label: OUTREACH_OUTCOME_LABEL.MEETING, description: "A meeting is booked with the company.", tone: "success" },
  NO_REPLY: { label: OUTREACH_OUTCOME_LABEL.NO_REPLY, description: "No reply came, and it was recorded that way.", tone: "neutral" },
  BOUNCED: { label: OUTREACH_OUTCOME_LABEL.BOUNCED, description: "The message came back and was not delivered.", tone: "warning" },
};

/**
 * CR-018 phases F3 and F4: who set the outcome. `outcome_source` is "autopilot" when the system set it after it read the prospect's reply, "person" (or absent) when a person did. The words
 * say so next to the outcome; a meeting the system saw confirmed reads with its own longer words. The outcome's meaning does not change: only who recorded it.
 */
export const RECORDED_BY_AUTOPILOT_LABEL = "Recorded by Autopilot";
export const RECORDED_BY_AUTOPILOT_DESCRIPTION = "The system recorded this after it read the reply in LinkedIn. A person can still change it.";
export const MEETING_BY_AUTOPILOT_LABEL = "Meeting booked (Autopilot saw the confirmation)";

/** True when the system, not a person, recorded the outcome that is set. */
export const recordedByAutopilot = (m: Pick<OutreachMessageView, "outcome"> & { outcome_source?: OutreachMessageView["outcome_source"] }): boolean => m.outcome !== null && m.outcome_source === "autopilot";

/** The words of the outcome chip: the label of the outcome, or the longer words for a meeting the system saw confirmed. */
export function outcomeLabelFor(outcome: OutreachOutcome | null, source: OutreachMessageView["outcome_source"]): string {
  if (outcome === "MEETING" && source === "autopilot") return MEETING_BY_AUTOPILOT_LABEL;
  return OUTCOME_INFO[toChoice(outcome)].label;
}

/** The plain word for the outcome, "None yet" when there is none. */
export function outcomeWords(outcome: OutreachOutcome | null): string {
  return outcome === null ? "None yet" : OUTREACH_OUTCOME_LABEL[outcome];
}

// ---------------------------------------------------------------------------------------------------------------------
// Words for a sent message
// ---------------------------------------------------------------------------------------------------------------------

export const channelWords = (channel: OutreachChannel): string => OUTREACH_CHANNEL_LABEL[channel];

/** "Marked as sent on 12 Dec 2026 by email" (the calm line of the approval view). */
export function sentLine(m: Pick<OutreachMessageView, "sent_on" | "channel">): string {
  return `Marked as sent on ${longDay(m.sent_on)} by ${m.channel === "email" ? "email" : "LinkedIn"}`;
}

/** Who marked it, without a name: the contract never carries one. */
export const markedByWords = (m: Pick<OutreachMessageView, "sent_by_you">): string => (m.sent_by_you ? "You marked this message as sent." : "Someone on your team marked this message as sent.");

/** The follow-up date as text for a table cell ("14 Dec 2026"), or null when there is none. */
export function followUpText(m: Pick<OutreachMessageView, "follow_up_on">): string | null {
  return m.follow_up_on ? longDay(m.follow_up_on) : null;
}

export interface NoteInfo {
  label: string;
  description: string;
}

/** A hold, a suppression or a client record placed after the message was sent (decision 3): shown next to the message, never hiding it. */
export const COMPANY_NOTE_INFO: Record<OutreachCompanyNote, NoteInfo> = {
  ON_HOLD: { label: "On hold", description: "This company was put on hold after the message was marked as sent. You can still record an outcome." },
  SUPPRESSED: { label: "Do not contact", description: "This company was added to your do-not-contact list after the message was marked as sent. You can still record an outcome." },
  BLOCKED_EXISTING_CLIENT: { label: "Existing client", description: "This company became an existing client after the message was marked as sent. You can still record an outcome." },
};

// ---------------------------------------------------------------------------------------------------------------------
// The Outreach page: filters, empty words, keeping the counts true after a change
// ---------------------------------------------------------------------------------------------------------------------

export const OUTREACH_FILTER_VIEW: readonly { value: OutreachFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "no_outcome", label: "Waiting for outcome" },
  { value: "due", label: "Due" },
];

/** The filter named in the page address. Anything else is All. */
export function parseOutreachFilter(raw: string | null | undefined): OutreachFilter {
  return (OUTREACH_FILTERS as readonly string[]).includes(raw ?? "") ? (raw as OutreachFilter) : "all";
}

/**
 * The address of the Outreach page for a filter (Home's Follow-ups due card links to the Due one). `campaignId` (phase C) limits the page to the messages marked
 * as sent in one campaign: `/outreach?campaign_id=<id>`, with the filter in front when it is not All.
 */
export function outreachHref(filter: OutreachFilter, campaignId?: string | null): string {
  const params = [filter === "all" ? null : `filter=${filter}`, campaignId ? `campaign_id=${encodeURIComponent(campaignId)}` : null].filter((p): p is string => p !== null);
  return params.length === 0 ? "/outreach" : `/outreach?${params.join("&")}`;
}

export interface EmptyWords {
  title: string;
  body: string;
}

/**
 * What an empty list says, for each filter. `anySent` is true when the organization has sent messages at all (the counts' All). `inCampaign` (phase C) is true
 * when the list is limited to one campaign: then the words are about that campaign.
 */
export function emptyWords(filter: OutreachFilter, anySent: boolean, inCampaign = false): EmptyWords {
  if (inCampaign) {
    if (filter === "no_outcome") return { title: "No message in this campaign is waiting for an outcome", body: "Every message sent in this campaign has an outcome recorded." };
    if (filter === "due") return { title: "No follow-up is due in this campaign", body: "A message shows here when its follow-up date has arrived and it has no outcome yet." };
    return {
      title: "No message was sent in this campaign yet",
      body: "A message shows here once someone marks a draft as sent for a company that is in this campaign. Adding a company to a campaign does not write or send anything.",
    };
  }
  if (!anySent) {
    return {
      title: "No sent messages yet",
      body: "Open an approved draft after you copy or export it, then choose Mark as sent once you have sent it yourself. It appears here so you can record what happened.",
    };
  }
  if (filter === "no_outcome") return { title: "No message is waiting for an outcome", body: "Every sent message has an outcome recorded." };
  if (filter === "due") return { title: "No follow-up is due", body: "A message shows here when its follow-up date has arrived and it has no outcome yet." };
  return { title: "No sent messages yet", body: "Messages you mark as sent appear here." };
}

/**
 * The list and its counts after one message was saved (an outcome or a follow-up date changed). The row stays where it is, even when it no longer matches
 * the filter, so it does not vanish under the person's hands; the counts on the filter pills follow at once. The counts are the whole organization's, so
 * they move by the change of this one message only. "Due" follows the server's own `follow_up_due` of the saved message (its date has arrived, today or
 * earlier, and there is no outcome): a new date of today counts as due, a cleared date, a later date and any outcome do not.
 */
export function applySaved(list: OutreachList, saved: OutreachMessageView): OutreachList {
  const before = list.items.find((i) => i.id === saved.id);
  if (!before) return list;
  const waiting = (saved.outcome === null ? 1 : 0) - (before.outcome === null ? 1 : 0);
  const due = (saved.follow_up_due ? 1 : 0) - (before.follow_up_due ? 1 : 0);
  return {
    items: list.items.map((i) => (i.id === saved.id ? saved : i)),
    counts: { all: list.counts.all, no_outcome: Math.max(0, list.counts.no_outcome + waiting), due: Math.max(0, list.counts.due + due) },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Follow-up dates (CR-015 phase B, decision 7): the quick picks of Mark as sent, and the edit control of the Outreach page and the approval view
// ---------------------------------------------------------------------------------------------------------------------

/** What the person chose for the reminder: none, one of the quick picks (days from today) or a date of their own. */
export type FollowUpChoice = "none" | "date" | `${(typeof OUTREACH_FOLLOW_UP_QUICK_PICKS)[number]}`;

export const NO_REMINDER_LABEL = "No reminder";
export const PICK_A_DATE_LABEL = "Pick a date";
export const PICK_FOLLOW_UP_DATE_MESSAGE = "Pick a date, or choose No reminder.";
/** One line under the reminder choice: what a reminder is, and what it is not. */
export const FOLLOW_UP_REMINDER_NOTE = "A reminder shows in the bell and on the Outreach page on that day. Nothing is sent.";
/** Words for the people who may read a date but not change it (a Researcher). */
export const FOLLOW_UP_VIEWER_TEXT = "Only a reviewer or admin can change the follow-up date.";

/** The earliest and the latest follow-up date the date box accepts: today up to a year ahead. */
export function followUpBounds(today: string): { min: string; max: string } {
  return { min: today, max: addDays(today, OUTREACH_FOLLOW_UP_MAX_DAYS) };
}

export interface FollowUpQuickPick {
  /** "3", "5" or "7". */
  value: FollowUpChoice;
  days: number;
  /** Days from TODAY, the day the person records it (never from the date the message was sent). */
  date: string;
  /** "In 3 days (18 Dec 2026)": the date is part of the words, so nobody has to count. */
  label: string;
}

/** The quick picks with the date each one gives. They count from `today`. */
export function followUpQuickPicks(today: string): FollowUpQuickPick[] {
  return OUTREACH_FOLLOW_UP_QUICK_PICKS.map((days) => {
    const date = addDays(today, days);
    return { value: `${days}` as FollowUpChoice, days, date, label: `In ${days} days (${longDay(date)})` };
  });
}

/** The choices of the reminder box at Mark as sent, in order: No reminder (the default), the quick picks, Pick a date. */
export function followUpChoices(today: string): { value: FollowUpChoice; label: string }[] {
  return [{ value: "none", label: NO_REMINDER_LABEL }, ...followUpQuickPicks(today).map((p) => ({ value: p.value, label: p.label })), { value: "date", label: PICK_A_DATE_LABEL }];
}

/** The choices of the edit control: a first line that names the action, the quick picks and Pick a date. Clear is its own button. */
export function followUpEditChoices(today: string, hasDate: boolean): { value: string; label: string }[] {
  return [{ value: "", label: hasDate ? "Change date" : "Set a date" }, ...followUpQuickPicks(today).map((p) => ({ value: p.value as string, label: p.label })), { value: "date", label: PICK_A_DATE_LABEL }];
}

export type FollowUpDateCheck = { ok: true; date: string } | { ok: false; message: string };

/** A date typed into the date box: empty is asked for again; outside today to a year ahead is refused with the contract's own sentence. */
export function checkFollowUpDate(raw: string, today: string): FollowUpDateCheck {
  const date = raw.trim();
  if (date === "") return { ok: false, message: PICK_FOLLOW_UP_DATE_MESSAGE };
  if (!isIsoDate(date)) return { ok: false, message: OUTREACH_FOLLOW_UP_DATE_MESSAGE };
  const { min, max } = followUpBounds(today);
  if (date < min || date > max) return { ok: false, message: OUTREACH_FOLLOW_UP_DATE_MESSAGE };
  return { ok: true, date };
}

/** The date a choice stands for, or null for No reminder. A quick pick counts from `today`; "date" is the checked box. */
export function followUpDateFor(choice: FollowUpChoice, custom: string, today: string): FollowUpDateCheck | null {
  if (choice === "none") return null;
  if (choice === "date") return checkFollowUpDate(custom, today);
  return { ok: true, date: addDays(today, Number(choice)) };
}

/**
 * Whether a person can change the follow-up date of a message:
 *   edit   Reviewer or Admin, and no REPLIED, MEETING or BOUNCED outcome stands (NO_REPLY keeps the date and allows a change)
 *   ended  Reviewer or Admin, but one of those outcomes stands: the server cleared the date and refuses a new one, so no control is drawn
 *   read   anyone else (a Researcher): the date, as words
 */
export type FollowUpMode = "edit" | "ended" | "read";

export function followUpMode(m: Pick<OutreachMessageView, "can_update" | "outcome">): FollowUpMode {
  if (!m.can_update) return "read";
  return m.outcome !== null && OUTREACH_CLEARING_OUTCOMES.includes(m.outcome) ? "ended" : "edit";
}

// ---------------------------------------------------------------------------------------------------------------------
// Mark as sent (the approval view)
// ---------------------------------------------------------------------------------------------------------------------

export const CHOOSE_CHANNEL_MESSAGE = "Choose email or LinkedIn first.";

/** The earliest and the latest date the date box accepts: up to a year back, never in the future. */
export function sentDateBounds(today: string): { min: string; max: string } {
  return { min: addDays(today, -OUTREACH_SENT_ON_MAX_PAST_DAYS), max: today };
}

export type MarkSentCheck = { ok: true; body: MarkSentInput } | { ok: false; field: "channel" | "sent_on" | "follow_up_on"; message: string };

/**
 * The request of Mark as sent, checked before it is sent (the server checks every rule again). A channel must be chosen. An empty date box leaves
 * `sent_on` out, so the server uses today. A date in the future, or more than a year back, is refused with the contract's own sentence. The reminder
 * (`followUp`, default No reminder) is left out of the request when there is none; a quick pick counts from `today`; a date of the person's own must be
 * from today to a year ahead, else the contract's own sentence.
 */
export function checkMarkSent(input: { channel: OutreachChannel | ""; sentOn: string; today: string; followUp?: { choice: FollowUpChoice; date: string } }): MarkSentCheck {
  if (input.channel === "") return { ok: false, field: "channel", message: CHOOSE_CHANNEL_MESSAGE };
  const sentOn = input.sentOn.trim();
  if (sentOn !== "") {
    if (!isIsoDate(sentOn)) return { ok: false, field: "sent_on", message: OUTREACH_SENT_DATE_MESSAGE };
    const { min, max } = sentDateBounds(input.today);
    if (sentOn < min || sentOn > max) return { ok: false, field: "sent_on", message: OUTREACH_SENT_DATE_MESSAGE };
  }
  const reminder = input.followUp ? followUpDateFor(input.followUp.choice, input.followUp.date, input.today) : null;
  if (reminder && !reminder.ok) return { ok: false, field: "follow_up_on", message: reminder.message };
  const body: MarkSentInput = { channel: input.channel };
  if (sentOn !== "") body.sent_on = sentOn;
  if (reminder) body.follow_up_on = reminder.date;
  return { ok: true, body };
}

/**
 * Which box the approval view draws for this draft:
 *   sent     it is marked as sent: the calm "Marked as sent" block with the outcome selector
 *   blocked  it was exported but a hold, a suppression or a client record stops it: the server's sentence, no button
 *   form     Mark as sent: the channel choice, the date and the button
 *   viewer   exported, and the person may only read (a Researcher)
 *   none     nothing to show (not exported yet, an answer written before CR-015, or an older version)
 */
export type OutreachPanelMode = "sent" | "blocked" | "form" | "viewer" | "none";

export function outreachPanelMode(view: Pick<DraftView, "state" | "outreach">, roles: readonly string[] | null | undefined): OutreachPanelMode {
  const o = view.outreach;
  if (!o) return "none";
  if (o.sent) return "sent";
  if (view.state !== "EXPORTED") return "none";
  if (o.blocked_reason) return "blocked";
  if (o.can_mark_sent) return "form";
  return can(roles, "review") ? "none" : "viewer";
}

export const MARK_SENT_VIEWER_TEXT = "Only a reviewer or admin can mark a draft as sent. You can read it here once it is marked.";

// ---------------------------------------------------------------------------------------------------------------------
// Home: the outreach numbers
// ---------------------------------------------------------------------------------------------------------------------

export type OutreachCardKey = "leads" | "contacted" | "replied" | "meetings" | "rate" | "due";

export interface OutreachCardDef {
  key: OutreachCardKey;
  title: string;
  /** The page the card opens, when one shows what it counts. Words for the link are read out after the title. */
  href?: string;
  linkWords?: string;
}

/** The six outreach cards of Home, in order. Leads, Contacted and Follow-ups due open the page that lists them; the others are figures only. */
export const OUTREACH_CARDS: readonly OutreachCardDef[] = [
  { key: "leads", title: "Leads", href: "/companies", linkWords: "Open Companies" },
  { key: "contacted", title: "Contacted", href: "/outreach", linkWords: "Open Outreach" },
  { key: "replied", title: "Replied" },
  { key: "meetings", title: "Meetings" },
  { key: "rate", title: "Reply rate" },
  { key: "due", title: "Follow-ups due", href: outreachHref("due"), linkWords: "Open Outreach filtered to Due" },
];

/** The figure of a card: a count, the reply rate in percent, or null when the rate has nothing to divide (shown as "n/a"). */
export function outreachCardValue(key: OutreachCardKey, n: OutreachNumbers): number | null {
  switch (key) {
    case "leads":
      return n.leads_total;
    case "contacted":
      return n.contacted;
    case "replied":
      return n.replied;
    case "meetings":
      return n.meetings;
    case "rate":
      return replyRate(n);
    case "due":
      return n.follow_ups_due;
  }
}

/** "28.6%", or "n/a" when nothing was contacted. */
export const rateText = (rate: number | null): string => (rate === null ? "n/a" : `${rate}%`);

/** The small line under a figure. Plain words; no word the person has to look up. */
export function outreachCardNote(key: OutreachCardKey, n: OutreachNumbers): string {
  switch (key) {
    case "leads":
      return "Not suppressed, not a client";
    case "contacted":
      return "Companies with a sent message";
    case "replied":
      return "Replied or booked a meeting";
    case "meetings":
      return "Meeting booked";
    case "rate":
      return n.contacted === 0 ? "Nothing sent yet" : "Replied out of contacted";
    case "due":
      return n.follow_ups_due === 0 ? "Nothing due" : "Date has arrived, no outcome yet";
  }
}
