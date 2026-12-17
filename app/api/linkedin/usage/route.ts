import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getUsage } from "@/lib/server/linkedin-queue-service";

/** GET /api/linkedin/usage (all roles, own organization only): what the companion did today, this hour and this week against the limits, and the queue and contact counts. Numbers only, no names. */
export const GET = handle(async () => {
  const ctx = await requireUser();
  return json(await getUsage(ctx));
});
