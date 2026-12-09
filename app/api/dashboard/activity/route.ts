import { ActivityQuery } from "@/lib/contracts";
import { requireUser } from "@/lib/server/auth";
import { getActivity } from "@/lib/server/dashboard-service";
import { handle, json, parseQuery } from "@/lib/server/http";

/**
 * GET /api/dashboard/activity?from=&to=&group=&compare=&tz= (all roles, own organisation only): the Home activity per local day or
 * Monday week in the viewer's time zone, compared with the previous period, the previous year or nothing (at most 366 days).
 */
export const GET = handle(async (req: Request) => {
  const ctx = await requireUser();
  return json(await getActivity(ctx, parseQuery(req, ActivityQuery)));
});
