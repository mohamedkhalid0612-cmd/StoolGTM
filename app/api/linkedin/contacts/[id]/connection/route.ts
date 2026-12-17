import { SetConnectionInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { setConnection } from "@/lib/server/linkedin-contacts-service";

/** PUT /api/linkedin/contacts/[id]/connection (Reviewer or Admin): a person corrects the state to CONNECTED or NOT_CONNECTED. 409 while a connection request waits for the companion. */
export const PUT = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole("reviewer");
  const { id } = await ctx.params;
  const input = await parseBody(req, SetConnectionInput);
  return json(await setConnection(session, id, input));
});
