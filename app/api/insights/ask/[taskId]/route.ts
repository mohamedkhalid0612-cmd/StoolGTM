import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getInsightTask } from "@/lib/server/insights-service";

/** GET /api/insights/ask/[taskId] (all roles): status of a development-queue AI box task (CR-004). 404 in production and for other organisations. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ taskId: string }> }) => {
  const session = await requireUser();
  const { taskId } = await ctx.params;
  return json(await getInsightTask(session, taskId));
});
