import { MarkNotificationsReadInput } from "@/lib/contracts";
import { requireUser } from "@/lib/server/auth";
import { handle, json, parseBody } from "@/lib/server/http";
import { markNotificationsRead } from "@/lib/server/notifications-service";

/** POST /api/notifications/read {keys} (all roles): marks these events as read for the signed-in person. Any unknown key is 404 and nothing is written. */
export const POST = handle(async (req: Request) => {
  const ctx = await requireUser();
  return json(await markNotificationsRead(ctx, await parseBody(req, MarkNotificationsReadInput)));
});
