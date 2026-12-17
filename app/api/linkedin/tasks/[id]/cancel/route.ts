import { requireRole } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { cancelTask } from "@/lib/server/linkedin-queue-service";

/** POST /api/linkedin/tasks/[id]/cancel (Reviewer or Admin): cancels a task no device holds yet. 409 for a task that is claimed or finished. */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole("reviewer");
  const { id } = await ctx.params;
  return json(await cancelTask(session, id));
});
