import { requireRole } from "@/lib/server/auth";
import { revokeDevice } from "@/lib/server/companion-devices-service";
import { handle, json } from "@/lib/server/http";

/** DELETE /api/linkedin/devices/[id] (Admin): revokes the device at once; its next call is 401. Another organization's device is 404. */
export const DELETE = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const session = await requireRole("admin");
  const { id } = await ctx.params;
  return json(await revokeDevice(session, id));
});
