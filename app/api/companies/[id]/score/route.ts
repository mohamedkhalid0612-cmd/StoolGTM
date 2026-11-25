import { requireUser } from "@/lib/server/auth";
import { getScore } from "@/lib/server/evidence-service";
import { handle, json } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/companies/[id]/score (all roles): SCORED, NO_EVIDENCE, NEEDS_RESOLUTION or NOT_RESEARCHED. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireUser();
  const { id } = await params;
  return json(await getScore(ctx, id));
});
