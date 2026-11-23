import { InviteInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { inviteMember } from "@/lib/server/services";

/** POST /api/members/invite (admin). */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const input = await parseBody(req, InviteInput);
  return json(await inviteMember(ctx, input), 201);
});
