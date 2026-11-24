import { requireUser } from "@/lib/server/auth";
import { getCompanyDetail } from "@/lib/server/company-service";
import { handle, json } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/companies/[id] (all roles). Another organization's company is 404. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireUser();
  const { id } = await params;
  return json(await getCompanyDetail(ctx, id));
});
