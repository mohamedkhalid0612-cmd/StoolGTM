import { requireRole } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { retryRun } from "@/lib/server/research-service";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/runs/[id]/retry (admin, researcher): only a FAILED run with fewer than 3 attempts; it is queued again (202). */
export const POST = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireRole("admin", "researcher");
  const { id } = await params;
  return json(await retryRun(ctx, id), 202);
});
