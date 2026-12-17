import { AutopilotControlInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { controlAutopilot } from "@/lib/server/autopilot-settings-service";
import { handle, json, parseBody } from "@/lib/server/http";

/** POST /api/autopilot/control (Admin): PAUSE or RESUME. Each is safe to repeat; RESUME is refused (409) while Autopilot is off. */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const input = await parseBody(req, AutopilotControlInput);
  return json(await controlAutopilot(ctx, input));
});
