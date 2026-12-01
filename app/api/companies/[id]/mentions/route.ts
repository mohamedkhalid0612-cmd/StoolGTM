import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getMentions } from "@/lib/server/mentions-service";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/companies/[id]/mentions (all roles): public mentions and the company's own social links from the latest finished run. */
export const GET = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireUser();
  const { id } = await params;
  return json(await getMentions(ctx, id));
});
