import { MarkSentInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { markSent } from "@/lib/server/outreach-service";

/**
 * POST /api/drafts/[id]/sent (Reviewer or Admin): records that a PERSON sent an EXPORTED draft, by email or on LinkedIn (201 with the sent message). Refused with 409 when the
 * draft is not EXPORTED, was marked already, or its company is on hold, suppressed or an existing client. Nothing is sent and no other system is called (CR-015).
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  const input = await parseBody(req, MarkSentInput);
  return json(await markSent(session, id, input), 201);
});
