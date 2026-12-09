import { MarkAllNotificationsReadInput } from "@/lib/contracts";
import { requireUser } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { markAllNotificationsRead } from "@/lib/server/notifications-service";

/**
 * POST /api/notifications/read-all {up_to?} (all roles): marks everything up to the earlier of `up_to` and now as read for the signed-in
 * person. The cursor never moves back. The body is optional: an empty body is read as `{}`.
 */
export const POST = handle(async (req: Request) => {
  const ctx = await requireUser();
  const body = (await req.text()).trim();
  const input = await parseBody(new Request(req.url, { method: "POST", body: body === "" ? "{}" : body }), MarkAllNotificationsReadInput);
  return json(await markAllNotificationsRead(ctx, input));
});
