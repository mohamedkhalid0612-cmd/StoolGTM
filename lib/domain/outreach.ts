/**
 * CR-015 outreach workspace, phase A: the pure rules (kickoff decisions 1 to 5, 7 and 10). No database, no framework, no clock of its own.
 * The contract is lib/contracts/outreach.ts; the service that uses these rules is lib/server/outreach-service.ts.
 *
 * "Sent" is what a PERSON did, in their own mailbox or on LinkedIn, and recorded here. Nothing in this file sends anything. No view carries a user id or the
 * message text.
 */
import {
  addDays,
  OUTREACH_CLEARING_OUTCOMES,
  OUTREACH_FOLLOW_UP_MAX_DAYS,
  OUTREACH_SENT_ON_MAX_PAST_DAYS,
  type CampaignRef,
  type CompanyStatus,
  type DraftOutreach,
  type OutreachChannel,
  type OutreachCompanyNote,
  type OutreachFilter,
  type OutreachMessageView,
  type OutreachNumbers,
  type OutreachOutcome,
  type OutreachSource,
  type Role,
} from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "./draft-states";
import { isCompanyBlocked, type DraftCompanyInfo } from "./draft-facts";
import { hasAnyRole } from "./roles";

// ---------------------------------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------------------------------

/** CR-018 F3: who set an outcome. */
export type OutcomeSource = "person" | "autopilot";

/** Who set the row's outcome, for the view: null when there is none; a row written before CR-018 has no stored source, and a person set it (unless that person's account is gone: then nobody is named). */
export function outcomeSourceOf(row: Pick<OutreachRow, "outcome" | "outcome_by" | "outcome_source">): OutcomeSource | null {
  if (row.outcome === null) return null;
  return row.outcome_source ?? (row.outcome_by === null ? null : "person");
}

/** One sent message as stored (`outreach_messages`). The user ids never leave the server; `sent_on` and `follow_up_on` are plain dates (YYYY-MM-DD). */
export interface OutreachRow {
  id: string;
  draft_id: string;
  company_id: string;
  channel: OutreachChannel;
  sent_on: string;
  sent_by: string | null;
  outcome: OutreachOutcome | null;
  outcome_at: string | null;
  /** The person who set it. Null for an outcome the system set (`outcome_source` "autopilot"), and after that person's account was deleted. */
  outcome_by: string | null;
  /** CR-018 F3: who set the outcome: `person` or `autopilot` (the system read a reply). Null when there is no outcome. Absent on a row written before CR-018 (a person set it). */
  outcome_source?: OutcomeSource | null;
  follow_up_on: string | null;
  /** Phase C: the company's active campaign when the message was marked as sent. Always null in phase A. */
  campaign_id: string | null;
  /** CR-016: who recorded it. `person` = a person pressed Mark as sent; `companion` = the LinkedIn companion delivered a message that a person approved and queued. Absent means `person` (a row written before CR-016). */
  source?: OutreachSource;
  created_at: string;
}

/** What the service decides when it marks a draft as sent (the store adds the time). */
export interface NewOutreach {
  id: string;
  draft_id: string;
  company_id: string;
  channel: OutreachChannel;
  sent_on: string;
  /** Null only for a message the companion delivered for a person whose account was deleted since (CR-016); a person who marks a message sent is always known. */
  sent_by: string | null;
  follow_up_on: string | null;
  campaign_id?: string | null;
  /** CR-016: absent means `person`. */
  source?: OutreachSource;
}

/** The columns an update may set. An outcome, its time and its person are always set (and cleared) together by the service. */
export interface OutreachPatch {
  outcome?: OutreachOutcome | null;
  outcome_at?: string | null;
  outcome_by?: string | null;
  outcome_source?: OutcomeSource | null;
  follow_up_on?: string | null;
}

/** The counts behind the three filters of the Outreach page, for the whole organization. */
export interface OutreachCounts {
  all: number;
  no_outcome: number;
  due: number;
}

/** The outreach numbers of Home that come from `outreach_messages`. `leads_total` comes from the companies (see `leadsTotalOf`). */
export type OutreachCounters = Omit<OutreachNumbers, "leads_total">;

// ---------------------------------------------------------------------------------------------------------------------
// Plain words (nothing here ever holds a message, a subject or a quote)
// ---------------------------------------------------------------------------------------------------------------------

/** The refusal to mark a draft as sent for a company that is held, suppressed, an existing client or a duplicate (same family as approve and copy). */
export function sentRefusal(status: CompanyStatus): string | null {
  if (!isCompanyBlocked(status)) return null;
  switch (status) {
    case "ON_HOLD":
      return "This company is on hold, so this draft cannot be marked as sent. Release the hold first.";
    case "SUPPRESSED":
      return "This company is on your suppression list, so this draft cannot be marked as sent.";
    case "BLOCKED_EXISTING_CLIENT":
      return "This company is an existing client, so this draft cannot be marked as sent.";
    default:
      return "This company is on hold or blocked, so this draft cannot be marked as sent.";
  }
}

export const OUTREACH_CHANGED_MESSAGE = "This message changed while you were deciding. Open it again to see where it stands.";

/** The note shown beside a sent message when the company was suppressed, became an existing client or was put on hold after it was sent (decision 3). */
export function companyNoteOf(status: CompanyStatus): OutreachCompanyNote | null {
  return status === "SUPPRESSED" || status === "BLOCKED_EXISTING_CLIENT" || status === "ON_HOLD" ? status : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Dates (the server's own day: `today` comes from the service clock)
// ---------------------------------------------------------------------------------------------------------------------

/** A sent date is from `OUTREACH_SENT_ON_MAX_PAST_DAYS` ago to today, never in the future. `null` when it is fine. ISO dates compare as plain text. */
export function sentOnProblem(sentOn: string, today: string): string | null {
  return sentOn > today || sentOn < addDays(today, -OUTREACH_SENT_ON_MAX_PAST_DAYS) ? "out_of_range" : null;
}

/** A follow-up date is from today to `OUTREACH_FOLLOW_UP_MAX_DAYS` ahead, and never before the day the message was sent. */
export function followUpProblem(followUpOn: string, today: string, sentOn: string): string | null {
  return followUpOn < today || followUpOn > addDays(today, OUTREACH_FOLLOW_UP_MAX_DAYS) || followUpOn < sentOn ? "out_of_range" : null;
}

/** True when the follow-up date has arrived (today or earlier) and there is no outcome yet (decision 7). */
export const isFollowUpDue = (m: Pick<OutreachRow, "outcome" | "follow_up_on">, today: string): boolean => m.outcome === null && m.follow_up_on !== null && m.follow_up_on <= today;

/** True when the outcome ends the reminders: a reply, a meeting or a bounce (decision 5). */
export const clearsFollowUp = (outcome: OutreachOutcome | null): boolean => outcome !== null && OUTREACH_CLEARING_OUTCOMES.includes(outcome);

// ---------------------------------------------------------------------------------------------------------------------
// Lists and numbers (one rule for the Supabase and the in-memory store)
// ---------------------------------------------------------------------------------------------------------------------

export function matchesFilter(m: Pick<OutreachRow, "outcome" | "follow_up_on">, filter: OutreachFilter, today: string): boolean {
  if (filter === "no_outcome") return m.outcome === null;
  if (filter === "due") return isFollowUpDue(m, today);
  return true;
}

/** Newest sent date first; the newest record first within a day. */
export const compareNewestFirst = (a: Pick<OutreachRow, "id" | "sent_on" | "created_at">, b: Pick<OutreachRow, "id" | "sent_on" | "created_at">): number =>
  b.sent_on.localeCompare(a.sent_on) || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);

export function countsOf(rows: readonly Pick<OutreachRow, "outcome" | "follow_up_on">[], today: string): OutreachCounts {
  return { all: rows.length, no_outcome: rows.filter((r) => matchesFilter(r, "no_outcome", today)).length, due: rows.filter((r) => matchesFilter(r, "due", today)).length };
}

/**
 * The Home numbers that come from the sent messages (decision 10): companies contacted, companies that replied (a meeting is a reply), companies with a meeting,
 * and the messages whose follow-up date has arrived and that have no outcome. A company counts once, however many messages it has.
 */
export function countersOf(rows: readonly Pick<OutreachRow, "company_id" | "outcome" | "follow_up_on">[], today: string): OutreachCounters {
  const contacted = new Set<string>();
  const replied = new Set<string>();
  const meetings = new Set<string>();
  let due = 0;
  for (const r of rows) {
    contacted.add(r.company_id);
    if (r.outcome === "REPLIED" || r.outcome === "MEETING") replied.add(r.company_id);
    if (r.outcome === "MEETING") meetings.add(r.company_id);
    if (isFollowUpDue(r, today)) due += 1;
  }
  return { contacted: contacted.size, replied: replied.size, meetings: meetings.size, follow_ups_due: due };
}

/** Companies that are not suppressed, not blocked as existing clients and not a duplicate of another record. A company on hold is still a lead. */
export const NOT_LEAD_STATUSES: readonly CompanyStatus[] = ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"];

export function leadsTotalOf(byStatus: Partial<Record<CompanyStatus, number>>): number {
  return Object.entries(byStatus).reduce((sum, [status, n]) => sum + (NOT_LEAD_STATUSES.includes(status as CompanyStatus) ? 0 : (n ?? 0)), 0);
}

// ---------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------

const iso = (s: string): string => new Date(s).toISOString();

export interface OutreachViewContext {
  roles: readonly Role[];
  /** The signed-in person: only used to say "you"; it never leaves the server. */
  userId: string;
  today: string;
}

/**
 * One sent message as the Outreach page, the company page and the approval view show it. `campaign` (phase C) is the campaign the message was sent in (name and status by id), `null`
 * for a message sent outside a campaign, and `undefined` to leave the field out (not read, or answers written before phase C).
 */
export function toOutreachView(
  row: OutreachRow,
  company: Pick<DraftCompanyInfo, "name" | "domain" | "country" | "status">,
  c: OutreachViewContext,
  campaign?: CampaignRef | null,
): OutreachMessageView {
  return {
    id: row.id,
    draft_id: row.draft_id,
    company_id: row.company_id,
    company_name: company.name,
    domain: company.domain,
    country: company.country,
    channel: row.channel,
    sent_on: row.sent_on,
    sent_by_you: row.sent_by !== null && row.sent_by === c.userId,
    outcome: row.outcome,
    outcome_at: row.outcome_at ? iso(row.outcome_at) : null,
    outcome_source: outcomeSourceOf(row),
    follow_up_on: row.follow_up_on,
    follow_up_due: isFollowUpDue(row, c.today),
    company_note: companyNoteOf(company.status),
    ...(campaign === undefined ? {} : { campaign }),
    source: row.source ?? "person",
    can_update: hasAnyRole(c.roles, DRAFT_REVIEWER_ROLES),
    created_at: iso(row.created_at),
  };
}

/**
 * What the approval view needs to show Mark as sent: whether the signed-in person may mark THIS draft now, why not when a hold or a block is the reason, and the
 * message when it is already marked. `sent` is null when there is none.
 */
export function draftOutreachOf(a: {
  row: { state: string };
  company: DraftCompanyInfo;
  sent: OutreachRow | null;
  roles: readonly Role[];
  userId: string;
  today: string;
  /** Phase C: the campaign `sent` was sent in (see `toOutreachView`). */
  campaign?: CampaignRef | null;
}): DraftOutreach {
  const exported = a.row.state === "EXPORTED";
  const open = exported && a.sent === null;
  const refusal = open ? sentRefusal(a.company.status) : null;
  return {
    can_mark_sent: open && refusal === null && hasAnyRole(a.roles, DRAFT_REVIEWER_ROLES),
    blocked_reason: refusal,
    sent: a.sent ? toOutreachView(a.sent, a.company, { roles: a.roles, userId: a.userId, today: a.today }, a.campaign) : null,
  };
}
