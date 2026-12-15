/**
 * CR-015 phase C: campaigns, the pure rules (kickoff decisions 8 and 9; contract lib/contracts/campaign.ts). No database, no framework, no clock of its own.
 * The service that uses these rules is lib/server/campaign-service.ts, the stores are lib/server/campaign-store.ts and outreach-store.ts.
 *
 * A campaign is a grouping and nothing else: nothing here starts research, writes a draft, marks anything sent or sends anything. No view carries a user id, and no
 * name of a campaign or a company is ever placed in an audit event (the service writes ids and counts).
 */
import {
  CAMPAIGN_NAME_MAX,
  type CampaignChannel,
  type CampaignCompanyRow,
  type CampaignFunnel,
  type CampaignListQuery,
  type CampaignRef,
  type CampaignSkipReason,
  type CampaignStatus,
  type CampaignView,
  type CompanyStatus,
  type DraftState,
  type OutreachOutcome,
  type Role,
} from "@/lib/contracts";
import type { DraftCompanyInfo } from "./draft-facts";
import { APPROVED_OR_LATER, DRAFT_READY_OR_LATER, DRAFT_REVIEWER_ROLES } from "./draft-states";
import { isFollowUpDue, NOT_LEAD_STATUSES } from "./outreach";
import { hasAnyRole } from "./roles";

// ---------------------------------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------------------------------

/** One campaign as stored (`campaigns`). `created_by` never leaves the server. */
export interface CampaignRow {
  id: string;
  name: string;
  channel: CampaignChannel;
  status: CampaignStatus;
  created_by: string | null;
  created_at: string;
  /** Null while ACTIVE. */
  archived_at: string | null;
}

/** What the service decides when it creates a campaign (the store adds the time). */
export interface NewCampaign {
  id: string;
  name: string;
  channel: CampaignChannel;
  created_by: string;
}

/** The columns an update may set. Archiving sets `status` and `archived_at` together. */
export interface CampaignPatch {
  name?: string;
  channel?: CampaignChannel;
  status?: "ARCHIVED";
  archived_at?: string;
}

/** A current member (a company added and not removed) of a campaign. Who added it never leaves the server. */
export interface CampaignMemberRow {
  campaign_id: string;
  company_id: string;
  added_at: string;
}

/** What the funnel reads from a member's drafts: the state, and the version to find the newest. */
export interface FunnelDraft {
  company_id: string;
  state: DraftState;
  version: number;
}

/** What the funnel reads from a sent message (`outreach_messages`). */
export interface CampaignMessageRow {
  id: string;
  campaign_id: string | null;
  company_id: string;
  outcome: OutreachOutcome | null;
  follow_up_on: string | null;
  sent_on: string;
  created_at: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// The name (decision 8): 1 to 80 characters after trimming, plain text, unique per organization without regard to case
// ---------------------------------------------------------------------------------------------------------------------

export const CAMPAIGN_NAME_EMPTY_MESSAGE = "Give the campaign a name";
export const CAMPAIGN_NAME_LONG_MESSAGE = `Use at most ${CAMPAIGN_NAME_MAX} characters`;
export const CAMPAIGN_NAME_PLAIN_MESSAGE = "Use plain text without line breaks";
/** A change that lost a race (another person archived the campaign between the read and the write, twice in a row). Not a contract sentence: the screens show it as it is. */
export const CAMPAIGN_CHANGED_MESSAGE = "This campaign changed while you were deciding. Open it again to see where it stands.";

// Control characters (C0 and C1), the line and paragraph separators: none belongs in a name. Built from a string so the source holds no raw separator character.
const CONTROL_CHARACTER = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]");

export type CampaignNameCheck = { ok: true; name: string } | { ok: false; message: string };

/**
 * The name as it is stored (trimmed), or the plain sentence that says what is wrong. The routes already trim and bound the name with the contract's schema; this is the same
 * rule once more in code, plus "plain text": a control character or a line break is refused (the database refuses it too). It never alters the characters.
 */
export function checkCampaignName(raw: string): CampaignNameCheck {
  const name = raw.trim();
  if (name.length === 0) return { ok: false, message: CAMPAIGN_NAME_EMPTY_MESSAGE };
  if (name.length > CAMPAIGN_NAME_MAX) return { ok: false, message: CAMPAIGN_NAME_LONG_MESSAGE };
  if (CONTROL_CHARACTER.test(name)) return { ok: false, message: CAMPAIGN_NAME_PLAIN_MESSAGE };
  return { ok: true, name };
}

/** The key two names are compared by: trimmed and lower-cased (the database's unique index is on lower(name)). */
export const campaignNameKey = (name: string): string => name.trim().toLowerCase();

export const sameCampaignName = (a: string, b: string): boolean => campaignNameKey(a) === campaignNameKey(b);

// ---------------------------------------------------------------------------------------------------------------------
// Who, and which companies
// ---------------------------------------------------------------------------------------------------------------------

/** Reviewer or Admin may create and change campaigns (decision 8). */
export const canManageCampaigns = (roles: readonly Role[]): boolean => hasAnyRole(roles, DRAFT_REVIEWER_ROLES);

/** A company that is SUPPRESSED, BLOCKED_EXISTING_CLIENT or DUPLICATE is not a lead and can not join a campaign. ON_HOLD can (the hold may be released later). */
export const isCampaignLead = (status: CompanyStatus): boolean => !NOT_LEAD_STATUSES.includes(status);

/** Why a company in an "add" call is left out, or null when it may be added. `inOtherCampaign` is true when it is already in another ACTIVE campaign. */
export function skipReasonOf(status: CompanyStatus, inOtherCampaign: boolean): CampaignSkipReason | null {
  if (!isCampaignLead(status)) return "not_a_lead";
  return inOtherCampaign ? "in_other_campaign" : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------------------------------------------------

export const matchesStatusFilter = (status: CampaignStatus, filter: CampaignListQuery["status"]): boolean =>
  filter === "all" || (filter === "active" ? status === "ACTIVE" : status === "ARCHIVED");

/** Newest campaign first; the newest record first at the same instant. */
export const compareCampaignNewestFirst = (a: Pick<CampaignRow, "id" | "created_at">, b: Pick<CampaignRow, "id" | "created_at">): number =>
  b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id);

/** Newest added first; the newest record first at the same instant (the company id breaks a tie so the order never changes between two reads). */
export const compareMemberNewestFirst = (a: Pick<CampaignMemberRow, "company_id" | "added_at">, b: Pick<CampaignMemberRow, "company_id" | "added_at">): number =>
  b.added_at.localeCompare(a.added_at) || b.company_id.localeCompare(a.company_id);

export const campaignCountsOf = (rows: readonly Pick<CampaignRow, "status">[]): { active: number; archived: number } => ({
  active: rows.filter((r) => r.status === "ACTIVE").length,
  archived: rows.filter((r) => r.status === "ARCHIVED").length,
});

// ---------------------------------------------------------------------------------------------------------------------
// The funnel (decision 9). Every number counts companies, not messages, except `follow_ups_due`, which counts messages like Home does.
// ---------------------------------------------------------------------------------------------------------------------

// The two lists of draft states the funnel counts from are in ./draft-states (only the draft modules name the approved state; this file only counts).
export { APPROVED_OR_LATER, DRAFT_READY_OR_LATER };

export interface FunnelInput {
  /** The campaign's current members (added and not removed). */
  members: readonly Pick<CampaignMemberRow, "company_id">[];
  /** The status of each member company. A member whose company is missing here counts as a member and as nothing else. */
  statusOf: ReadonlyMap<string, CompanyStatus>;
  /** The drafts (any version, any state) of the member companies. */
  drafts: readonly Pick<FunnelDraft, "company_id" | "state">[];
  /** The sent messages whose `campaign_id` is this campaign (copied at Mark as sent, so a later removal or an archive never rewrites them). */
  messages: readonly Pick<CampaignMessageRow, "company_id" | "outcome" | "follow_up_on">[];
  /** The server's day (YYYY-MM-DD): a follow-up date on or before it, without an outcome, is due. */
  today: string;
}

/**
 * The numbers of one campaign, from plain rows. The first four count CURRENT members: researched is company status RESEARCHED, a draft in any state, or a sent message of
 * this campaign; draft ready is a draft in DRAFT_READY, EDITED, APPROVED or EXPORTED, or a sent message; approved is APPROVED or EXPORTED, or a sent message. The last four
 * count the campaign's sent messages whether or not the company is still a member, so a removal after sending never rewrites them (the numbers are honest about what happened,
 * not forced into a funnel shape): sent, replied (REPLIED or MEETING), meetings (MEETING) and follow-ups due (`isFollowUpDue`).
 */
export function funnelOf(a: FunnelInput): CampaignFunnel {
  const memberIds = new Set(a.members.map((m) => m.company_id));
  const draftStates = new Map<string, Set<DraftState>>();
  for (const d of a.drafts) {
    if (!memberIds.has(d.company_id)) continue;
    const set = draftStates.get(d.company_id) ?? new Set<DraftState>();
    set.add(d.state);
    draftStates.set(d.company_id, set);
  }

  const sent = new Set<string>();
  const replied = new Set<string>();
  const meetings = new Set<string>();
  let due = 0;
  for (const m of a.messages) {
    sent.add(m.company_id);
    if (m.outcome === "REPLIED" || m.outcome === "MEETING") replied.add(m.company_id);
    if (m.outcome === "MEETING") meetings.add(m.company_id);
    if (isFollowUpDue(m, a.today)) due += 1;
  }

  let researched = 0;
  let draftReady = 0;
  let approved = 0;
  for (const id of memberIds) {
    const states = draftStates.get(id);
    const hasSent = sent.has(id);
    if (hasSent || a.statusOf.get(id) === "RESEARCHED" || (states !== undefined && states.size > 0)) researched += 1;
    if (hasSent || (states !== undefined && DRAFT_READY_OR_LATER.some((s) => states.has(s)))) draftReady += 1;
    if (hasSent || (states !== undefined && APPROVED_OR_LATER.some((s) => states.has(s)))) approved += 1;
  }

  return { companies: memberIds.size, researched, draft_ready: draftReady, approved, sent: sent.size, replied: replied.size, meetings: meetings.size, follow_ups_due: due };
}

/** An empty funnel: a campaign with no member and no message. */
export const emptyFunnel = (): CampaignFunnel => ({ companies: 0, researched: 0, draft_ready: 0, approved: 0, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0 });

// ---------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------

const iso = (s: string): string => new Date(s).toISOString();

export interface CampaignViewContext {
  roles: readonly Role[];
}

/** One campaign with its numbers. `can_manage`: Reviewer or Admin, and the campaign is not archived (a rename of an archived one is the only change left). */
export function toCampaignView(row: CampaignRow, funnel: CampaignFunnel, c: CampaignViewContext): CampaignView {
  return {
    id: row.id,
    name: row.name,
    channel: row.channel,
    status: row.status,
    created_at: iso(row.created_at),
    archived_at: row.archived_at ? iso(row.archived_at) : null,
    funnel,
    can_manage: row.status === "ACTIVE" && canManageCampaigns(c.roles),
  };
}

/** A campaign as another view names it (a sent message, a company page). */
export const toCampaignRef = (row: Pick<CampaignRow, "id" | "name" | "status">): CampaignRef => ({ id: row.id, name: row.name, status: row.status });

/** The outcome that tells the most about a company in one campaign, when several messages exist (a meeting is a reply is better than no reply). */
const OUTCOME_RANK: Record<OutreachOutcome, number> = { MEETING: 4, REPLIED: 3, NO_REPLY: 2, BOUNCED: 1 };

export function bestOutcome(outcomes: readonly (OutreachOutcome | null)[]): OutreachOutcome | null {
  let best: OutreachOutcome | null = null;
  for (const o of outcomes) if (o !== null && (best === null || OUTCOME_RANK[o] > OUTCOME_RANK[best])) best = o;
  return best;
}

/**
 * The member rows of the detail page, newest added first. `draft_state` is the state of the company's newest FIRST-MESSAGE draft (highest version; the store hands over drafts of
 * sequence 1 only: a follow-up never shows as the member's draft state, CR-015 phase D, D3), or null. `outcome` and `sent` come from the company's messages sent in THIS campaign. A member whose company cannot be read is left out.
 */
export function toCampaignCompanyRows(a: {
  members: readonly CampaignMemberRow[];
  companies: ReadonlyMap<string, Pick<DraftCompanyInfo, "name" | "domain" | "country" | "status">>;
  drafts: readonly FunnelDraft[];
  messages: readonly Pick<CampaignMessageRow, "company_id" | "outcome">[];
}): CampaignCompanyRow[] {
  const newestDraft = new Map<string, FunnelDraft>();
  for (const d of a.drafts) {
    const have = newestDraft.get(d.company_id);
    if (!have || d.version > have.version) newestDraft.set(d.company_id, d);
  }
  const outcomes = new Map<string, (OutreachOutcome | null)[]>();
  for (const m of a.messages) outcomes.set(m.company_id, [...(outcomes.get(m.company_id) ?? []), m.outcome]);

  return [...a.members].sort(compareMemberNewestFirst).flatMap((m) => {
    const company = a.companies.get(m.company_id);
    if (!company) return [];
    const mine = outcomes.get(m.company_id);
    return [
      {
        company_id: m.company_id,
        name: company.name,
        domain: company.domain,
        country: company.country,
        status: company.status,
        draft_state: newestDraft.get(m.company_id)?.state ?? null,
        outcome: mine ? bestOutcome(mine) : null,
        sent: mine !== undefined,
        added_at: iso(m.added_at),
      },
    ];
  });
}
