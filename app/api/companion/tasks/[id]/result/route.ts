import { CompanionResult } from "@/lib/contracts";
import { requireDevice } from "@/lib/server/companion-auth";
import { recordResult } from "@/lib/server/companion-result-service";
import { handle, json, parseBody } from "@/lib/server/http";

/** POST /api/companion/tasks/[id]/result (device token only): what happened to the task the device holds, as a fixed code. 409 for a task the device does not hold; a repeat is accepted again. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const dev = await requireDevice(req);
  const { id } = await ctx.params;
  const result = await parseBody(req, CompanionResult);
  return json(await recordResult(dev, id, result));
});
