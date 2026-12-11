import { requireRole } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getPersonaTask, PERSONA_SCORER_ROLES } from "@/lib/server/persona-service";

/** GET /api/drafts/persona-scores/[taskId] (Researcher, Reviewer or Admin): status of a development-queue persona-scoring task (CR-004, CR-014). 404 in production and for other organizations. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ taskId: string }> }) => {
  const session = await requireRole(...PERSONA_SCORER_ROLES);
  const { taskId } = await ctx.params;
  return json(await getPersonaTask(session, taskId));
});
