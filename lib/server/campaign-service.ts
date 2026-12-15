/**
 * CR-015 phase C: campaigns (kickoff decisions 8, 9 and 14 to 17; contract lib/contracts/campaign.ts). Route handlers stay thin: they run the role guard and call one function
 * here. The organization id comes from the session, never from input.
 *
 * A campaign is a grouping and nothing else: nothing here starts research, creates or changes a draft, marks anything sent or sends anything, and adding a company writes
 * nothing but the membership. The rules that need the data are plain code here and in lib/domain/campaign.ts: a name is 1 to 80 characters and unique per organization without
 * regard to case (409 otherwise), a company is in at most one ACTIVE campaign (the one it is in is named in `skipped`, never moved silently), a company that is suppressed, an
 * existing client or a duplicate is not a lead (`skipped`), an archived campaign takes no company and keeps its channel (409), archiving is final and frees the companies.
 * Adding is idempotent: a company already in the campaign counts as `already_in_campaign` and changes nothing.
 *
 * The roles are decided by the routes (Reviewer or Admin for every write; every signed-in role may read). Another organization's campaign or company is 404 with the same body as
 * an unknown id, and is audited as CROSS_ORG_ACCESS_DENIED (ids only); nothing else is written then.
 *
 * Audit rows hold ids, counts and what changed (never the name of a campaign or of a company). Every number of the funnel is read from the business tables, never from the audit log.
 */
import { randomUUID } from "node:crypto";
import {
  CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE,
  CAMPAIGN_ARCHIVED_MESSAGE,
  CAMPAIGN_ARCHIVED_REMOVE_MESSAGE,
  CAMPAIGN_COMPANIES_MAX,
  CAMPAIGN_LIST_MAX,
  CAMPAIGN_NAME_TAKEN_MESSAGE,
  CAMPAIGN_NOT_A_MEMBER_MESSAGE,
  type CampaignAddResult,
  type CampaignAuditAction,
  type CampaignCompaniesInput,
  type CampaignCreateInput,
  type CampaignDetail,
  type CampaignFunnel,
  type CampaignList,
  type CampaignListQuery,
  type CampaignRef,
  type CampaignUpdateInput,
  type CampaignView,
} from "@/lib/contracts";
import {
  CAMPAIGN_CHANGED_MESSAGE,
  canManageCampaigns,
  checkCampaignName,
  emptyFunnel,
  funnelOf,
  skipReasonOf,
  toCampaignCompanyRows,
  toCampaignRef,
  toCampaignView,
  type CampaignMemberRow,
  type CampaignMessageRow,
  type CampaignPatch,
  type CampaignRow,
  type FunnelDraft,
} from "@/lib/domain/campaign";
import type { DraftCompanyInfo } from "@/lib/domain/draft-facts";
import type { SessionContext } from "./auth";
import { findCampaign } from "./campaign-refs";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { outreachNow, outreachToday } from "./outreach-service";
import type { Store } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const conflict = (message: string, fields?: Record<string, string>): ApiError => new ApiError("CONFLICT", message, fields);
const invalid = (fields: Record<string, string>): ApiError => new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", fields);
const nameTaken = (): ApiError => conflict(CAMPAIGN_NAME_TAKEN_MESSAGE, { name: CAMPAIGN_NAME_TAKEN_MESSAGE });

// ---------------------------------------------------------------------------------------------------------------------
// Audit (ids, counts and what changed: never the name of a campaign or of a company)
// ---------------------------------------------------------------------------------------------------------------------

async function audit(ctx: SessionContext, store: Store, action: CampaignAuditAction, campaignId: string, details: Record<string, unknown>): Promise<void> {
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action, targetType: "campaign", targetId: campaignId, details });
}

// ---------------------------------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------------------------------

/** The company of the caller's organization, or 404 (another organization's company is audited as CROSS_ORG_ACCESS_DENIED and looks like a missing one). */
async function findCompany(ctx: SessionContext, store: Store, id: string): Promise<DraftCompanyInfo> {
  if (!UUID.test(id)) throw notFound();
  const [company] = await store.getCampaignCompanyInfos(ctx.org.id, [id]);
  if (company) return company;
  if (await store.existsInOtherOrg("company", id, ctx.org.id)) {
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "company", targetId: id });
  }
  throw notFound();
}

/** Everything the funnel and the member rows read, for these campaigns: batched, never one query per campaign. */
interface FunnelData {
  members: CampaignMemberRow[];
  messages: CampaignMessageRow[];
  companies: Map<string, DraftCompanyInfo>;
  drafts: FunnelDraft[];
}

async function loadFunnelData(ctx: SessionContext, store: Store, campaignIds: readonly string[]): Promise<FunnelData> {
  if (campaignIds.length === 0) return { members: [], messages: [], companies: new Map(), drafts: [] };
  const org = ctx.org.id;
  const [members, messages] = await Promise.all([store.listCampaignMembers(org, campaignIds), store.listCampaignMessages(org, campaignIds)]);
  const companyIds = [...new Set(members.map((m) => m.company_id))];
  const [infos, drafts] = await Promise.all([store.getCampaignCompanyInfos(org, companyIds), store.listCompanyDraftStates(org, companyIds)]);
  return { members, messages, companies: new Map(infos.map((c) => [c.id, c])), drafts };
}

/** The funnel of one campaign out of data loaded for several. */
function funnelFor(campaignId: string, data: FunnelData, today: string): CampaignFunnel {
  const members = data.members.filter((m) => m.campaign_id === campaignId);
  if (members.length === 0 && !data.messages.some((m) => m.campaign_id === campaignId)) return emptyFunnel();
  const memberIds = new Set(members.map((m) => m.company_id));
  const statusOf = new Map<string, DraftCompanyInfo["status"]>();
  for (const id of memberIds) {
    const company = data.companies.get(id);
    if (company) statusOf.set(id, company.status);
  }
  return funnelOf({ members, statusOf, drafts: data.drafts.filter((d) => memberIds.has(d.company_id)), messages: data.messages.filter((m) => m.campaign_id === campaignId), today });
}

async function viewOf(ctx: SessionContext, store: Store, row: CampaignRow): Promise<CampaignView> {
  const data = await loadFunnelData(ctx, store, [row.id]);
  return toCampaignView(row, funnelFor(row.id, data, outreachToday()), { roles: ctx.roles });
}

// ---------------------------------------------------------------------------------------------------------------------
// Reads (all roles)
// ---------------------------------------------------------------------------------------------------------------------

/** GET /api/campaigns?status=: the organization's campaigns for one filter (default: the active ones), newest first, with their funnels; `counts` are for the whole organization. */
export async function listCampaigns(ctx: SessionContext, query: CampaignListQuery): Promise<CampaignList> {
  const { store } = await getDeps();
  const [rows, counts] = await Promise.all([store.listCampaigns(ctx.org.id, query.status, CAMPAIGN_LIST_MAX), store.countCampaigns(ctx.org.id)]);
  const data = await loadFunnelData(ctx, store, rows.map((r) => r.id));
  const today = outreachToday();
  return { campaigns: rows.map((r) => toCampaignView(r, funnelFor(r.id, data, today), { roles: ctx.roles })), counts, can_create: canManageCampaigns(ctx.roles) };
}

/** GET /api/campaigns/[id]: the campaign and its members, newest added first (at most CAMPAIGN_COMPANIES_MAX; `truncated` says there are more). Another organization's id is 404. */
export async function getCampaignDetail(ctx: SessionContext, id: string): Promise<CampaignDetail> {
  const { store } = await getDeps();
  const row = await findCampaign(ctx, store, id);
  const data = await loadFunnelData(ctx, store, [row.id]);
  const companies = toCampaignCompanyRows({ members: data.members, companies: data.companies, drafts: data.drafts, messages: data.messages.filter((m) => m.campaign_id === row.id) });
  return {
    campaign: toCampaignView(row, funnelFor(row.id, data, outreachToday()), { roles: ctx.roles }),
    companies: companies.slice(0, CAMPAIGN_COMPANIES_MAX),
    truncated: data.members.length > CAMPAIGN_COMPANIES_MAX,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Create, change, archive (Reviewer, Admin)
// ---------------------------------------------------------------------------------------------------------------------

/** POST /api/campaigns (Reviewer or Admin): a new ACTIVE campaign. 409 when the organization already has a campaign with this name (case ignored). Nothing else is started. */
export async function createCampaign(ctx: SessionContext, input: CampaignCreateInput): Promise<CampaignView> {
  const { store } = await getDeps();
  const checked = checkCampaignName(input.name);
  if (!checked.ok) throw invalid({ name: checked.message });
  const saved = await store.insertCampaign(ctx.org.id, { id: randomUUID(), name: checked.name, channel: input.channel, created_by: ctx.user.id });
  if (!saved.ok) throw nameTaken();
  await audit(ctx, store, "CAMPAIGN_CREATED", saved.row.id, { channel: saved.row.channel });
  return toCampaignView(saved.row, emptyFunnel(), { roles: ctx.roles });
}

/**
 * PATCH /api/campaigns/[id] (Reviewer or Admin): rename, change the channel, archive. Archiving is final: the campaign keeps its name, members and numbers, takes no new company and
 * frees its companies. An archived campaign can be renamed but keeps its channel (409). A change that changes nothing (the same name, the same channel, archiving an archived
 * campaign) writes and audits nothing. 409 for a name another campaign has (case ignored).
 */
export async function updateCampaign(ctx: SessionContext, id: string, input: CampaignUpdateInput): Promise<CampaignView> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  let name: string | undefined;
  if (input.name !== undefined) {
    const checked = checkCampaignName(input.name);
    if (!checked.ok) throw invalid({ name: checked.message });
    name = checked.name;
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const row = await findCampaign(ctx, store, id);
    const nameChanged = name !== undefined && name !== row.name;
    const channelChanged = input.channel !== undefined && input.channel !== row.channel;
    const archive = input.status === "ARCHIVED" && row.status === "ACTIVE";
    if (channelChanged && row.status === "ARCHIVED") throw conflict(CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE);
    if (!nameChanged && !channelChanged && !archive) return viewOf(ctx, store, row);

    const patch: CampaignPatch = {
      ...(nameChanged ? { name } : {}),
      ...(channelChanged ? { channel: input.channel } : {}),
      ...(archive ? { status: "ARCHIVED" as const, archived_at: outreachNow().toISOString() } : {}),
    };
    const freed = archive ? (await store.listCampaignMembers(org, [row.id])).length : 0;
    // Changing the channel or archiving is a compare-and-set on the status the caller read; a rename is allowed whatever the status.
    const updated = await store.updateCampaign(org, row.id, patch, channelChanged || archive ? row.status : undefined);
    if (!updated.ok) {
      if (updated.reason === "name_taken") throw nameTaken();
      continue; // another person archived it between the read and the write: read it again and decide once more
    }
    await audit(ctx, store, "CAMPAIGN_UPDATED", row.id, {
      ...(nameChanged ? { name_changed: true } : {}),
      ...(channelChanged ? { previous_channel: row.channel, channel: updated.row.channel } : {}),
      ...(archive ? { archived: true, companies_freed: freed } : {}),
    });
    return viewOf(ctx, store, updated.row);
  }
  throw conflict(CAMPAIGN_CHANGED_MESSAGE);
}

// ---------------------------------------------------------------------------------------------------------------------
// Members (Reviewer, Admin)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * POST /api/campaigns/[id]/companies (Reviewer or Admin): adds up to 200 companies. Any id that is not a company of the caller's organization makes the whole call 404 (another
 * organization's is audited) and writes nothing; an archived campaign is 409. A company already in this campaign is counted and left as it is; a company in another ACTIVE campaign
 * or that is not a lead (suppressed, existing client, duplicate) is reported in `skipped`, never moved and never an error. Adding starts no research and writes no message.
 */
export async function addCompanies(ctx: SessionContext, id: string, input: CampaignCompaniesInput): Promise<CampaignAddResult> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const campaign = await findCampaign(ctx, store, id);

  const ids = input.company_ids;
  const known = new Map((await store.getCampaignCompanyInfos(org, ids)).map((c) => [c.id, c]));
  const unknown = ids.filter((c) => !known.has(c));
  if (unknown.length > 0) {
    const foreign = (await Promise.all(unknown.map(async (c) => ((await store.existsInOtherOrg("company", c, org)) ? c : null)))).filter((c): c is string => c !== null);
    for (const c of foreign) await store.audit({ orgId: org, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "company", targetId: c });
    throw notFound();
  }
  if (campaign.status !== "ACTIVE") throw conflict(CAMPAIGN_ARCHIVED_MESSAGE);

  const members = await store.getCampaignMemberIds(org, campaign.id, ids);
  const activeElsewhere = await store.getActiveCampaignIds(org, ids);
  const skippedBy = new Map<string, { reason: "in_other_campaign" | "not_a_lead"; campaignId: string | null }>();
  const toAdd: string[] = [];
  let already = 0;
  for (const companyId of ids) {
    if (members.has(companyId)) {
      already += 1;
      continue;
    }
    const other = activeElsewhere.get(companyId);
    const reason = skipReasonOf((known.get(companyId) as DraftCompanyInfo).status, other !== undefined && other !== campaign.id);
    if (reason) skippedBy.set(companyId, { reason, campaignId: reason === "in_other_campaign" ? (other ?? null) : null });
    else toAdd.push(companyId);
  }

  const result = await store.addCampaignCompanies(org, campaign.id, toAdd, ctx.user.id);
  if (!result.ok) throw conflict(CAMPAIGN_ARCHIVED_MESSAGE); // archived by someone else between the read and the write
  already += result.already.length;
  if (result.elsewhere.length > 0) {
    // two people added at the same moment and the other one got there first: the database refused these, they are reported like the others
    const now = await store.getActiveCampaignIds(org, result.elsewhere);
    for (const companyId of result.elsewhere) skippedBy.set(companyId, { reason: "in_other_campaign", campaignId: now.get(companyId) ?? null });
  }

  const otherIds = [...new Set([...skippedBy.values()].map((s) => s.campaignId).filter((c): c is string => c !== null))];
  const refs = new Map<string, CampaignRef>((await store.getCampaigns(org, otherIds)).map((c) => [c.id, toCampaignRef(c)]));
  const skipped = ids.flatMap((companyId) => {
    const s = skippedBy.get(companyId);
    return s ? [{ company_id: companyId, reason: s.reason, campaign: s.campaignId ? (refs.get(s.campaignId) ?? null) : null }] : [];
  });

  if (result.added.length > 0) await audit(ctx, store, "CAMPAIGN_COMPANY_ADDED", campaign.id, { count: result.added.length, company_ids: result.added });
  return { added: result.added.length, already_in_campaign: already, skipped, campaign: await viewOf(ctx, store, campaign) };
}

/**
 * DELETE /api/campaigns/[id]/companies/[companyId] (Reviewer or Admin): a company leaves the campaign. The row stays as history, so a message already sent keeps its campaign
 * (`outreach_messages.campaign_id` is never rewritten). 404 for an unknown or another organization's campaign or company; 409 when the company is not a member, and when the
 * campaign is archived (an archived campaign keeps its members).
 */
export async function removeCompany(ctx: SessionContext, id: string, companyId: string): Promise<CampaignView> {
  const { store } = await getDeps();
  const campaign = await findCampaign(ctx, store, id);
  const company = await findCompany(ctx, store, companyId);
  if (campaign.status !== "ACTIVE") throw conflict(CAMPAIGN_ARCHIVED_REMOVE_MESSAGE);
  const result = await store.removeCampaignCompany(ctx.org.id, campaign.id, company.id, ctx.user.id, outreachNow().toISOString());
  if (result === "archived") throw conflict(CAMPAIGN_ARCHIVED_REMOVE_MESSAGE);
  if (result === "not_member") throw conflict(CAMPAIGN_NOT_A_MEMBER_MESSAGE);
  await audit(ctx, store, "CAMPAIGN_COMPANY_REMOVED", campaign.id, { count: 1, company_ids: [company.id] });
  return viewOf(ctx, store, campaign);
}
