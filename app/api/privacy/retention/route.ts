import { checkTickSecret } from "@/lib/server/autopilot-runner";
import { getDeps } from "@/lib/server/deps";
import { handle, json } from "@/lib/server/http";
import { linkedinNow } from "@/lib/server/linkedin-clock";
import { runRetention } from "@/lib/server/retention-service";

/**
 * POST /api/privacy/retention: NOT for people. The scheduler that calls the Autopilot tick calls it with `Authorization: Bearer <env AUTOPILOT_TICK_SECRET>` (the same secret and the same checks: no secret on
 * the server is 503 and nothing runs; a missing or wrong header is 401). It runs one bounded pass of the retention job and answers counts only (Milestone 6, NFR-PRIV-2). The secret is never logged or echoed.
 */
export const POST = handle(async (req: Request) => {
  checkTickSecret(req.headers.get("authorization"));
  const { store } = await getDeps();
  return json(await runRetention(store, linkedinNow()));
});
