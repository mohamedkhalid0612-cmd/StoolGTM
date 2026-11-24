import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getImportDetail } from "@/lib/server/import-service";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/imports/[id] (all roles). Another organization's import is 404. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireUser();
  const { id } = await params;
  return json(await getImportDetail(ctx, id));
});
