import { CampaignCreateInput, CampaignListQuery } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole, requireUser } from "@/lib/server/auth";
import { createCampaign, listCampaigns } from "@/lib/server/campaign-service";
import { handle, json, parseBody, parseQuery } from "@/lib/server/http";

/** GET /api/campaigns?status=active|archived|all (all roles, own organization only): the campaigns, newest first, with their funnels and the counts of both statuses. */
export const GET = handle(async (req: Request) => {
  const session = await requireUser();
  return json(await listCampaigns(session, parseQuery(req, CampaignListQuery)));
});

/**
 * POST /api/campaigns (Reviewer or Admin): a new ACTIVE campaign (201 with the campaign). 409 when the organization already has a campaign with this name (case ignored).
 * A campaign groups companies and nothing else: it starts no research, writes no draft and sends nothing (CR-015).
 */
export const POST = handle(async (req: Request) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const input = await parseBody(req, CampaignCreateInput);
  return json(await createCampaign(session, input), 201);
});
