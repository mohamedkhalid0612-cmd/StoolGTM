import { requireUser } from "@/lib/server/auth";
import { getSummary } from "@/lib/server/dashboard-service";
import { handle, json } from "@/lib/server/http";

/** GET /api/dashboard/summary (all roles, own organisation only): companies per status, the total, open holds and research queued or running. */
export const GET = handle(async () => json(await getSummary(await requireUser())));
