import { requireUser } from "@/lib/server/auth";
import { getFindings } from "@/lib/server/evidence-service";
import { handle, json } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/companies/[id]/findings (all roles): the findings of the latest researched run with `citable`, `note` and `resolution`. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireUser();
  const { id } = await params;
  return json(await getFindings(ctx, id));
});
