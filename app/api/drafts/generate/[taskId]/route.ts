import { DRAFT_WRITER_ROLES } from "@/lib/domain/draft-states";
import { requireRole } from "@/lib/server/auth";
import { getDraftTask } from "@/lib/server/draft-service";
import { handle, json } from "@/lib/server/http";

/** GET /api/drafts/generate/[taskId] (Researcher, Reviewer or Admin): status of a development-queue draft task (CR-004). 404 in production and for other organizations. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ taskId: string }> }) => {
  const session = await requireRole(...DRAFT_WRITER_ROLES);
  const { taskId } = await ctx.params;
  return json(await getDraftTask(session, taskId));
});
