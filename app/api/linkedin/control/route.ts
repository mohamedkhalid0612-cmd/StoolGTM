import { LinkedinControlInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { controlLinkedin } from "@/lib/server/linkedin-settings-service";

/** POST /api/linkedin/control (Admin): PAUSE, RESUME, KILL (stops everything and cancels every queued and waiting task at once) or CLEAR_KILL. Each is safe to repeat. */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const input = await parseBody(req, LinkedinControlInput);
  return json(await controlLinkedin(ctx, input));
});
