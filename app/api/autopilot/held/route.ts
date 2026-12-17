import { AutopilotHeldQuery } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { listAutopilotHeld } from "@/lib/server/autopilot-held-service";
import { handle, json, parseQuery } from "@/lib/server/http";

/** GET /api/autopilot/held (Reviewer and Admin; a Researcher gets 403): the drafts the gate did not release, with the plain reasons. Paged; no message text and no contact name. */
export const GET = handle(async (req: Request) => {
  const ctx = await requireRole("reviewer");
  const query = parseQuery(req, AutopilotHeldQuery);
  return json(await listAutopilotHeld(ctx, query));
});
