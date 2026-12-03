import { requireRole } from "@/lib/server/auth";
import { checkShortlistReachability } from "@/lib/server/discovery-service";
import { handle, json } from "@/lib/server/http";

/** POST /api/discovery/runs/[id]/reachability (admin; CR-009): checks the companies already on the shortlist for a contact route (no new search) and adds the Laya estimate when it is on. */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole("admin");
  const { id } = await ctx.params;
  return json(await checkShortlistReachability(session, id));
});
