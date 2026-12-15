/**
 * CR-015 phase C: campaigns. A named group of companies with a funnel of numbers read from the business tables. Owner: coordinator. Workstreams
 * import from here and request changes through the coordinator. Binding design: project-docs/cr015-kickoff.md decisions 8, 9, 14 to 17 and the
 * section "Phase C design".
 *
 *   GET    /api/campaigns?status=                       CampaignListQuery   -> CampaignList     all roles, own organization only
 *   POST   /api/campaigns                               CampaignCreateInput -> CampaignView     Reviewer or Admin, 201
 *   GET    /api/campaigns/[id]                                              -> CampaignDetail   all roles
 *   PATCH  /api/campaigns/[id]                          CampaignUpdateInput -> CampaignView     Reviewer or Admin (rename, change the channel, archive)
 *   POST   /api/campaigns/[id]/companies                CampaignCompaniesInput -> CampaignAddResult   Reviewer or Admin
 *   DELETE /api/campaigns/[id]/companies/[companyId]                        -> CampaignView     Reviewer or Admin
 *   GET    /api/outreach?campaign_id=                   OutreachQuery.campaign_id (outreach.ts)
 *   GET    /api/companies/[id]/outreach                 CompanyOutreach.campaign (outreach.ts)
 *
 * What a campaign is NOT: it never starts research, never creates or changes a draft, never marks anything sent and never sends. Adding a company is a
 * grouping and nothing else (FR-CMP-3). The `channel` is a label for the person ("email", "linkedin", "both"); Mark as sent still takes its own channel
 * and the two may differ. Nothing about a campaign is read from the audit log. Audit events carry ids and counts only (no campaign name, no company name).
 *
 * Rules (decision 8):
 * - `name` is 1 to 80 characters after trimming and unique per organization, compared without regard to case. Plain text, never markup.
 * - A company is in at most ONE ACTIVE campaign at a time. Adding it to a second active campaign is reported in `skipped` (reason `in_other_campaign`), never
 *   moved silently. To move a company a person removes it from the first campaign and adds it to the second.
 * - Archiving is final in this version: an ARCHIVED campaign keeps its name, its members and its numbers, accepts no new company and frees its companies
 *   (they may join another active campaign). A new campaign is the way to start again. Renaming an archived campaign is allowed; changing its channel is not.
 * - A company that is SUPPRESSED, BLOCKED_EXISTING_CLIENT or DUPLICATE is not a lead: it can not be added (`skipped`, reason `not_a_lead`). ON_HOLD can: the
 *   hold may be released later, and Mark as sent still refuses while it lasts.
 * - Any company id that is not a company of the caller's organization makes the whole call 404 with the same body as an unknown id, writes nothing, and a
 *   company of ANOTHER organization is audited as CROSS_ORG_ACCESS_DENIED. The same holds for a campaign id.
 * - Reviewer and Admin manage campaigns; every role reads them (decision 8, open for the owner to confirm).
 *
 * Funnel (decision 9; every number counts companies, not messages, and comes from the business tables):
 * - `companies`: the campaign's members (a member is a company added and not removed).
 * - `researched`: members that have been researched: company status RESEARCHED, or a draft in any state, or a sent message.
 * - `draft_ready`: members with a draft in DRAFT_READY, EDITED, APPROVED or EXPORTED, or a sent message.
 * - `approved`: members with a draft in APPROVED or EXPORTED, or a sent message.
 * - `sent`: companies with a sent message whose `campaign_id` is this campaign. `outreach_messages.campaign_id` copies the company's active campaign at Mark as
 *   sent, so removing a company or archiving later never rewrites what was already sent. For that reason `sent` can be larger than the later steps of a
 *   company that was removed afterwards: the numbers are honest about what happened, not forced into a funnel shape.
 * - `replied`: those companies with the outcome REPLIED or MEETING. `meetings`: with MEETING. `follow_ups_due`: sent messages of the campaign whose follow-up
 *   date has arrived and that have no outcome (the same test as the Due filter, `isFollowUpDue`).
 */
import { z } from "zod";
// CAMPAIGN_NAME_MAX, CampaignStatus and CampaignRef live in outreach.ts (a sent message names its campaign); importing one way only keeps the modules free of a cycle.
import { CAMPAIGN_NAME_MAX, CampaignRef, CampaignStatus, OutreachOutcome } from "./outreach";
import { CompanyStatus, DraftState } from "./status";

const Id = z.string().min(1);
const IsoDateTime = z.iso.datetime({ offset: true });
const Count = z.number().int().min(0);

// ---------------------------------------------------------------------------------------------------------------------
// Values and limits
// ---------------------------------------------------------------------------------------------------------------------

export const CAMPAIGN_CHANNELS = ["email", "linkedin", "both"] as const;
export const CampaignChannel = z.enum(CAMPAIGN_CHANNELS);
export type CampaignChannel = z.infer<typeof CampaignChannel>;
export const CAMPAIGN_CHANNEL_LABEL: Record<CampaignChannel, string> = { email: "Email", linkedin: "LinkedIn", both: "Email and LinkedIn" };

/** Most company ids in one "add to campaign" call (the Companies list adds the ones ticked on the page; a shortlist is at most this many). */
export const CAMPAIGN_ADD_MAX = 200;
/** Most campaigns in one list, and most member rows in one detail answer. */
export const CAMPAIGN_LIST_MAX = 200;
export const CAMPAIGN_COMPANIES_MAX = 500;

/** Fixed sentences (409 answers and field errors). The UI shows them as they are. */
export const CAMPAIGN_NAME_TAKEN_MESSAGE = "You already have a campaign with this name. Choose another name.";
export const CAMPAIGN_ARCHIVED_MESSAGE = "This campaign is archived. Start a new campaign to add companies.";
/** 409 when a company is removed from an ARCHIVED campaign (an archived campaign keeps its members and its numbers). */
export const CAMPAIGN_ARCHIVED_REMOVE_MESSAGE = "This campaign is archived. It keeps its companies and its numbers.";
export const CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE = "An archived campaign keeps its channel.";
export const CAMPAIGN_NOT_A_LEAD_MESSAGE = "This company is suppressed, an existing client or a duplicate, so it can not join a campaign.";
export const CAMPAIGN_IN_OTHER_MESSAGE = "This company is already in another active campaign. Remove it there first.";
export const CAMPAIGN_NOT_A_MEMBER_MESSAGE = "This company is not in this campaign.";
export const CAMPAIGN_NOTHING_STARTED_NOTE = "Adding companies to a campaign does not start research or write a message.";

// ---------------------------------------------------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------------------------------------------------

const CampaignName = z
  .string()
  .trim()
  .min(1, "Give the campaign a name")
  .max(CAMPAIGN_NAME_MAX, `Use at most ${CAMPAIGN_NAME_MAX} characters`);

/** POST /api/campaigns. */
export const CampaignCreateInput = z.object({ name: CampaignName, channel: CampaignChannel }).strict();
export type CampaignCreateInput = z.infer<typeof CampaignCreateInput>;

/** PATCH /api/campaigns/[id]: at least one field. `status` can only be set to ARCHIVED (archiving is final). */
export const CampaignUpdateInput = z
  .object({ name: CampaignName.optional(), channel: CampaignChannel.optional(), status: z.literal("ARCHIVED").optional() })
  .strict()
  .refine((v) => v.name !== undefined || v.channel !== undefined || v.status !== undefined, { message: "Change at least one thing" });
export type CampaignUpdateInput = z.infer<typeof CampaignUpdateInput>;

/** POST /api/campaigns/[id]/companies: the company ids (a uuid each), no duplicates. */
export const CampaignCompaniesInput = z
  .object({
    company_ids: z
      .array(z.uuid("Not a company id"))
      .min(1, "Choose at least one company")
      .max(CAMPAIGN_ADD_MAX, `Add at most ${CAMPAIGN_ADD_MAX} companies at a time`),
  })
  .strict()
  .refine((v) => new Set(v.company_ids).size === v.company_ids.length, { message: "Each company only once", path: ["company_ids"] });
export type CampaignCompaniesInput = z.infer<typeof CampaignCompaniesInput>;

/** GET /api/campaigns?status=. Default: the active campaigns. */
export const CAMPAIGN_STATUS_FILTERS = ["active", "archived", "all"] as const;
export const CampaignListQuery = z.object({ status: z.enum(CAMPAIGN_STATUS_FILTERS).default("active") });
export type CampaignListQuery = z.infer<typeof CampaignListQuery>;

// ---------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------

export const CampaignFunnel = z.object({
  companies: Count,
  researched: Count,
  draft_ready: Count,
  approved: Count,
  sent: Count,
  replied: Count,
  meetings: Count,
  follow_ups_due: Count,
});
export type CampaignFunnel = z.infer<typeof CampaignFunnel>;

/** One campaign with its numbers. Never a user id. */
export const CampaignView = z.object({
  id: Id,
  name: z.string().min(1).max(CAMPAIGN_NAME_MAX),
  channel: CampaignChannel,
  status: CampaignStatus,
  created_at: IsoDateTime,
  /** Null while ACTIVE. */
  archived_at: IsoDateTime.nullable(),
  funnel: CampaignFunnel,
  /** What the signed-in person may do now: Reviewer or Admin, and the campaign is not archived (renaming an archived one is the only change left; see the rules). */
  can_manage: z.boolean(),
});
export type CampaignView = z.infer<typeof CampaignView>;

/** GET /api/campaigns: newest first. `counts` are for the whole organization, whatever the filter. */
export const CampaignList = z.object({
  campaigns: z.array(CampaignView).max(CAMPAIGN_LIST_MAX),
  counts: z.object({ active: Count, archived: Count }),
  /** Whether the signed-in person may create campaigns (Reviewer or Admin). */
  can_create: z.boolean(),
});
export type CampaignList = z.infer<typeof CampaignList>;

/** One member company of a campaign, with where it stands. */
export const CampaignCompanyRow = z.object({
  company_id: Id,
  name: z.string().min(1),
  domain: z.string().min(1),
  country: z.string().length(2),
  status: CompanyStatus,
  /** The state of the company's newest first-message draft, or null when it has none. */
  draft_state: DraftState.nullable(),
  /** The outcome of the company's message sent in this campaign, or null (none sent, or no outcome yet). */
  outcome: OutreachOutcome.nullable(),
  sent: z.boolean(),
  added_at: IsoDateTime,
});
export type CampaignCompanyRow = z.infer<typeof CampaignCompanyRow>;

/** GET /api/campaigns/[id]: the campaign and its members, newest added first. `truncated` is true when there are more than CAMPAIGN_COMPANIES_MAX. */
export const CampaignDetail = z.object({
  campaign: CampaignView,
  companies: z.array(CampaignCompanyRow).max(CAMPAIGN_COMPANIES_MAX),
  truncated: z.boolean(),
});
export type CampaignDetail = z.infer<typeof CampaignDetail>;

/** Why a company in an "add" call was not added. */
export const CampaignSkipReason = z.enum(["in_other_campaign", "not_a_lead"]);
export type CampaignSkipReason = z.infer<typeof CampaignSkipReason>;

/**
 * POST /api/campaigns/[id]/companies: the ones added, the ones that were already in this campaign (nothing changes), and the ones left out with the reason.
 * `skipped[].campaign` names the other active campaign for `in_other_campaign`. `campaign` is the campaign after the call.
 */
export const CampaignAddResult = z.object({
  added: Count,
  already_in_campaign: Count,
  skipped: z.array(z.object({ company_id: Id, reason: CampaignSkipReason, campaign: CampaignRef.nullable() })).max(CAMPAIGN_ADD_MAX),
  campaign: CampaignView,
});
export type CampaignAddResult = z.infer<typeof CampaignAddResult>;

// ---------------------------------------------------------------------------------------------------------------------
// Audit (insert-only audit_events): ids and counts only.
// ---------------------------------------------------------------------------------------------------------------------

export const CAMPAIGN_AUDIT_ACTIONS = ["CAMPAIGN_CREATED", "CAMPAIGN_UPDATED", "CAMPAIGN_COMPANY_ADDED", "CAMPAIGN_COMPANY_REMOVED"] as const;
export type CampaignAuditAction = (typeof CAMPAIGN_AUDIT_ACTIONS)[number];
