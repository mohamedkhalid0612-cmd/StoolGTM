import { SelectOfferInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { selectOffer } from "@/lib/server/offers-service";

/** POST /api/offers/select (admin): needs `confirm: true`. One selected offer per ICP version (a new choice replaces the old one). Answers the new OffersState. */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  return json(await selectOffer(ctx, await parseBody(req, SelectOfferInput)));
});
