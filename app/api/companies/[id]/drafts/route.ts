import { requireUser } from "@/lib/server/auth";
import { getCompanyDrafts } from "@/lib/server/draft-service";
import { handle, json } from "@/lib/server/http";

/** GET /api/companies/[id]/drafts (all roles): every version of the company's draft, newest first. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireUser();
  const { id } = await ctx.params;
  return json(await getCompanyDrafts(session, id));
});
