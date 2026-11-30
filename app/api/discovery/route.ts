import { requireUser } from "@/lib/server/auth";
import { getDiscovery } from "@/lib/server/discovery-service";
import { handle, json } from "@/lib/server/http";

/** GET /api/discovery (all roles): the latest run with its shortlist, `runs_today` of the daily allowance, and `stale` when the ICP or the selected offer changed. */
export const GET = handle(async () => json(await getDiscovery(await requireUser())));
