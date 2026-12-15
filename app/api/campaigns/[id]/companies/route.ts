import { CampaignCompaniesInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { addCompanies } from "@/lib/server/campaign-service";
import { handle, json, parseBody } from "@/lib/server/http";

/**
 * POST /api/campaigns/[id]/companies (Reviewer or Admin): adds up to 200 companies to the campaign. Idempotent (a company already in it is counted, not changed). A company in another
 * active campaign or that is not a lead comes back in `skipped`, never as an error. An unknown or another organization's company or campaign is 404 and writes nothing; an archived
 * campaign is 409. Adding starts no research and writes no message.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  const input = await parseBody(req, CampaignCompaniesInput);
  return json(await addCompanies(session, id, input));
});
