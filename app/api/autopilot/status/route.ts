import { requireUser } from "@/lib/server/auth";
import { getAutopilotStatus } from "@/lib/server/autopilot-status-service";
import { handle, json } from "@/lib/server/http";

/** GET /api/autopilot/status (all roles, own organization only): the state, what blocks it, today's numbers, the held count and the companies waiting for a contact. Numbers only. */
export const GET = handle(async () => {
  const ctx = await requireUser();
  return json(await getAutopilotStatus(ctx));
});
