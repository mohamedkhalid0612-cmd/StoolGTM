import { checkTickSecret } from "@/lib/server/autopilot-runner";
import { runAutopilotTick } from "@/lib/server/autopilot-tick-service";
import { handle, json } from "@/lib/server/http";

/**
 * POST /api/autopilot/tick: NOT for people. A scheduler calls it with `Authorization: Bearer <env AUTOPILOT_TICK_SECRET>`. No secret on the server: 503 AUTOPILOT_TICK_NOT_CONFIGURED and nothing
 * runs; a missing or wrong header: 401. It runs one bounded pass for every organization whose Autopilot is on and not paused, and answers counts only. The secret is never logged or echoed.
 */
export const POST = handle(async (req: Request) => {
  checkTickSecret(req.headers.get("authorization"));
  return json(await runAutopilotTick());
});
