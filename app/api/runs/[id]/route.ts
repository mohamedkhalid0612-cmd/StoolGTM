import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getRunDetail } from "@/lib/server/research-service";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/runs/[id] (all roles): one run with its log. Another organization's run is 404. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireUser();
  const { id } = await params;
  return json(await getRunDetail(ctx, id));
});
