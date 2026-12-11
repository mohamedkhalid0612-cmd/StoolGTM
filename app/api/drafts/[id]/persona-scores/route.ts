import { ScorePersonasInput } from "@/lib/contracts";
import { requireRole, requireUser } from "@/lib/server/auth";
import { parseOptionalBody } from "@/lib/server/draft-http";
import { handle, json } from "@/lib/server/http";
import { getPersonaScoreView, PERSONA_SCORER_ROLES, requestPersonaScore } from "@/lib/server/persona-service";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/drafts/[id]/persona-scores (all roles that can read the draft): the persona scoring of THIS draft version, or NOT_SCORED. Another organization's draft is 404.
 * ADVISORY: reading or asking for a score never changes the draft, never blocks Approve and sends nothing (CR-014).
 */
export const GET = handle(async (_req: Request, ctx: Params) => {
  const session = await requireUser();
  const { id } = await ctx.params;
  return json(await getPersonaScoreView(session, id));
});

/**
 * POST /api/drafts/[id]/persona-scores (Researcher, Reviewer or Admin): asks for a new scoring of this version by five likely readers. Empty body. 201 with the view,
 * or 202 "waiting_for_ai" through the development queue. 409 when the draft is not scoreable, is not the newest version, or a scoring is already running;
 * 429 after 3 scorings of the version; 503 when the AI is not set up.
 */
export const maxDuration = 120;

export const POST = handle(async (req: Request, ctx: Params) => {
  const session = await requireRole(...PERSONA_SCORER_ROLES);
  const { id } = await ctx.params;
  await parseOptionalBody(req, ScorePersonasInput);
  const outcome = await requestPersonaScore(session, id);
  return json(outcome, "task_id" in outcome ? 202 : 201);
});
