import { IcpInput } from "@/lib/contracts";
import { requireRole, requireUser } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { getIcp, saveIcp } from "@/lib/server/services";

/** GET /api/icp (all roles). */
export const GET = handle(async () => json(await getIcp(await requireUser())));

/** POST /api/icp (admin): always creates a new version. */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("admin");
  const input = await parseBody(req, IcpInput);
  return json(await saveIcp(ctx, input), 201);
});
