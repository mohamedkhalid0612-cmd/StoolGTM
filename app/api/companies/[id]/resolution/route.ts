import { ResolutionInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { resolveConflict } from "@/lib/server/evidence-service";
import { handle, json, parseBody } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/companies/[id]/resolution (admin, reviewer): pick the fact that is right; the company is scored again. */
export const POST = handle(async (req: Request, { params }: Ctx) => {
  const ctx = await requireRole("admin", "reviewer");
  const input = await parseBody(req, ResolutionInput);
  const { id } = await params;
  return json(await resolveConflict(ctx, id, input));
});
