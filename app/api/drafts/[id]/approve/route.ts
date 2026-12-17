import { ApproveDraftInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { parseOptionalBody } from "@/lib/server/draft-http";
import { approveDraft } from "@/lib/server/draft-service";
import { handle, json } from "@/lib/server/http";

/**
 * POST /api/drafts/[id]/approve (Reviewer or Admin): approves ONE draft. A company in Germany needs `consent_confirmed: true` (409 without it, F5).
 * A Reviewer may approve a draft they requested; it is logged (F8). There is no bulk approve. (While Autopilot is on for the organization the system approves too, one draft at a time and only through
 * its code-enforced gate in lib/server/draft-autopilot.ts; with Autopilot off, the default, nothing approves by itself.)
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  const input = await parseOptionalBody(req, ApproveDraftInput);
  return json(await approveDraft(session, id, input));
});
