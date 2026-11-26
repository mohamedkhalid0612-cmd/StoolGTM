import { EditOfferInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { editOffer } from "@/lib/server/offers-service";

/**
 * PUT /api/offers/[id] (admin): changes the fields sent. The server sets the label and the approval flag; an unsafe edit is refused (400)
 * with a plain reason and nothing is saved. Another organization's offer is 404.
 */
export const PUT = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole("admin");
  const { id } = await ctx.params;
  const input = await parseBody(req, EditOfferInput);
  return json(await editOffer(session, id, input));
});
