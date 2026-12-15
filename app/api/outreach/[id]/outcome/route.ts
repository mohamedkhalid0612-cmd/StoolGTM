import { SetOutcomeInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { setOutcome } from "@/lib/server/outreach-service";

/**
 * PUT /api/outreach/[id]/outcome (Reviewer or Admin): sets or changes what happened (`null` clears it). Allowed while a hold is open. A reply, a meeting or a bounce clears the
 * follow-up date. Every change is audited with the previous value.
 */
export const PUT = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  const input = await parseBody(req, SetOutcomeInput);
  return json(await setOutcome(session, id, input));
});
