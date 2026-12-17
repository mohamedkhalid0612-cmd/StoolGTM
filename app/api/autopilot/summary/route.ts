import { AutopilotSummaryQuery } from "@/lib/contracts";
import { requireUser } from "@/lib/server/auth";
import { getAutopilotSummary } from "@/lib/server/autopilot-status-service";
import { handle, json, parseQuery } from "@/lib/server/http";

/** GET /api/autopilot/summary (all roles, own organization only): one day's numbers (default: today in the LinkedIn time zone). Numbers only. */
export const GET = handle(async (req: Request) => {
  const ctx = await requireUser();
  const query = parseQuery(req, AutopilotSummaryQuery);
  return json(await getAutopilotSummary(ctx, query));
});
