import { ReplyPatch } from "@/lib/contracts";
import { DRAFT_REVIEWER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { handleReply } from "@/lib/server/replies-service";

/**
 * PUT /api/replies/[id] (Reviewer and Admin; a Researcher gets 403): `{ "action": "HANDLED" }` says the person dealt with the reply on LinkedIn. A reply that waits for a person is closed and
 * the change is audited by the reply id; a reply that is already closed answers the same view again; a reply in any other state is 409. Another organization's reply is 404.
 */
export const PUT = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole(...DRAFT_REVIEWER_ROLES);
  const { id } = await ctx.params;
  await parseBody(req, ReplyPatch); // `{ action: "HANDLED" }` is the only body the contract allows
  return json(await handleReply(session, id));
});
