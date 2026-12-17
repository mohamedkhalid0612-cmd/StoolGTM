/**
 * CR-015 outreach workspace, phase A (and the data of phase B): mark an exported draft as sent by a person, record what happened, keep a follow-up date,
 * and the numbers Home shows. Owner: coordinator. Workstreams import from here and request changes through the coordinator.
 * The binding design decisions are in project-docs/cr015-kickoff.md (decisions 1 to 10, 14 to 17).
 *
 *   POST /api/drafts/[id]/sent            MarkSentInput    -> OutreachMessageView   Reviewer or Admin
 *   PUT  /api/outreach/[id]/outcome       SetOutcomeInput  -> OutreachMessageView   Reviewer or Admin
 *   PUT  /api/outreach/[id]/follow-up     SetFollowUpInput -> OutreachMessageView   Reviewer or Admin (phase B screens; the route ships with A)
 *   GET  /api/outreach?filter=&campaign_id=  OutreachQuery -> OutreachList          all roles, own organization only (campaign_id: phase C)
 *   GET  /api/companies/[id]/outreach                      -> CompanyOutreach       all roles, own organization only
 *   GET  /api/drafts/[id]                 DraftView.outreach (optional, see draft.ts)
 *   GET  /api/dashboard/summary           DashboardSummary.outreach (optional, see dashboard.ts)
 *
 * What it never does (PRD 6.6; prohibited actions P1 and P7; safety-scan rules S18 to S20): send anything. "Sent" is what a PERSON did, in their own mailbox
 * or on LinkedIn, and recorded here. No browser automation, no cookies, no LinkedIn page is read, and no person's name, address or LinkedIn URL is stored:
 * an outcome belongs to the company. Messages, subjects and quotes never enter an audit event or a log line (ids, the channel and the outcome only).
 */
import { z } from "zod";
import { DraftSequence, DraftState } from "./status";

const Id = z.string().min(1);
const IsoDateTime = z.iso.datetime({ offset: true });
const IsoDate = z.iso.date({ message: "Use a date like 2026-12-08" });
const Count = z.number().int().min(0);

// ---------------------------------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------------------------------

/** Where the person sent it. Chosen at Mark as sent (decision 4). */
export const OUTREACH_CHANNELS = ["email", "linkedin"] as const;
export const OutreachChannel = z.enum(OUTREACH_CHANNELS);
export type OutreachChannel = z.infer<typeof OutreachChannel>;

/** CR-016: who recorded the message as sent. `person` = a person pressed Mark as sent; `companion` = the LinkedIn companion delivered a message that a person approved and queued. Absent means person. */
export const OUTREACH_SOURCES = ["person", "companion"] as const;
export const OutreachSource = z.enum(OUTREACH_SOURCES);
export type OutreachSource = z.infer<typeof OutreachSource>;

/** What happened afterwards (FR-OUT-1). "None yet" is `null`, not a value. */
export const OUTREACH_OUTCOMES = ["REPLIED", "MEETING", "NO_REPLY", "BOUNCED"] as const;
export const OutreachOutcome = z.enum(OUTREACH_OUTCOMES);
export type OutreachOutcome = z.infer<typeof OutreachOutcome>;

/** Outcomes that end the conversation as far as reminders go: a follow-up date is cleared when one of these is set (decision 5). */
export const OUTREACH_CLEARING_OUTCOMES: readonly OutreachOutcome[] = ["REPLIED", "MEETING", "BOUNCED"];

/** Plain labels the screens use. */
export const OUTREACH_OUTCOME_LABEL: Record<OutreachOutcome, string> = {
  REPLIED: "Replied",
  MEETING: "Meeting booked",
  NO_REPLY: "No reply",
  BOUNCED: "Bounced",
};
export const OUTREACH_CHANNEL_LABEL: Record<OutreachChannel, string> = { email: "Email", linkedin: "LinkedIn" };

/** The follow-up date is at most this many days after today; the sent date is at most this many days before today (and never in the future). */
export const OUTREACH_FOLLOW_UP_MAX_DAYS = 365;
export const OUTREACH_SENT_ON_MAX_PAST_DAYS = 365;
/** The quick picks of the Mark as sent box (decision 7). `null` is "no follow-up". */
export const OUTREACH_FOLLOW_UP_QUICK_PICKS = [3, 5, 7] as const;

/** One sent-message list or Due list is never longer than this. */
export const OUTREACH_LIST_MAX = 500;

// ---------------------------------------------------------------------------------------------------------------------
// Fixed texts (set by the server)
// ---------------------------------------------------------------------------------------------------------------------

export const OUTREACH_NOT_EXPORTED_MESSAGE = "Copy or export the approved draft first. Only a draft that has left the product can be marked as sent.";
export const OUTREACH_ALREADY_SENT_MESSAGE = "This draft is already marked as sent.";
export const OUTREACH_SENT_DATE_MESSAGE = `Use a date between ${OUTREACH_SENT_ON_MAX_PAST_DAYS} days ago and today.`;
export const OUTREACH_FOLLOW_UP_DATE_MESSAGE = `Use a date from today to ${OUTREACH_FOLLOW_UP_MAX_DAYS} days ahead.`;
export const OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE = "A reply, a meeting or a bounce ends the reminders. Clear the outcome first to set a follow-up date.";
export const OUTREACH_NOTHING_SENT_NOTE = "This only records what you did. Nothing is sent by this product.";

// ---------------------------------------------------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------------------------------------------------

/** POST /api/drafts/[id]/sent. `sent_on` defaults to today (the organization's server date); `follow_up_on` defaults to none. */
export const MarkSentInput = z
  .object({
    channel: OutreachChannel,
    sent_on: IsoDate.optional(),
    follow_up_on: IsoDate.nullable().optional(),
  })
  .strict();
export type MarkSentInput = z.infer<typeof MarkSentInput>;

/** PUT /api/outreach/[id]/outcome. `null` clears the outcome (back to "none yet"); every change is audited with the previous value. */
export const SetOutcomeInput = z.object({ outcome: OutreachOutcome.nullable() }).strict();
export type SetOutcomeInput = z.infer<typeof SetOutcomeInput>;

/** PUT /api/outreach/[id]/follow-up. `null` clears the date. Refused while the outcome is REPLIED, MEETING or BOUNCED. */
export const SetFollowUpInput = z.object({ follow_up_on: IsoDate.nullable() }).strict();
export type SetFollowUpInput = z.infer<typeof SetFollowUpInput>;

/** GET /api/outreach?filter=: all sent messages, only those still waiting for an outcome, or only those whose follow-up date has arrived and have no outcome. */
export const OUTREACH_FILTERS = ["all", "no_outcome", "due"] as const;
export const OutreachFilter = z.enum(OUTREACH_FILTERS);
export type OutreachFilter = z.infer<typeof OutreachFilter>;
/** `campaign_id` (phase C): only the messages that were marked sent while the company was in that campaign. `counts` stay whole-organization. An unknown or other-organization id answers 404. */
export const OutreachQuery = z.object({ filter: OutreachFilter.default("all"), campaign_id: z.uuid("Not a campaign id").optional() });
export type OutreachQuery = z.infer<typeof OutreachQuery>;

// ---------------------------------------------------------------------------------------------------------------------
// Campaign reference (phase C; the campaign contract is campaign.ts, which imports these from here)
// ---------------------------------------------------------------------------------------------------------------------

export const CAMPAIGN_NAME_MAX = 80;
export const CAMPAIGN_STATUSES = ["ACTIVE", "ARCHIVED"] as const;
export const CampaignStatus = z.enum(CAMPAIGN_STATUSES);
export type CampaignStatus = z.infer<typeof CampaignStatus>;
/** A campaign as another view names it (a sent message, a company page). */
export const CampaignRef = z.object({ id: Id, name: z.string().min(1).max(CAMPAIGN_NAME_MAX), status: CampaignStatus });
export type CampaignRef = z.infer<typeof CampaignRef>;

// ---------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------

/** Why a hold, a suppression or a client record is shown beside a sent message (decision 3). Null when the company is in good standing. */
export const OutreachCompanyNote = z.enum(["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "ON_HOLD"]);
export type OutreachCompanyNote = z.infer<typeof OutreachCompanyNote>;

/**
 * CR-015 phase D: where the ONE follow-up draft of a first message stands, for the Outreach page. Only a first message (sequence 1) carries it. The rules
 * that decide `can_request` are in lib/domain/followup.ts (the server enforces them again when the request comes in; see followup.ts for the messages).
 */
export const FollowUpDraftState = z.object({
  /** The newest follow-up draft written for this message (any state), or null when none was written yet. */
  draft: z.object({ id: Id, state: DraftState, version: z.number().int().min(1) }).nullable(),
  /** True when the signed-in person may ask for a follow-up draft (or a new version of it) right now. */
  can_request: z.boolean(),
  /** A plain sentence when the message is not eligible, or when the person's role does not write drafts; null when `can_request` is true. */
  reason: z.string().nullable(),
});
export type FollowUpDraftState = z.infer<typeof FollowUpDraftState>;

/** CR-015 phase D: what a follow-up draft says about the first message it follows (DraftView.follow_up_to). Dates and a channel only: no text of the first message. */
export const FollowUpOf = z.object({
  /** The sent first message (the outreach record). */
  outreach_id: Id,
  /** The first message's draft. */
  first_draft_id: Id,
  sent_on: IsoDate,
  channel: OutreachChannel,
  /** The outcome recorded for the first message right now (null: none yet). A REPLIED, MEETING or BOUNCED outcome makes the follow-up unneeded. */
  outcome: OutreachOutcome.nullable(),
});
export type FollowUpOf = z.infer<typeof FollowUpOf>;

/** One sent message, as the Outreach page and the company page show it. Never a user id, never the message text. */
export const OutreachMessageView = z.object({
  id: Id,
  draft_id: Id,
  company_id: Id,
  company_name: z.string().min(1),
  domain: z.string().min(1),
  country: z.string().length(2),
  channel: OutreachChannel,
  sent_on: IsoDate,
  /** True when the signed-in person marked it (the "you" of the screen). */
  sent_by_you: z.boolean(),
  outcome: OutreachOutcome.nullable(),
  outcome_at: IsoDateTime.nullable(),
  /** CR-018 F3/F4, optional: who set the outcome: a person, or the system after it read the prospect's reply ("autopilot"). Absent before CR-018, and means a person when `outcome` is set. */
  outcome_source: z.enum(["person", "autopilot"]).nullable().optional(),
  follow_up_on: IsoDate.nullable(),
  /** The follow-up date has arrived (today or earlier) and there is no outcome yet. Computed by the server from its own date. */
  follow_up_due: z.boolean(),
  /** Set when the company was suppressed, became an existing client or was put on hold after the message was sent. */
  company_note: OutreachCompanyNote.nullable(),
  /** The campaign the company was in when this was marked as sent (phase C), or null. Optional so answers written before phase C still parse. */
  campaign: CampaignRef.nullable().optional(),
  /** Phase D: 1 for a first message, 2 for the follow-up. Optional so answers written before phase D still parse (absent means 1). */
  sequence: DraftSequence.optional(),
  /** Phase D: where this first message's follow-up draft stands. Present on a first message only; absent on a follow-up (a follow-up has no follow-up). */
  follow_up_draft: FollowUpDraftState.optional(),
  /** CR-016: how it was recorded (see OUTREACH_SOURCES). Optional so answers written before CR-016 still parse. */
  source: OutreachSource.optional(),
  /** What the signed-in person may do now (Reviewer or Admin). */
  can_update: z.boolean(),
  created_at: IsoDateTime,
});
export type OutreachMessageView = z.infer<typeof OutreachMessageView>;

/** GET /api/outreach: newest sent date first. `counts` are for the whole organization, whatever the filter. */
export const OutreachList = z.object({
  items: z.array(OutreachMessageView).max(OUTREACH_LIST_MAX),
  counts: z.object({ all: Count, no_outcome: Count, due: Count }),
});
export type OutreachList = z.infer<typeof OutreachList>;

/** GET /api/companies/[id]/outreach: the company's sent messages, newest first. */
export const CompanyOutreach = z.object({
  company_id: Id,
  messages: z.array(OutreachMessageView),
  /** The ACTIVE campaign the company is in now (phase C), or null. Optional so answers written before phase C still parse. */
  campaign: CampaignRef.nullable().optional(),
});
export type CompanyOutreach = z.infer<typeof CompanyOutreach>;

/**
 * Optional on DraftView (`outreach`): what the approval view needs to show Mark as sent. Present for every draft that can be read; absent in answers written
 * before CR-015. `sent` is the message when this draft is already marked as sent.
 */
export const DraftOutreach = z.object({
  /** True when the person may mark THIS draft as sent right now: Reviewer or Admin, state EXPORTED, not marked yet, company not suppressed, blocked or on hold. */
  can_mark_sent: z.boolean(),
  /** A plain sentence when the draft is EXPORTED but cannot be marked (a hold, a suppression, a client record); otherwise null. */
  blocked_reason: z.string().nullable(),
  sent: OutreachMessageView.nullable(),
});
export type DraftOutreach = z.infer<typeof DraftOutreach>;

/** Optional on DashboardSummary (`outreach`). Every number is read from the business tables, never from the audit log (CR-012 decision 3). */
export const OutreachNumbers = z.object({
  /** Companies that are not suppressed, not blocked as existing clients and not rejected by the import checks (decision 10). */
  leads_total: Count,
  /** Companies with at least one sent message. */
  contacted: Count,
  /** Companies whose message has the outcome REPLIED or MEETING (a meeting is a reply). */
  replied: Count,
  /** Companies whose message has the outcome MEETING. */
  meetings: Count,
  /** Sent messages whose follow-up date has arrived and that have no outcome. */
  follow_ups_due: Count,
});
export type OutreachNumbers = z.infer<typeof OutreachNumbers>;

/** Reply rate in percent (0 to 100, one decimal at most), or null when nothing was contacted. Computed in the UI and by the mock handler: one rule. */
export function replyRate(n: Pick<OutreachNumbers, "contacted" | "replied">): number | null {
  if (n.contacted <= 0) return null;
  return Math.round((n.replied / n.contacted) * 1000) / 10;
}

// ---------------------------------------------------------------------------------------------------------------------
// Open on LinkedIn (decision 6)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The link of "Open on LinkedIn": a LinkedIn company search for the company name, opened by the person in their own browser (`target="_blank"` and
 * `rel="noopener noreferrer"`). Our server never requests it and stores nothing about the click. Only the company name is placed in the address.
 */
export function linkedinCompanySearchUrl(companyName: string): string {
  const keywords = companyName.trim().replace(/\s+/g, " ").slice(0, 120);
  return `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(keywords)}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Audit (insert-only audit_events). Details: ids, the channel, the outcome and its previous value, the dates. Never the message, subject or a quote.
// ---------------------------------------------------------------------------------------------------------------------

export const CR015_AUDIT_ACTIONS = ["OUTREACH_MARKED_SENT", "OUTREACH_OUTCOME_SET", "OUTREACH_FOLLOW_UP_SET"] as const;
// Phase D adds FOLLOWUP_DRAFT_REQUESTED (followup.ts, FOLLOW_UP_AUDIT_ACTIONS).
export type Cr015AuditAction = (typeof CR015_AUDIT_ACTIONS)[number];
