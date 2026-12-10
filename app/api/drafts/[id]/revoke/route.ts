import { RevokeDraftInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { parseOptionalBody } from "@/lib/server/draft-http";
import { revokeDraft } from "@/lib/server/draft-service";
import { handle, json } from "@/lib/server/http";

/** POST /api/drafts/[id]/revoke (Reviewer or Admin): withdraws an approval, only while the draft is APPROVED (before its first copy or export). Empty body. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  await parseOptionalBody(req, RevokeDraftInput);
  return json(await revokeDraft(session, id));
});
