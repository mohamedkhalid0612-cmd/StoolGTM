import { requireUser } from "@/lib/server/auth";
import { handle, json } from "@/lib/server/http";
import { getCompanyOutreach } from "@/lib/server/outreach-service";

/** GET /api/companies/[id]/outreach (all roles, own organization only): the company's sent messages, newest first. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireUser();
  const { id } = await ctx.params;
  return json(await getCompanyOutreach(session, id));
});
