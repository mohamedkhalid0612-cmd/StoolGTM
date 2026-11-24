import { requireRole } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { cancelRun } from "@/lib/server/research-service";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/runs/[id]/cancel (admin, researcher): a queued run is cancelled at once; a running one stops before its next page read. */
export const POST = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireRole("admin", "researcher");
  const { id } = await params;
  return json(await cancelRun(ctx, id));
});
