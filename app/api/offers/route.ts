import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getOffersForPage } from "@/lib/server/cr012-fields";

/**
 * GET /api/offers (all roles): the offers of the current ICP version (or of an older one, `stale: true`), the selected offer id and the offer
 * drafts used in the last 24 hours (CR-012 decision 15).
 */
export const GET = handle(async () => json(await getOffersForPage(await requireUser())));
