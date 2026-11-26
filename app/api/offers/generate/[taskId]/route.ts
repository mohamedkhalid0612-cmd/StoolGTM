import { requireRole } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getOffersTask } from "@/lib/server/offers-service";

/** GET /api/offers/generate/[taskId] (admin): status of a development-queue offers task (CR-004). 404 in production and for other organizations. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ taskId: string }> }) => {
  const session = await requireRole("admin");
  const { taskId } = await ctx.params;
  return json(await getOffersTask(session, taskId));
});
