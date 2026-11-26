import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getSelectedOffer } from "@/lib/server/offers-service";

/** GET /api/offers/selected (all roles): the LeadGenContext, or 409 CONFLICT "Choose an offer first" when no offer is selected for the current ICP version. */
export const GET = handle(async () => json(await getSelectedOffer(await requireUser())));
