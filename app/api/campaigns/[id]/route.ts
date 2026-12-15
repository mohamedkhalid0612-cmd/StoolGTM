import { CampaignUpdateInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole, requireUser } from "@/lib/server/auth";
import { getCampaignDetail, updateCampaign } from "@/lib/server/campaign-service";
import { handle, json, parseBody } from "@/lib/server/http";

/** GET /api/campaigns/[id] (all roles, own organization only): the campaign with its funnel and its member companies, newest added first. Another organization's id is 404. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireUser();
  const { id } = await ctx.params;
  return json(await getCampaignDetail(session, id));
});

/**
 * PATCH /api/campaigns/[id] (Reviewer or Admin): rename, change the channel, or archive (archiving is final: the campaign keeps its members and numbers, takes no new company and
 * frees its companies). 409 for a name another campaign has, and for a channel change on an archived campaign.
 */
export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  const input = await parseBody(req, CampaignUpdateInput);
  return json(await updateCampaign(session, id, input));
});
