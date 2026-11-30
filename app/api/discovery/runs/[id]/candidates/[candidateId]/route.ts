import { SetCandidateRemovedInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { setCandidateRemoved } from "@/lib/server/discovery-service";
import { handle, json, parseBody } from "@/lib/server/http";

/** PUT /api/discovery/runs/[id]/candidates/[candidateId] (admin): remove or bring back one company before confirming. Another organization's run is 404. */
export const PUT = handle(async (req: Request, ctx: { params: Promise<{ id: string; candidateId: string }> }) => {
  const session = await requireRole("admin");
  const { id, candidateId } = await ctx.params;
  const input = await parseBody(req, SetCandidateRemovedInput);
  return json(await setCandidateRemoved(session, id, candidateId, input));
});
