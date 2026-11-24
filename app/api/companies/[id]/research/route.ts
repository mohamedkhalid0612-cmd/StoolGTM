import { requireRole, requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getLatestRun, startResearch } from "@/lib/server/research-service";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/companies/[id]/research (admin, researcher): queue a run (202) or return the active one (200). */
export const POST = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireRole("admin", "researcher");
  const { id } = await params;
  const { httpStatus, run } = await startResearch(ctx, id);
  return json(run, httpStatus);
});

/** GET /api/companies/[id]/research (all roles): the latest run with its log; `run` is null until a first run exists. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireUser();
  const { id } = await params;
  return json(await getLatestRun(ctx, id));
});
