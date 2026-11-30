import { ConfirmShortlistInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { confirmDiscovery } from "@/lib/server/discovery-service";
import { handle, json, parseBody } from "@/lib/server/http";

/**
 * POST /api/discovery/runs/[id]/confirm (admin): needs `confirm: true`. Creates the kept companies through the import gates and starts research for
 * the accepted ones. A second confirm returns the same result and starts nothing. A stale run is 409. Another organization's run is 404.
 */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole("admin");
  const { id } = await ctx.params;
  await parseBody(req, ConfirmShortlistInput);
  return json(await confirmDiscovery(session, id));
});
