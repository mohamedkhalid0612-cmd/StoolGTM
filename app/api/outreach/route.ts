import { OutreachQuery } from "@/lib/contracts";
import { requireUser } from "@/lib/server/auth";
import { handle, json, parseQuery } from "@/lib/server/http";
import { listOutreach } from "@/lib/server/outreach-service";

/** GET /api/outreach?filter=all|no_outcome|due (all roles, own organization only): the sent messages, newest sent date first, with the counts of every filter. */
export const GET = handle(async (req: Request) => {
  const session = await requireUser();
  return json(await listOutreach(session, parseQuery(req, OutreachQuery)));
});
