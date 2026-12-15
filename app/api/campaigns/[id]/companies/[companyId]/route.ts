import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { removeCompany } from "@/lib/server/campaign-service";
import { handle, json } from "@/lib/server/http";

/**
 * DELETE /api/campaigns/[id]/companies/[companyId] (Reviewer or Admin): the company leaves the campaign (it stays in the history, and a message already sent keeps its campaign).
 * 409 when the company is not a member, or the campaign is archived. Answers with the campaign after the change.
 */
export const DELETE = handle(async (_req: Request, ctx: { params: Promise<{ id: string; companyId: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id, companyId } = await ctx.params;
  return json(await removeCompany(session, id, companyId));
});
