import { SetFollowUpInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { setFollowUp } from "@/lib/server/outreach-service";

/**
 * PUT /api/outreach/[id]/follow-up (Reviewer or Admin): sets or changes the follow-up date (`null` clears it). Refused with 409 while the outcome is REPLIED, MEETING or BOUNCED.
 * Reminders only: nothing is sent.
 */
export const PUT = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  const input = await parseBody(req, SetFollowUpInput);
  return json(await setFollowUp(session, id, input));
});
