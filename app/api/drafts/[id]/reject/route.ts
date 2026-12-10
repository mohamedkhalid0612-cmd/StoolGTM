import { RejectDraftInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { rejectDraft } from "@/lib/server/draft-service";
import { handle, json, parseBody } from "@/lib/server/http";

/** POST /api/drafts/[id]/reject (Reviewer or Admin): rejects ONE draft; a reason is required and stored with the draft (never in the audit log). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  const input = await parseBody(req, RejectDraftInput);
  return json(await rejectDraft(session, id, input));
});
