import { CopyDraftInput } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { copyDraft } from "@/lib/server/draft-service";
import { handle, json, parseBody } from "@/lib/server/http";

/**
 * POST /api/drafts/[id]/copy (Reviewer or Admin): the text to copy. Email = subject, message and the footer reminder; LinkedIn = the message only.
 * The first copy of an APPROVED draft moves it to EXPORTED; copying it again is allowed. Every copy is logged. Nothing is sent.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  const input = await parseBody(req, CopyDraftInput);
  return json(await copyDraft(session, id, input));
});
