import { AskInsightInput } from "@/lib/contracts";
import { requireUser } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { askInsight, getInsightUsage } from "@/lib/server/insights-service";

/** GET /api/insights/ask (all roles): how many of the organisation's 20 questions were used in the last 24 hours (CR-012, P-45). */
export const GET = handle(async () => json(await getInsightUsage(await requireUser())));

/**
 * POST /api/insights/ask (all roles): one preset or a question of up to 300 characters. 200 with the answer from the organisation's own
 * numbers, or 202 "waiting_for_ai" when the AI step runs through the development queue (CR-004). 503 when no AI is set up, 429 above
 * 20 questions per organisation in 24 hours. The question text is never stored.
 */
export const POST = handle(async (req: Request) => {
  const ctx = await requireUser();
  const outcome = await askInsight(ctx, await parseBody(req, AskInsightInput));
  return json(outcome, "status" in outcome ? 202 : 200);
});
