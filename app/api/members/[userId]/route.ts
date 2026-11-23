import { UpdateRolesInput } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, noContent, parseBody } from "@/lib/server/http";
import { removeMember, updateRoles } from "@/lib/server/services";

type Ctx = { params: Promise<{ userId: string }> };

/** PATCH /api/members/[userId] (admin): replace the member's roles. */
export const PATCH = handle(async (req: Request, { params }: Ctx) => {
  const ctx = await requireRole("admin");
  const input = await parseBody(req, UpdateRolesInput);
  const { userId } = await params;
  return json(await updateRoles(ctx, userId, input.roles));
});

/** DELETE /api/members/[userId] (admin): access ends immediately. */
export const DELETE = handle(async (_req: Request, { params }: Ctx) => {
  const ctx = await requireRole("admin");
  const { userId } = await params;
  await removeMember(ctx, userId);
  return noContent();
});
