import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getOffers } from "@/lib/server/offers-service";

/** GET /api/offers (all roles): the offers of the current ICP version (or of an older one, `stale: true`) and the selected offer id. */
export const GET = handle(async () => json(await getOffers(await requireUser())));
